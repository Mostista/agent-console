import type { ResolveInboxRequest } from '@console/shared';
import { describe, expect, it } from 'vitest';
import { parseEvalArgs } from './args.js';
import { MAX_CHAT_ANSWERS, chatAsk, chatItem, chatQuestionCount, nextChatQuestion, plainDoneCriterion, plainScript, scorePlainRun } from './plain.js';
import { aggregate, renderSummary, renderTable, orchLabel, totalsByOrchestrator } from './report.js';
import { rescoreBatch } from './rescore.js';
import { serverEnv } from './server.js';
import { Tx, agent, at } from './testkit.js';
import { CRITERIA, type RunData, type RunResult, type ScenarioSpec } from './types.js';
import { SimulatedUser, chatReplyText, type RunEvents, type UserScript } from './user.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const QUESTION = 'I can style the page two ways.\n\nWhich colour scheme do you prefer?\n\n- Warm (cream and terracotta)\n- Cool (blue and grey)\n- Monochrome';
const NONE: RunEvents = { spawn: false, milestones: false, files: false };
const SPEC: ScenarioSpec = { id: 'dice', minSubagents: 0, maxSubagents: 6, spawnChecks: 'ifUsed' };

function plainRun(tx: Tx, over: Partial<RunData> = {}): RunData {
  return {
    scenario: SPEC,
    orchestrator: agent('o', 'dice-haiku-1', { tokens: 7000 }),
    subagents: [],
    transcripts: { o: tx.items },
    outcome: { ok: true, detail: 'the app works', steps: [], consoleErrors: [] },
    wallMs: 30_000,
    timedOut: false,
    ...over,
  };
}
const doneTx = () => new Tx().user(0, 'Build a dice roller').assistant(10, 'Built it.').turnEnd(10, 'Built it. Open index.html.');

describe('--plain flag plumbing', () => {
  it('parses --plain (default off)', () => {
    expect(parseEvalArgs([]).plain).toBe(false);
    expect(parseEvalArgs(['--plain', '--scenarios', 'dice', '--orchestrator', 'haiku'])).toMatchObject({ plain: true, scenarios: ['dice'] });
  });

  it('refuses scenarios that need the console (a second agent to message, permission prompts it answers)', () => {
    expect(() => parseEvalArgs(['--plain', '--scenarios', 'msg-peer'])).toThrow(/--plain cannot run/);
    expect(() => parseEvalArgs(['--plain', '--scenarios', 'perm-default'])).toThrow(/--plain cannot run/);
    expect(() => parseEvalArgs(['--scenarios', 'msg-peer']).plain).not.toThrow();
  });

  it('the isolated server gets CONSOLE_PLAIN_AGENTS=1 only for a plain run, whatever the parent environment holds', () => {
    const opts = { dataDir: 'D', port: 4980, webPort: 4981 };
    expect(serverEnv({ ...opts, plain: true }, { PATH: 'x' }).CONSOLE_PLAIN_AGENTS).toBe('1');
    expect(serverEnv(opts, { PATH: 'x' }).CONSOLE_PLAIN_AGENTS).toBeUndefined();
    expect(serverEnv({ ...opts, plain: false }, { CONSOLE_PLAIN_AGENTS: '1' }).CONSOLE_PLAIN_AGENTS).toBeUndefined();
    expect(serverEnv({ ...opts, plain: true }, {})).toMatchObject({ CONSOLE_PORT: '4980', CONSOLE_WEB_PORT: '4981', CONSOLE_DATA_DIR: 'D' });
  });
});

describe('questions asked in chat', () => {
  it('chatAsk uses the console\'s chat-question detector: a real question yes, a report or a sign-off no', () => {
    expect(chatAsk(QUESTION)).toMatchObject({ title: 'Which colour scheme do you prefer?', options: ['Warm', 'Cool', 'Monochrome'] });
    expect(chatAsk('Built it. Open index.html.')).toBeNull();
    expect(chatAsk('Done. Is there anything else I can help with?')).toBeNull();
  });

  it('nextChatQuestion looks only at turns that ended since the last look', () => {
    const tx = new Tx().user(0, 'go').turnEnd(5, QUESTION);
    expect(nextChatQuestion(tx.items, 0)).toMatchObject({ turnEnds: 1, ask: { title: 'Which colour scheme do you prefer?' } });
    expect(nextChatQuestion(tx.items, 1)).toEqual({ ask: null, turnEnds: 1 }); // already handled
    tx.user(9, 'Warm').turnEnd(20, 'Done.');
    expect(nextChatQuestion(tx.items, 1)).toEqual({ ask: null, turnEnds: 2 });
    expect(nextChatQuestion(new Tx().user(0, 'go').items, 0)).toEqual({ ask: null, turnEnds: 0 }); // no turn ended yet
  });

  it('an errored turn is not a question', () => {
    const tx = new Tx().user(0, 'go').turnEnd(5, QUESTION);
    (tx.items[1] as { isError: boolean }).isError = true;
    expect(nextChatQuestion(tx.items, 0).ask).toBeNull();
  });

  it('chatQuestionCount counts the turns that ended asking', () => {
    const tx = new Tx().user(0, 'go').turnEnd(5, QUESTION).user(9, 'Warm').turnEnd(20, 'Which font?').user(25, 'serif').turnEnd(30, 'Done.');
    expect(chatQuestionCount(tx.items)).toBe(2);
  });

  it('chatItem is a question item the scripted rules can match by title, flagged as a chat question', () => {
    const item = chatItem('o', chatAsk(QUESTION)!, 1, new Date(at(5)));
    expect(item).toMatchObject({ id: 'chat-1', agentId: 'o', kind: 'question', blocking: false, status: 'pending', source: 'chat', title: 'Which colour scheme do you prefer?', options: ['Warm', 'Cool', 'Monochrome'] });
    expect(item.createdAt).toBe(at(5));
  });

  it('plainScript moves console-event triggers (spawn, milestones) to the first file', () => {
    const script: UserScript = {
      delaySec: 4,
      rules: [],
      messages: [
        { name: 'a', text: 'x', when: { event: 'spawn', delaySec: 3 } },
        { name: 'b', text: 'y', when: { event: 'milestones', delaySec: 5, fallbackSec: 50 } },
        { name: 'c', text: 'z', when: { event: 'start', delaySec: 1 } },
        { name: 'd', text: 'w', when: { event: 'files', delaySec: 2 } },
      ],
    };
    expect(plainScript(script).messages.map((m) => m.when.event)).toEqual(['files', 'files', 'start', 'files']);
    expect(plainScript(script).messages[1]!.when).toEqual({ event: 'files', delaySec: 5, fallbackSec: 50 });
    expect(script.messages[0]!.when.event).toBe('spawn'); // the original is untouched
  });

  it('there is a cap on the answers the user gives to one agent', () => {
    expect(MAX_CHAT_ANSWERS).toBeGreaterThanOrEqual(3);
  });
});

describe('the simulated user answers a chat question in chat', () => {
  function setup(script: UserScript) {
    let now = Date.parse(at(0));
    const resolved: string[] = [];
    const sent: { id: string; text: string }[] = [];
    const user = new SimulatedUser(
      script,
      { resolve: async (id) => void resolved.push(id), send: async (id, text) => void sent.push({ id, text }) },
      { primaryId: 'o', inScope: () => true },
      () => now,
    );
    return { user, resolved, sent, advance: (sec: number) => void (now += sec * 1000) };
  }
  const script: UserScript = {
    delaySec: 4,
    rules: [{ name: 'colour', when: { kind: 'question', text: /colou?r/i }, reply: { do: 'option', index: 0, match: /cool/i }, applied: /cool/ }],
    messages: [],
  };

  it('sends the scripted answer as a chat message to the agent after the delay, never through the inbox API', async () => {
    const s = setup(script);
    s.user.observeChat(chatItem('o', chatAsk(QUESTION)!, 1, new Date(at(0))));
    expect(s.user.busy).toBe(true);
    s.advance(3);
    await s.user.tick(NONE);
    expect(s.sent).toEqual([]);
    s.advance(1.5);
    await s.user.tick(NONE);
    expect(s.sent).toEqual([{ id: 'o', text: 'Cool' }]);
    expect(s.resolved).toEqual([]);
    expect(s.user.busy).toBe(false);
    expect(s.user.log).toHaveLength(1);
    expect(s.user.log[0]).toMatchObject({ type: 'message', rule: 'colour', agentId: 'o', text: 'Cool', itemKind: 'question', title: 'Which colour scheme do you prefer?', answer: 'Cool', picked: 1, expect: 'cool' });
  });

  it('a question with no matching rule gets the default free-text answer, and the same question is answered once', async () => {
    const s = setup({ delaySec: 1, rules: [], messages: [] });
    const item = chatItem('o', chatAsk('Before I start, what should the page be called?')!, 1, new Date(at(0)));
    s.user.observeChat(item);
    s.user.observeChat(item);
    s.advance(2);
    await s.user.tick(NONE);
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]!.text).toMatch(/Teal Corner/);
  });

  it('a "skip" rule tells the agent to decide, in the console\'s wording; an "ignore" rule says nothing', async () => {
    const skip = setup({ delaySec: 1, rules: [{ name: 's', when: { kind: 'question' }, reply: { do: 'skip' } }], messages: [] });
    skip.user.observeChat(chatItem('o', chatAsk(QUESTION)!, 1, new Date(at(0))));
    skip.advance(2);
    await skip.user.tick(NONE);
    expect(skip.sent.map((m) => m.text)).toEqual(['Skip that question and decide yourself.']);
    const ignore = setup({ delaySec: 1, rules: [{ name: 'i', when: { kind: 'question' }, reply: { do: 'ignore' } }], messages: [] });
    ignore.user.observeChat(chatItem('o', chatAsk(QUESTION)!, 1, new Date(at(0))));
    expect(ignore.user.busy).toBe(false);
  });

  it('chatReplyText: the answer, plus the comment on its own line', () => {
    const body = (b: Partial<ResolveInboxRequest>): ResolveInboxRequest => ({ decision: 'accept', ...b });
    expect(chatReplyText(body({ answer: 'Warm' }))).toBe('Warm');
    expect(chatReplyText(body({ answer: 'Warm', comment: 'keep it light' }))).toBe('Warm\nkeep it light');
    expect(chatReplyText(body({}))).toBe('Yes, go ahead.');
    expect(chatReplyText(body({ decision: 'veto' }))).toBe('Skip that question and decide yourself.');
  });
});

describe('plain scoring', () => {
  it('a finished run with a working app passes; every console criterion is n/a, not a fail', () => {
    const score = scorePlainRun(plainRun(doneTx()));
    expect(score.pass).toBe(true);
    expect(score.criteria.map((c) => c.id)).toEqual(['finish-soft', 'app']);
    expect(score.criteria.every((c) => c.ok)).toBe(true);
    expect(score.notApplicable).toEqual(CRITERIA.filter((c) => c !== 'finish-soft' && c !== 'app'));
    expect(score.notApplicable).toEqual(expect.arrayContaining(['spawned', 'finish', 'finish-clean', 'milestones-set', 'asked', 'prompts-seen', 'msg-delivered', 'ask-surfaced']));
    expect(score.metrics).toMatchObject({ tokensTotal: 7000, wallMs: 30_000, questions: 0, prompts: 0, subagentCount: 0 });
    expect(score.metrics.questionsViaRequest).toBeUndefined();
  });

  it('there is no finish / milestone / spawn failure for a run that never used the console', () => {
    // The console scorer would fail this run on "never called finish"; the plain scorer must not.
    expect(scorePlainRun(plainRun(doneTx())).criteria.some((c) => !c.ok)).toBe(false);
  });

  it('a broken app fails app-works only', () => {
    const score = scorePlainRun(plainRun(doneTx(), { outcome: { ok: false, detail: 'Roll does nothing', steps: [], consoleErrors: [] } }));
    expect(score.pass).toBe(false);
    expect(score.criteria.filter((c) => !c.ok).map((c) => c.id)).toEqual(['app']);
  });

  it('a scenario without an outcome check scores finish-soft alone', () => {
    const score = scorePlainRun(plainRun(doneTx(), { scenario: { ...SPEC, outcomeCheck: false } }));
    expect(score.criteria.map((c) => c.id)).toEqual(['finish-soft']);
    expect(score.notApplicable).toContain('app');
  });

  it('counts the questions asked in chat', () => {
    const tx = new Tx().user(0, 'go').turnEnd(5, QUESTION).user(9, 'Warm').turnEnd(20, 'Done.');
    const score = scorePlainRun(plainRun(tx));
    expect(score.metrics.questions).toBe(1);
    expect(score.pass).toBe(true); // the question was answered and the last turn is a result
  });

  describe('finish-soft: the turn ended with the task done', () => {
    it('fails when the last turn ends asking (unanswered)', () => {
      const c = plainDoneCriterion(plainRun(new Tx().user(0, 'go').turnEnd(5, QUESTION)));
      expect(c).toMatchObject({ id: 'finish-soft', ok: false });
      expect(c.detail).toMatch(/ended asking: "Which colour scheme/);
    });
    it('fails when no turn ended, on an error turn, an empty last message, or a timeout', () => {
      expect(plainDoneCriterion(plainRun(new Tx().user(0, 'go'))).ok).toBe(false);
      const err = new Tx().user(0, 'go').turnEnd(5, 'x');
      (err.items[1] as { isError: boolean; subtype: string }).isError = true;
      (err.items[1] as { subtype: string }).subtype = 'error_max_turns';
      expect(plainDoneCriterion(plainRun(err)).detail).toMatch(/error_max_turns/);
      expect(plainDoneCriterion(plainRun(new Tx().user(0, 'go').turnEnd(5, ''))).detail).toMatch(/no text/);
      const timedOut = plainDoneCriterion(plainRun(doneTx(), { timedOut: true }));
      expect(timedOut.ok).toBe(false);
      expect(timedOut.detail).toMatch(/timed out/);
    });
    it('fails when the agent ended in the error state', () => {
      const run = plainRun(doneTx(), { orchestrator: agent('o', 'dice-haiku-1', { state: 'error' }) });
      expect(plainDoneCriterion(run).ok).toBe(false);
    });
    it('a sign-off question after the result is still a finished task', () => {
      expect(plainDoneCriterion(plainRun(new Tx().user(0, 'go').turnEnd(5, 'Built it. Anything else I can help with?'))).ok).toBe(true);
    });
  });
});

describe('plain rows in the report', () => {
  const result = (over: Partial<RunResult>): RunResult => {
    const run = plainRun(doneTx());
    return {
      scenario: 'dice',
      orchestrator: 'claude-haiku-5-5',
      run: 1,
      dir: 'dice/haiku-1',
      startedAt: at(0),
      timedOut: false,
      score: scorePlainRun(run),
      outcome: run.outcome,
      finalAnswer: 'Built it.',
      workers: [],
      ...over,
    };
  };

  it('a plain row is labelled "(plain)" and kept apart from the console row of the same scenario and model', () => {
    const rows = aggregate([result({ plain: true }), result({ plain: false, score: { ...result({}).score!, criteria: [], pass: true } })]);
    expect(rows.map((r) => [r.scenario, r.plain])).toEqual([['dice', false], ['dice', true]]);
    const table = renderTable(rows);
    expect(table).toMatch(/dice\s+haiku \(plain\)/);
    expect(table).toMatch(/dice\s+haiku\s{2,}/);
    expect(orchLabel('claude-haiku-5-5', true)).toBe('haiku (plain)');
    expect(orchLabel('claude-haiku-5-5', false)).toBe('haiku');
  });

  it('plain totals are a row of their own; criteria that do not apply show as "-" and there is no failure', () => {
    const rows = aggregate([result({ plain: true })]);
    const totals = totalsByOrchestrator(rows);
    expect(totals).toHaveLength(1);
    expect(totals[0]).toMatchObject({ scenario: 'ALL', plain: true, allPass: 1 });
    expect(totals[0]!.applicable.finish).toBe(0);
    const md = renderSummary([result({ plain: true })], { startedAt: 's', endedAt: 'e', variant: null, orchestrators: ['claude-haiku-5-5'], scenarios: ['dice'], runsPerCell: 1, fake: false, plain: true });
    expect(md).toContain('PLAIN: the orchestrator is a bare claude process');
    expect(md).toContain('| dice | haiku (plain) | 1 | 1/1 |');
    expect(md).toContain('## Failures (0 of 1 runs)');
    expect(md).toMatch(/- dice \/ haiku \(plain\) \/ 1: pass, 7\.0k tokens, 30s, 1 turns, 0 question\(s\) in chat, workers: none/);
    expect(md).not.toMatch(/prompt\(s\)/);
  });

  it('run.json keeps plain: true (RunResult.plain) and a plain batch rescored from disk is scored as plain', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plain-rescore-'));
    try {
      const run = plainRun(doneTx());
      const rel = path.join('dice', 'haiku-1');
      const o = agent('o', 'dice-haiku-1', { tokens: 7000 });
      fs.mkdirSync(path.join(dir, rel, 'transcripts'), { recursive: true });
      fs.writeFileSync(path.join(dir, rel, 'transcripts', 'dice-haiku-1.json'), JSON.stringify({ agent: o, items: run.transcripts.o }));
      fs.writeFileSync(path.join(dir, rel, 'outcome.json'), JSON.stringify(run.outcome));
      const stored = result({ plain: true, dir: rel });
      fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify({ meta: { startedAt: 's', endedAt: 'e', variant: null, orchestrators: ['claude-haiku-5-5'], scenarios: ['dice'], runsPerCell: 1, fake: false, plain: true }, runs: [stored] }));
      const out = rescoreBatch(dir);
      expect(out.results[0]!.plain).toBe(true);
      expect(out.results[0]!.score!.criteria.map((c) => c.id)).toEqual(['finish-soft', 'app']);
      expect(out.results[0]!.rescored!.flips).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
