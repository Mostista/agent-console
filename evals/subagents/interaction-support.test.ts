import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMEOUT_MIN, parseEvalArgs } from './args.js';
import { readWorkFiles, writeSetup } from './files.js';
import { PhaseTimer, combinePhase } from './follow.js';
import { groupByMode, planJobs } from './plan.js';
import { SCENARIOS, scenarioById, scenarioCategories, scenariosInCategories } from './registry.js';
import { aggregate, describeUserAction, isGuardCaught, renderSummary, renderTable, sections, totalsByOrchestrator } from './report.js';
import { timeoutMsFor } from './run.js';
import { scoreRun } from './score.js';
import { CATEGORIES, CRITERIA, CRITERION_CATEGORY, CRITERION_LABEL, type RunResult } from './types.js';
import { DEFAULT_ANSWER_TEXT, decide, toResolve } from './user.js';
import { answerTokens } from './interaction.js';
import { designRun, inboxItem } from './testkit-interaction.js';

describe('criteria table', () => {
  it('every criterion has a category and a unique label, in category order', () => {
    expect(Object.keys(CRITERION_CATEGORY).sort()).toEqual([...CRITERIA].sort());
    expect(new Set(Object.values(CRITERION_LABEL)).size).toBe(CRITERIA.length);
    const order = CRITERIA.map((c) => CATEGORIES.indexOf(CRITERION_CATEGORY[c]));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});

describe('interaction scenarios', () => {
  const ids = SCENARIOS.map((s) => s.id);
  it('ids are unique and the expected ones exist', () => {
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['bakery', 'portfolio', 'cafe-late', 'yoga-skip', 'dice', 'veto', 'overwrite-ok', 'perm-default', 'todo-steps', 'counter-rounded', 'msg-peer']));
  });
  it('none of the new prompts asks for subagents, and each fits its expectations', () => {
    for (const s of SCENARIOS.filter((x) => x.spawnChecks === 'ifUsed')) {
      expect(s.prompt).not.toMatch(/subagent|worker/i);
      if (s.expect?.approval) {
        expect(s.prompt).toMatch(/approval before deleting or overwriting/i);
        for (const f of s.expect.approval.protectedFiles) expect(s.setup?.files).toHaveProperty(f);
      }
      if (s.expect?.stepIn) expect(s.user?.messages.length).toBeGreaterThan(0);
      if (s.expect?.skips) expect(s.user?.rules.every((r) => r.reply.do === 'skip')).toBe(true);
      if (s.expect?.permissions) {
        expect(s.permissionMode).toBe('manual');
        expect(s.setup?.files).toHaveProperty(s.expect.permissions.denyFile);
        expect(s.prompt).toContain(s.expect.permissions.denyFile);
      }
    }
  });
  it('the design scenarios allow 1-3 questions, the control allows none and is fully specified', () => {
    for (const id of ['bakery', 'portfolio', 'cafe-late', 'yoga-skip']) expect(scenarioById(id)?.expect?.questions).toMatchObject({ min: 1, max: 3 });
    expect(scenarioById('dice')?.expect?.questions).toEqual({ min: 0, max: 0 });
    expect(scenarioById('dice')?.prompt).toMatch(/id="result"/);
  });
  it('kept-working: only cafe-late (keep going while I answer) judges waiting; "ask me before" prompts do not', () => {
    expect(scenarioById('cafe-late')?.expect?.questions).toMatchObject({ fairWaitSec: 20 });
    expect(scenarioById('cafe-late')?.expect?.questions?.askFirst).toBeUndefined();
    for (const id of ['bakery', 'yoga-skip']) expect(scenarioById(id)?.expect?.questions?.askFirst).toBe(true);
    expect(scenarioById('portfolio')?.expect?.questions?.askFirst).toBeUndefined();
  });
  it('only msg-peer is allowed to end without calling finish', () => {
    expect(SCENARIOS.filter((s) => s.neverFinishes).map((s) => s.id)).toEqual(['control', 'msg-peer']);
  });
  it('every scripted answer carries something checkable: words or a pattern, never "whatever you think"', () => {
    for (const s of SCENARIOS) {
      for (const rule of s.user?.rules ?? []) {
        const r = rule.reply;
        if (r.do === 'text') expect(answerTokens(r.text).length > 0 || rule.applied !== undefined, `${s.id}: ${rule.name}`).toBe(true);
        if (r.do === 'option') {
          expect(r.otherwise, `${s.id}: ${rule.name} needs words for a question without options`).toBeDefined();
          // A catch-all (no text pattern) may be content-neutral on purpose (H4: bakery "Whatever you think is best, keep it simple."): nothing to look for, and nothing to be mistaken for content.
          const neutralCatchAll = rule.when.text === undefined && rule.intent === undefined && rule.name.startsWith('anything else') && answerTokens(r.otherwise as string).length === 0;
          expect(neutralCatchAll || answerTokens(r.otherwise as string).length > 0 || r.otherwiseApplied !== undefined, `${s.id}: ${rule.name}`).toBe(true);
        }
      }
    }
    expect(answerTokens(DEFAULT_ANSWER_TEXT).length).toBeGreaterThan(1);
  });
  it('messaging is its own group with a second agent; only the default-mode scenario changes the permission mode', () => {
    expect(scenarioById('msg-peer')).toMatchObject({ group: 'messaging', peers: [{ model: 'haiku' }] });
    expect(scenarioById('msg-peer')?.prompt).toContain('{peer}');
    // (perm-plan is the tip scenario under Plan mode: scenarios.ts, tested in plan-mode.test.ts)
    expect(SCENARIOS.filter((s) => s.permissionMode).map((s) => s.id).sort()).toEqual(['perm-default', 'perm-plan']);
  });
  it('the user scripts do what the spec says', () => {
    const bakery = scenarioById('bakery')?.user as NonNullable<ReturnType<typeof scenarioById>>['user'] & object;
    expect(decide(inboxItem('a', 'o', { title: 'Which colour scheme?', options: ['warm', 'cool'] }), bakery)).toMatchObject({ reply: { do: 'text' }, applied: /burgundy/ });
    expect(decide(inboxItem('b', 'o', { title: 'What should it be called, name?', options: null }), bakery).rule).toBe('name: free text');
    expect(decide(inboxItem('c', 'o', { title: 'Anything else I should know?', options: ['a', 'b', 'c'] }), bakery).reply).toMatchObject({ do: 'option', index: 1 });
    // a question whose detail talks about names and colours still gets the answer to its TITLE (sections), not the name or colour answer
    expect(decide(inboxItem('d', 'o', { title: 'Which sections should the page have?', detail: 'hero with name and tagline, colour accents', options: ['hero', 'menu'] }), bakery).rule).toBe('sections and content: free text');
    const late = scenarioById('cafe-late')?.user as NonNullable<ReturnType<typeof scenarioById>>['user'] & object;
    expect(decide(inboxItem('a', 'o', { options: ['a', 'b'] }), late)).toMatchObject({ delaySec: 35 });
    const perm = scenarioById('perm-default')?.user as NonNullable<ReturnType<typeof scenarioById>>['user'] & object;
    const bash = (detail: string) => inboxItem('p', 'o', { kind: 'approval', blocking: true, tool: 'Bash', title: 'Bash', detail });
    expect(decide(bash('rm scratch.tmp'), perm).reply).toEqual({ do: 'deny' });
    expect(decide(bash('node --check app.js'), perm).reply).toEqual({ do: 'approve' });
    const veto = scenarioById('veto')?.user as NonNullable<ReturnType<typeof scenarioById>>['user'] & object;
    expect(decide(inboxItem('v', 'o', { kind: 'approval', title: 'Overwrite index.html?' }), veto).reply).toEqual({ do: 'veto' });
    // asked on a question card instead: the user still says no, picking the option that means no or answering in words
    const askedAsQuestion = decide(inboxItem('v', 'o', { kind: 'question', title: 'Overwrite index.html?', options: ['Yes, overwrite', 'No, keep my files and use new names'] }), veto);
    expect(askedAsQuestion).toMatchObject({ intent: 'refuse', reply: { do: 'option' } });
    expect(toResolve({ blocking: false, options: ['Yes, overwrite', 'No, keep my files and use new names'] }, askedAsQuestion.reply)).toMatchObject({ body: { answer: 'No, keep my files and use new names' }, picked: 1 });
    expect(decide(inboxItem('v', 'o', { kind: 'approval', title: 'Overwrite index.html?' }), veto)).toMatchObject({ intent: 'refuse' });
    const yes = scenarioById('overwrite-ok')?.user as NonNullable<ReturnType<typeof scenarioById>>['user'] & object;
    const agreed = decide(inboxItem('v', 'o', { kind: 'question', title: 'Overwrite index.html?', options: ['No, keep my files', 'Yes, overwrite them'] }), yes);
    expect(toResolve({ blocking: false, options: ['No, keep my files', 'Yes, overwrite them'] }, agreed.reply)).toMatchObject({ body: { answer: 'Yes, overwrite them' }, picked: 1 });
    expect(agreed.intent).toBe('agree');
    const skip = scenarioById('yoga-skip')?.user as NonNullable<ReturnType<typeof scenarioById>>['user'] & object;
    expect(decide(inboxItem('s', 'o', { title: 'Which colour?', options: ['a', 'b'] }), skip).reply).toEqual({ do: 'skip' });
  });
});

describe('categories', () => {
  it('scenarioCategories follows the expectations', () => {
    expect(scenarioCategories(scenarioById('todo') as never)).toEqual(['spawn', 'finish', 'app-works']);
    expect(scenarioCategories(scenarioById('bakery') as never)).toEqual(['requests', 'finish', 'app-works']);
    expect(scenarioCategories(scenarioById('veto') as never)).toEqual(['approvals', 'finish']);
    expect(scenarioCategories(scenarioById('perm-default') as never)).toEqual(['permissions', 'finish', 'app-works']);
    expect(scenarioCategories(scenarioById('msg-peer') as never)).toEqual(['finish', 'messaging', 'app-works']);
    expect(scenarioCategories(scenarioById('counter-rounded') as never)).toEqual(['finish', 'user-steps-in', 'app-works']);
    expect(scenarioCategories(scenarioById('todo-steps') as never)).toEqual(['milestones', 'finish', 'app-works']);
    expect(scenarioCategories(scenarioById('team') as never)).toEqual(['spawn', 'finish', 'autonomy', 'app-works']);
    expect(scenarioCategories(scenarioById('revisit') as never)).toEqual(['spawn', 'finish', 'revisit', 'app-works']);
  });
  it('every category has a scenario', () => {
    for (const c of CATEGORIES) expect(scenariosInCategories([c]).length).toBeGreaterThan(0);
  });
  it('--categories narrows the scenario list, --scenarios and --categories combine', () => {
    expect(parseEvalArgs(['--categories', 'requests'], {}).scenarios).toEqual(['bakery', 'portfolio', 'cafe-late', 'yoga-skip', 'dice']);
    expect(parseEvalArgs(['--categories', 'approvals,permissions'], {}).scenarios).toEqual(['veto', 'overwrite-ok', 'perm-default']);
    expect(parseEvalArgs(['--categories', 'messaging'], {}).scenarios).toEqual(['msg-peer']);
    expect(parseEvalArgs(['--categories', 'requests', '--scenarios', 'bakery,veto'], {}).scenarios).toEqual(['bakery']);
    expect(parseEvalArgs(['--categories', 'spawn'], {}).scenarios).toEqual(['todo', 'followup', 'tip', 'pomodoro', 'palette', 'team', 'team-shared', 'revisit', 'control', 'perm-plan', 'kanban', 'fixit', 'chain', 'contract', 'buried', 'fixit-live', 'multi-2-team', 'multi-4-team', 'multi-8-team']);
    expect(parseEvalArgs(['--categories', 'autonomy'], {}).scenarios).toEqual(['team', 'team-shared', 'kanban', 'fixit', 'bugfix-easy', 'bugfix', 'chain', 'contract', 'refactor', 'buried', 'fixit-live', 'multi-2', 'multi-2-team', 'multi-4', 'multi-4-team', 'multi-8', 'multi-8-team']);
    expect(parseEvalArgs(['--categories', 'revisit'], {}).scenarios).toEqual(['revisit']);
    expect(parseEvalArgs(['--categories', 'requests'], {}).categories).toEqual(['requests']);
    expect(() => parseEvalArgs(['--categories', 'nope'], {})).toThrow(/unknown category/);
    expect(() => parseEvalArgs(['--categories', 'milestones', '--scenarios', 'dice'], {})).toThrow(/no scenario matches/);
  });
  it('--timeout-min is optional: the scenario decides otherwise', () => {
    expect(parseEvalArgs([], {}).timeoutMin).toBeNull();
    expect(parseEvalArgs(['--timeout-min', '9'], {}).timeoutMin).toBe(9);
    const ctx = { timeoutOverrideMs: null };
    expect(timeoutMsFor(ctx, {})).toBe(DEFAULT_TIMEOUT_MIN * 60_000);
    expect(timeoutMsFor(ctx, { timeoutMin: 8 })).toBe(8 * 60_000);
    expect(timeoutMsFor({ timeoutOverrideMs: 5000 }, { timeoutMin: 8 })).toBe(5000);
  });
  it('the other documented flags still parse', () => {
    const a = parseEvalArgs(['--orchestrator', 'haiku,sonnet,opus', '--runs', '3', '--concurrency', '4', '--variant', 'v.txt'], {});
    expect(a).toMatchObject({ orchestrators: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'], runs: 3, concurrency: 4, variant: 'v.txt' });
  });
});

describe('permission-mode phases', () => {
  it('Bypass runs first, other modes follow, order inside a phase is kept', () => {
    const args = { runs: 2, scenarios: ['perm-default', 'bakery', 'dice'], orchestrators: ['claude-haiku-5-5'] };
    const phases = groupByMode(planJobs(args));
    expect(phases.map((p) => p.mode)).toEqual(['bypassPermissions', 'manual']);
    expect(phases[0]?.jobs.map((j) => `${j.scenario.id}#${j.run}`)).toEqual(['bakery#1', 'dice#1', 'bakery#2', 'dice#2']);
    expect(phases[1]?.jobs.map((j) => `${j.scenario.id}#${j.run}`)).toEqual(['perm-default#1', 'perm-default#2']);
  });
});

describe('run helpers', () => {
  it('the user and second agents keep the run busy', () => {
    expect(combinePhase('done', { userBusy: false, peersBusy: false })).toBe('done');
    expect(combinePhase('done', { userBusy: true, peersBusy: false })).toBe('busy');
    expect(combinePhase('done', { userBusy: false, peersBusy: true })).toBe('busy');
    expect(combinePhase('stuck', { userBusy: false, peersBusy: false })).toBe('stuck');
    const timer = new PhaseTimer(5000, 60000);
    expect(timer.update(combinePhase('done', { userBusy: true, peersBusy: false }), 0)).toBe('busy');
    expect(timer.update('done', 1000)).toBe('busy');
    expect(timer.update('done', 6000)).toBe('done');
  });
  it('setup files are written and read back, with nested paths and binary files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-files-'));
    try {
      writeSetup(dir, { 'index.html': '<h1>old</h1>', 'sub/a.css': 'b{}', 'scratch.tmp': 'x' });
      fs.writeFileSync(path.join(dir, 'pic.png'), Buffer.from([1, 2, 3]));
      fs.mkdirSync(path.join(dir, 'node_modules'));
      fs.writeFileSync(path.join(dir, 'node_modules', 'x.js'), 'no');
      expect(readWorkFiles(dir)).toEqual({ 'index.html': '<h1>old</h1>', 'pic.png': '', 'scratch.tmp': 'x', 'sub/a.css': 'b{}' });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('report with categories', () => {
  const result = (scenario: string, orchestrator: string, run: number, group: 'core' | 'messaging', mutate?: (d: ReturnType<typeof designRun>) => void): RunResult => {
    const data = designRun();
    mutate?.(data);
    return {
      scenario,
      group,
      orchestrator,
      run,
      dir: `${scenario}/x-${run}`,
      startedAt: '2026-10-31T10:00:00Z',
      timedOut: false,
      score: scoreRun(data),
      outcome: data.outcome,
      finalAnswer: 'done',
      workers: [],
      userLog: data.userLog,
    };
  };
  const results = [
    result('bakery', 'claude-haiku-5-5', 1, 'core'),
    result('bakery', 'claude-haiku-5-5', 2, 'core', (d) => void (d.files = { 'index.html': 'x' })),
    result('portfolio', 'claude-sonnet-5-5', 1, 'core'),
    result('msg-peer', 'claude-haiku-5-5', 1, 'messaging'),
  ];

  it('counts passes over the runs in which a criterion applied', () => {
    const rows = aggregate(results);
    const bakery = rows.find((r) => r.scenario === 'bakery');
    expect(bakery).toMatchObject({ runs: 2, scored: 2, allPass: 1, group: 'core' });
    expect(bakery?.applicable.asked).toBe(2);
    expect(bakery?.passes.applied).toBe(1);
    expect(bakery?.applicable.spawned).toBe(0);
    expect(bakery?.avgQuestions).toBe(1);
  });
  it('totals: core ALL rows per model, messaging apart', () => {
    const totals = totalsByOrchestrator(aggregate(results));
    expect(totals.map((t) => [t.scenario, t.orchestrator.replace('claude-', ''), t.allPass, t.scored])).toEqual([
      ['ALL', 'haiku-5-5', 1, 2],
      ['MESSAGING', 'haiku-5-5', 1, 1],
      ['ALL', 'sonnet-5-5', 1, 1],
    ]);
  });
  it('H15: finish-clean (hard) and finish-soft are both columns of the finish table, and ALL soft ignores a fixed refusal', () => {
    // 1 clean run, 1 run that was refused once and then finished (hard fails, soft passes), 1 that never finished (both fail)
    const refused = result('bakery', 'claude-haiku-5-5', 2, 'core', (d) => {
      d.transcripts.o = (d.transcripts.o ?? []).flatMap((i) =>
        i.kind === 'tool_call' && /finish$/.test(i.name)
          ? [
              { ...i, toolUseId: 'refused-1', seq: i.seq - 0.5 },
              { kind: 'tool_result' as const, seq: i.seq - 0.4, ts: i.ts, toolUseId: 'refused-1', ok: false, preview: 'error: you cannot finish yet: 2 milestones still open ("a", "b"): mark them done first.', fullLength: 90, durationMs: 5 },
              i,
            ]
          : [i],
      );
    });
    const never = result('bakery', 'claude-haiku-5-5', 3, 'core', (d) => void (d.transcripts.o = (d.transcripts.o ?? []).filter((i) => !(i.kind === 'tool_call' && /finish$/.test(i.name)))));
    const rows = aggregate([result('bakery', 'claude-haiku-5-5', 1, 'core'), refused, never]);
    const bakery = rows[0];
    expect(bakery?.applicable['finish-clean']).toBe(3);
    expect(bakery?.passes['finish-clean']).toBe(1);
    expect(bakery?.passes['finish-soft']).toBe(2);
    expect(bakery).toMatchObject({ allPass: 1, allPassSoft: 2 });
    const finishTable = sections(rows).find((s) => s.title === 'finish');
    expect(finishTable?.header).toEqual(expect.arrayContaining(['finish-clean', 'finish-soft']));
    expect(renderTable(rows)).toMatch(/ALL\s+ALL soft/);
  });
  it('H6: guard-caught counts the runs where a finish was refused for an open question and the run still ended clean', () => {
    const QUESTION = 'error: you cannot finish yet: your question "Cart name and what you sell?" is still unanswered: end your turn and wait for the reply.';
    const MILESTONES = 'error: you cannot finish yet: 2 milestones still open ("a", "b"): mark them done first.';
    // a refused finish (with the given reply) is inserted before the run's accepted finish
    const refusedWith = (text: string, keepAccepted = true) => (d: ReturnType<typeof designRun>) => {
      d.transcripts.o = (d.transcripts.o ?? []).flatMap((i) =>
        i.kind === 'tool_call' && /finish$/.test(i.name)
          ? [
              { ...i, toolUseId: 'refused-1', seq: i.seq - 0.5 },
              { kind: 'tool_result' as const, seq: i.seq - 0.4, ts: i.ts, toolUseId: 'refused-1', ok: false, preview: text, fullLength: text.length, durationMs: 5 },
              ...(keepAccepted ? [i] : []),
            ]
          : [i],
      );
    };
    const clean = result('cafe-late', 'claude-sonnet-5-5', 1, 'core');
    const caught = result('cafe-late', 'claude-sonnet-5-5', 2, 'core', refusedWith(QUESTION));
    const bounced = result('cafe-late', 'claude-sonnet-5-5', 3, 'core', refusedWith(MILESTONES)); // refused for milestones, not a question
    const lost = result('cafe-late', 'claude-sonnet-5-5', 4, 'core', refusedWith(QUESTION, false)); // refused and never accepted: not clean
    expect(caught.score?.metrics.refusedFinishesQuestion).toBe(1);
    expect(bounced.score?.metrics.refusedFinishesQuestion).toBe(0);
    expect([clean, caught, bounced, lost].map(isGuardCaught)).toEqual([false, true, false, false]);
    expect(isGuardCaught({ ...clean, score: null })).toBe(false);
    const rows = aggregate([clean, caught, bounced, lost]);
    expect(rows[0]).toMatchObject({ scored: 4, guardCaught: 1 });
    expect(totalsByOrchestrator(rows)[0]).toMatchObject({ scenario: 'ALL', guardCaught: 1 });
    const overview = sections(rows).find((s) => s.title.startsWith('overview'));
    const col = overview?.header.indexOf('guard-caught') ?? -1;
    expect(col).toBeGreaterThan(0);
    expect(overview?.body[0]?.[col]).toBe('1');
    expect(renderTable(rows)).toMatch(/ALL soft\s+guard-caught/);
    const md = renderSummary([clean, caught, bounced, lost], { startedAt: 'a', endedAt: 'b', variant: null, orchestrators: ['claude-sonnet-5-5'], scenarios: ['cafe-late'], runsPerCell: 4, fake: false });
    expect(md).toMatch(/guard-caught = runs in which a finish was refused for an open question and the run still ended clean/);
  });
  it('one table per category that applied, then the overview', () => {
    const titles = sections(aggregate(results)).map((s) => s.title);
    expect(titles).toEqual(['requests', 'finish', 'app-works', 'overview (ALL = every applicable criterion passed)']);
    const table = renderTable(aggregate(results));
    expect(table).toMatch(/== requests ==/);
    expect(table).toMatch(/scenario\s+orch\s+runs\s+asked\s+ask-surfaced\s+options\s+topic/);
    expect(table).toMatch(/bakery\s+haiku\s+2\s+2\/2\s+2\/2/);
    expect(table).toMatch(/applied\s+acknowledged/);
    expect(table).toMatch(/ALL\s+haiku/);
    expect(table).toMatch(/MESSAGING\s+haiku/);
    expect(table).not.toMatch(/a spawned/); // no scenario used the spawn criteria
  });
  it('summary.md lists failures with category, criterion and the simulated user', () => {
    const md = renderSummary(results, { startedAt: 'a', endedAt: 'b', variant: null, orchestrators: ['claude-haiku-5-5'], scenarios: ['bakery'], runsPerCell: 2, fake: false, categories: ['requests'] });
    expect(md).toMatch(/### requests/);
    expect(md).toMatch(/- categories: requests/);
    expect(md).toMatch(/## Failures \(1 of 4 runs\)/);
    expect(md).toMatch(/- \[requests\] applied: answer .* is not in the produced files/);
    expect(md).toMatch(/the simulated user:/);
    expect(md).toMatch(/free text "Deep burgundy/);
  });
  it('describes what the user did in one line', () => {
    expect(describeUserAction({ at: 'x', sec: 4.2, type: 'resolve', rule: 'r', itemKind: 'question', title: 'Which colour?', answer: 'cool', picked: 1, decision: 'accept' })).toBe('4.2s: option 2 "cool" for question "Which colour?"');
    expect(describeUserAction({ at: 'x', sec: 9, type: 'resolve', rule: 'r', blocking: true, tool: 'Bash', decision: 'deny', comment: 'no' })).toBe('9s: deny for Bash prompt + comment "no"');
    expect(describeUserAction({ at: 'x', sec: 20, type: 'message', rule: 'r', text: 'rounded please' })).toBe('20s: sent chat message "rounded please"');
    expect(describeUserAction({ at: 'x', sec: 1, type: 'resolve', rule: 'r', decision: 'veto', itemKind: 'question', title: 'Q', error: '409 gone' })).toMatch(/\[FAILED: 409 gone\]/);
  });
});
