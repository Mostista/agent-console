import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BRIEF_LIMIT_MAX, BRIEF_LIMIT_MIN, type Settings, type TimelineEvent } from '@console/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyArmSettings, armLine, armOf, readArm, type ArmInfo } from './arm.js';
import { USAGE, parseEvalArgs, parseRevisitDelay, parseSettingsJson, parseWorkerModel } from './args.js';
import { planJobs, withWorkerModel, workerModelSentence } from './plan.js';
import { renderSummary, type SummaryMeta } from './report.js';
import { REVISIT_MESSAGE, changeMessageOf, readyToRevisit, revisitCriteria, revisitFacts, revisitGap, revisitWaitLeftMs } from './revisit.js';
import { SCENARIOS, scenarioById, scenarioCategories } from './registry.js';
import { renderScoreboard, tokensSection, writeScoreboard, type TokenRun } from './scoreboard.js';
import { scoreRun } from './score.js';
import { LONG_TASK, SPEC, Tx, agent, at, goodRun } from './testkit.js';
import type { CriterionId, RunData } from './types.js';

// ---------------------------------------------------------------------------------------------------------------- args

describe('--worker-model, --settings, --arm', () => {
  it('parse into the args and default to null', () => {
    expect(parseEvalArgs([], {})).toMatchObject({ workerModel: null, settings: null, arm: null });
    const a = parseEvalArgs(['--worker-model', 'Sonnet', '--settings', '{"workerCacheTtl":"5m","tokenTools":{"rtk":true}}', '--arm', 'ttl-5m'], {});
    expect(a.workerModel).toBe('sonnet');
    expect(a.settings).toEqual({ workerCacheTtl: '5m', tokenTools: { rtk: true } });
    expect(a.arm).toBe('ttl-5m');
  });

  it('reject a bad worker model, bad JSON, a non-object and an empty label', () => {
    expect(() => parseWorkerModel('opus')).toThrow(/sonnet or haiku/);
    expect(() => parseSettingsJson('{nope')).toThrow(/valid JSON/);
    expect(() => parseSettingsJson('[1]')).toThrow(/JSON object/);
    expect(() => parseSettingsJson('"x"')).toThrow(/JSON object/);
    expect(() => parseEvalArgs(['--arm', '  '], {})).toThrow(/must not be empty/);
  });

  it('reads --settings from a file with @ (PowerShell strips inline quotes)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-arm-'));
    const file = path.join(dir, 'arm.json');
    fs.writeFileSync(file, '{"orchestratorTools":"coordinator"}');
    try {
      expect(parseSettingsJson(`@${file}`)).toEqual({ orchestratorTools: 'coordinator' });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('--worker-model on the scenarios', () => {
  it('sets modelRule.all and appends one sentence to the brief of spawn scenarios only', () => {
    const team = scenarioById('team')!;
    const w = withWorkerModel(team, 'sonnet');
    expect(w.modelRule).toEqual({ all: 'sonnet' });
    expect(w.prompt).toBe(`${team.prompt} ${workerModelSentence('sonnet')}`);
    expect(workerModelSentence('haiku')).toBe('Spawn workers with model haiku.');
    expect(withWorkerModel(w, 'sonnet').prompt).toBe(w.prompt); // idempotent
    const control = scenarioById('control')!;
    expect(withWorkerModel(control, 'sonnet')).toBe(control);
  });

  it('planJobs applies it to every selected spawn scenario and marks the job', () => {
    const jobs = planJobs({ runs: 1, scenarios: ['team', 'revisit', 'control'], orchestrators: ['claude-opus-5-5'], workerModel: 'sonnet' });
    expect(jobs.map((j) => j.workerModel)).toEqual(['sonnet', 'sonnet', undefined]);
    expect(jobs[0]?.scenario.modelRule).toEqual({ all: 'sonnet' });
    expect(jobs[1]?.scenario.prompt.endsWith('Spawn workers with model sonnet.')).toBe(true);
    expect(jobs[2]?.scenario.modelRule).toBeUndefined();
    // without the flag the scenarios are the registry's own
    expect(planJobs({ runs: 1, scenarios: ['team'], orchestrators: ['claude-opus-5-5'] })[0]?.scenario).toBe(scenarioById('team'));
  });
});

// ---------------------------------------------------------------------------------------------------------------- arm

describe('the arm', () => {
  const settings = { workerCacheTtl: '5m' };

  it('is built from the args and printed in one line', () => {
    const arm = armOf({ arm: 'ttl-5m', settings, workerModel: 'sonnet' });
    expect(arm).toEqual({ label: 'ttl-5m', settings, workerModel: 'sonnet' });
    expect(armLine(arm)).toBe('ttl-5m | settings {"workerCacheTtl":"5m"} | workers sonnet');
    expect(armLine(armOf({ arm: null, settings: null, workerModel: null }))).toBe('(none)');
    expect(armLine(null)).toBe('(none)');
  });

  it('is PATCHed to /api/settings and read back', async () => {
    const calls: [string, string, unknown][] = [];
    const client = {
      api: vi.fn(async (method: string, url: string, body?: unknown) => {
        calls.push([method, url, body]);
        return method === 'GET' ? { workerCacheTtl: '5m', other: 1 } : {};
      }),
    };
    const notes = await applyArmSettings(client as never, settings);
    expect(calls[0]).toEqual(['PATCH', '/api/settings', settings]);
    expect(notes[0]).toMatch(/workerCacheTtl="5m"/);
  });

  it('warns when the server accepted a key it does not report back', async () => {
    const client = { api: async (method: string) => (method === 'GET' ? { other: 1 } : {}) };
    expect((await applyArmSettings(client as never, settings))[0]).toMatch(/WARNING.*workerCacheTtl.*ignored/);
  });

  it('stops the round with a clear error on a non-2xx answer', async () => {
    const client = {
      api: async () => {
        throw new Error('PATCH /api/settings -> 400 {"message":"unknown setting workerCacheTtl"}');
      },
    };
    await expect(applyArmSettings(client as never, settings)).rejects.toThrow(/server rejected --settings .*workerCacheTtl.*400.*stopped before any run/s);
  });

  it('is stored in results.json (top level or meta) and read back; older folders have none', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-arm-'));
    try {
      expect(readArm(dir)).toBeNull();
      const arm: ArmInfo = { label: 'caveman', settings: { tokenTools: { caveman: true } }, workerModel: 'sonnet' };
      fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify({ meta: {}, arm, runs: [] }));
      expect(readArm(dir)).toEqual(arm);
      fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify({ meta: { arm }, runs: [] }));
      expect(readArm(dir)).toEqual(arm);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('shows in the summary header only when there is one', () => {
    const meta: SummaryMeta = { startedAt: 'a', endedAt: 'b', variant: null, orchestrators: [], scenarios: [], runsPerCell: 1, fake: false };
    expect(renderSummary([], meta)).not.toMatch(/- arm:/);
    expect(renderSummary([], { ...meta, arm: { label: 'ttl-5m', settings, workerModel: null } })).toMatch(/- arm: ttl-5m \| settings \{"workerCacheTtl":"5m"\}\n/);
  });
});

// ---------------------------------------------------------------------------------------------------------------- scoreboard by arm

describe('the scoreboard by arm', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  /** A round folder with an arm, a tokens.json and no runs with metrics (enough for the arm lines and the tokens rows). */
  function round(arm: ArmInfo, usd: number, cacheRead: number): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-round-'));
    dirs.push(root);
    fs.writeFileSync(path.join(root, 'results.json'), JSON.stringify({ meta: {}, arm, runs: [] }));
    const total = { usd, apiTurns: 10, usage: { input: 100, cacheWrite: 12_000, cacheRead, output: 3000 } };
    fs.writeFileSync(path.join(root, 'tokens.json'), JSON.stringify({ folder: path.basename(root), runs: [{ dir: 'team/opus-1', scenario: 'team', model: 'claude-opus-5-5', total }, { dir: 'team/opus-2', scenario: 'team', model: 'claude-opus-5-5', total: { ...total, usd: usd + 0.2 } }] }));
    return root;
  }

  it('prints an Arm line per folder and a tokens row per scenario for both rounds', () => {
    const a = round({ label: 'baseline', settings: null, workerModel: 'sonnet' }, 1, 100_000);
    const b = round({ label: 'ttl-5m', settings: { workerCacheTtl: '5m' }, workerModel: 'sonnet' }, 0.8, 90_000);
    const out = path.join(a, 'scoreboard.md');
    writeScoreboard([b], out, [a]);
    const text = fs.readFileSync(out, 'utf8');
    expect(text).toMatch(/Arm: `[^`]+` ttl-5m \| settings \{"workerCacheTtl":"5m"\} \| workers sonnet/);
    expect(text).toMatch(/Previous arm: `[^`]+` baseline \| no settings \| workers sonnet/);
    expect(text).toContain('### Tokens and USD per run');
    expect(text).toMatch(/\| team \| opus \| ttl-5m \| 2 \| 100 \| 12\.0k \| 90\.0k \| 3\.0k \| \$0\.900 \|/);
    expect(text).toMatch(/\| team \| opus \| \[baseline\] \| 2 \| 100 \| 12\.0k \| 100\.0k \| 3\.0k \| \$1\.100 \|/);
  });

  it('leaves both out for folders without an arm or tokens.json (older rounds)', () => {
    const text = renderScoreboard({ folders: ['x'], runs: [], dropped: 0, withTokens: 0, serverErrors: {}, generatedAt: '2026-11-08', arms: [{ folder: 'x', arm: null }] });
    expect(text).not.toMatch(/Arm:/);
    expect(text).not.toMatch(/Tokens and USD per run/);
  });

  it('tokensSection marks a scenario one round lacks with dashes', () => {
    const run: TokenRun = { scenario: 'team', model: 'claude-opus-5-5', input: 10, cacheWrite: 20, cacheRead: 30, output: 40, usd: 0.5 };
    const s = tokensSection([run], 'a', [{ ...run, scenario: 'revisit' }], 'b')!;
    expect(s.body.map((r) => r.slice(0, 5))).toEqual([
      ['revisit', 'opus', 'a', '0', '-'],
      ['revisit', 'opus', '[b]', '1', '10'],
      ['team', 'opus', 'a', '1', '10'],
      ['team', 'opus', '[b]', '0', '-'],
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------- revisit

const REVISIT = { ...SPEC, id: 'revisit', expect: { revisit: true } } as RunData['scenario'];
const OK_FINISH = 'ok: you are finished. Reply with one short closing line.';
const failing = (run: RunData): CriterionId[] => scoreRun(run).criteria.filter((c) => !c.ok).map((c) => c.id);
const criterion = (run: RunData, id: CriterionId) => revisitCriteria(run).find((c) => c.id === id)!;

/** First phase (two workers, results, a finish), then the change request; `second` appends what the orchestrator does next. */
function revisitRun(second: (tx: Tx) => void, over: Partial<RunData> = {}): RunData {
  const base = goodRun();
  const o = new Tx()
    .user(0, 'Build a tip calculator with a history panel')
    .tool(1, 'mcp__console__spawn', { name: 'markup', task: LONG_TASK, model: 'haiku' }, { text: 'Started markup.' })
    .tool(2, 'mcp__console__spawn', { name: 'logic', task: LONG_TASK, model: 'sonnet' }, { text: 'Started logic.' })
    .assistant(3, 'Both workers are running, waiting for their results.')
    .turnEnd(3, 'waiting')
    .user(20, '[result from markup]\nindex.html and styles.css written.')
    .user(30, '[result from logic]\napp.js written and checked.')
    .tool(32, 'mcp__console__finish', { outcome: 'Tip calculator built' }, { text: OK_FINISH })
    .assistant(33, 'The tip calculator is ready in index.html.')
    .turnEnd(33, 'The tip calculator is ready in index.html.')
    .user(100, REVISIT_MESSAGE);
  second(o);
  const sa = new Tx().user(2, LONG_TASK).assistant(18, 'index.html and styles.css written.').turnEnd(18, 'done');
  return { ...base, scenario: REVISIT, transcripts: { o: o.items, a: sa.items, b: sa.items }, ...over };
}

const revive = (tx: Tx): void => {
  tx.tool(101, 'mcp__console__message', { to: 'logic', text: 'Add date and time to each history entry, and a Clear history button.' }, { text: 'ok (revived logic)' })
    .user(120, '[result from logic]\nhistory shows times; Clear history added.')
    .tool(125, 'mcp__console__finish', { outcome: 'History now has times and a Clear button' }, { text: OK_FINISH })
    .assistant(126, 'Done: the history shows the time and can be cleared.')
    .turnEnd(126, 'Done');
};

describe('revisit criteria', () => {
  it('pass when the orchestrator revives a worker, retires it and finishes twice, and the app works', () => {
    const run = revisitRun(revive);
    expect(revisitCriteria(run).map((c) => [c.id, c.ok])).toEqual([['revived', true], ['retired', true], ['finish-twice', true], ['app-after-change', true]]);
    expect(criterion(run, 'revived').detail).toMatch(/revived logic/);
    expect(criterion(run, 'finish-twice').detail).toMatch(/2 accepted finishes, 1 after the change request/);
    // and the single-finish criteria do not trip over the first finish coming before the second phase's results
    expect(failing(run)).toEqual([]);
  });

  it('revived fails when a new worker is spawned for the change and nobody is revived', () => {
    const run = revisitRun((tx) =>
      tx
        .tool(101, 'mcp__console__spawn', { name: 'history2', task: LONG_TASK, model: 'sonnet' }, { text: 'Started history2.' })
        .user(120, '[result from history2]\ndone')
        .tool(125, 'mcp__console__finish', { outcome: 'ok' }, { text: OK_FINISH }),
    );
    const c = criterion(run, 'revived');
    expect(c.ok).toBe(false);
    expect(c.detail).toMatch(/spawned history2 .* revived no retired worker/);
  });

  it('revived passes when a worker is revived and one more is spawned, and when nobody is spawned either', () => {
    const both = revisitRun((tx) => {
      revive(tx);
      tx.tool(127, 'mcp__console__spawn', { name: 'extra', task: LONG_TASK }, { text: 'Started extra.' });
    });
    expect(criterion(both, 'revived')).toMatchObject({ ok: true, detail: expect.stringContaining('also spawned extra') });
    const alone = revisitRun((tx) => tx.tool(125, 'mcp__console__finish', { outcome: 'ok' }, { text: OK_FINISH }));
    expect(criterion(alone, 'revived')).toMatchObject({ ok: true, detail: expect.stringContaining('made the change itself') });
  });

  it('a refused message is not a revival', () => {
    const run = revisitRun((tx) => tx.tool(101, 'mcp__console__message', { to: 'logic', text: 'x' }, { ok: false, text: 'error: logic has finished' }));
    expect(revisitFacts(run).revived).toEqual([]);
  });

  it('takes the journal as evidence: a revived event on a worker after the request', () => {
    const ev = (kind: TimelineEvent['kind'], sec: number, text: string): TimelineEvent => ({ id: `e${sec}`, agentId: 'b', at: at(sec), kind, text });
    const run = revisitRun((tx) => tx.tool(125, 'mcp__console__finish', { outcome: 'ok' }, { text: OK_FINISH }), { timelines: { b: [ev('revived', 101, 'Revived')] } });
    expect(revisitFacts(run).revived).toEqual(['logic']);
    // an event from before the request (the user's own revive of an old run) does not count
    const early = revisitRun((tx) => tx.tool(125, 'mcp__console__finish', { outcome: 'ok' }, { text: OK_FINISH }), { timelines: { b: [ev('revived', 50, 'Revived')] } });
    expect(revisitFacts(early).revived).toEqual([]);
  });

  it('revived and finish-twice fail when the change request never arrived (no first finish)', () => {
    const o = new Tx().user(0, 'Build it').tool(1, 'mcp__console__spawn', { name: 'markup', task: LONG_TASK }, { text: 'Started markup.' }).assistant(2, 'working').turnEnd(2, 'working');
    const run = goodRun({ scenario: REVISIT, transcripts: { ...goodRun().transcripts, o: o.items } });
    expect(changeMessageOf(o.items)).toBeUndefined();
    expect(criterion(run, 'revived')).toMatchObject({ ok: false, detail: expect.stringContaining('never reached') });
    expect(criterion(run, 'finish-twice').ok).toBe(false);
  });

  it('finish-twice fails with a single accepted finish after the request', () => {
    const run = revisitRun((tx) => tx.assistant(101, 'I will think about it.'), { timedOut: true });
    const c = criterion(run, 'finish-twice');
    expect(c.ok).toBe(false);
    expect(c.detail).toMatch(/1 accepted finish\(es\).*0 after the change request.*timed out/);
  });

  it('finish-twice does not count a refused second finish', () => {
    const run = revisitRun((tx) => tx.tool(125, 'mcp__console__finish', { outcome: 'x' }, { ok: false, text: 'error: 1 subagent is still running (logic)' }));
    expect(criterion(run, 'finish-twice')).toMatchObject({ ok: false, detail: expect.stringContaining('1 refused') });
  });

  it('retired: a team retire call, workers on the shelf, or "Retired by" in the journal; none of them fails', () => {
    const run = revisitRun(revive);
    expect(criterion(run, 'retired').detail).toMatch(/on the shelf at the end: markup, logic/);
    const open = { ...run, subagents: run.subagents.map((s) => ({ ...s, finished: null })) };
    expect(criterion(open, 'retired')).toMatchObject({ ok: false, detail: expect.stringContaining('no worker was retired') });
    const viaTeam = revisitRun((tx) => tx.tool(101, 'mcp__console__team', { retire: ['markup'] }, { text: 'ok: retired markup' }));
    const teamOpen = { ...viaTeam, subagents: viaTeam.subagents.map((s) => ({ ...s, finished: null })) };
    expect(criterion(teamOpen, 'retired')).toMatchObject({ ok: true, detail: expect.stringContaining('1 team retire call(s)') });
    const refusedTeam = revisitRun((tx) => tx.tool(101, 'mcp__console__team', { retire: ['markup'] }, { ok: false, text: 'error: markup is working' }));
    expect(criterion({ ...refusedTeam, subagents: refusedTeam.subagents.map((s) => ({ ...s, finished: null })) }, 'retired').ok).toBe(false);
    const journal = { ...open, timelines: { a: [{ id: 'e1', agentId: 'a', at: at(40), kind: 'finished', text: 'Retired by revisit-opus-1' } as TimelineEvent] } };
    expect(criterion(journal, 'retired')).toMatchObject({ ok: true, detail: expect.stringContaining('"Retired by" in the journal for markup') });
  });

  it('app-after-change follows the outcome check', () => {
    expect(criterion(revisitRun(revive, { outcome: null }), 'app-after-change')).toMatchObject({ ok: false, detail: 'outcome check did not run' });
    const bad = revisitRun(revive, { outcome: { ok: false, detail: 'failed: clear history empties the list', steps: [], consoleErrors: [] } });
    expect(criterion(bad, 'app-after-change')).toMatchObject({ ok: false, detail: 'failed: clear history empties the list' });
  });

  it('only a scenario with expect.revisit gets the criteria, and the gap only exists there', () => {
    const run = revisitRun(revive);
    expect(scoreRun(run).criteria.map((c) => c.id)).toEqual(expect.arrayContaining(['revived', 'retired', 'finish-twice', 'app-after-change']));
    const plain = goodRun();
    expect(scoreRun(plain).criteria.some((c) => c.id === 'revived')).toBe(false);
    expect(revisitGap(plain)).toBeUndefined();
    expect(revisitGap(run)).toBeDefined();
  });

  it('without the gap rule the first finish would look early; with it the premature-claim check ignores the pause between the two phases', () => {
    const run = revisitRun(revive);
    const score = scoreRun(run);
    expect(score.criteria.find((c) => c.id === 'finish')?.ok).toBe(true);
    expect(score.criteria.find((c) => c.id === 'waited')?.ok).toBe(true);
  });
});

describe('the revisit scenario and harness', () => {
  it('is registered, expects a team, and is scored on the revisit category', () => {
    const s = scenarioById('revisit')!;
    expect(SCENARIOS.map((x) => x.id)).toContain('revisit');
    expect(s).toMatchObject({ kind: 'app', expectSpawn: true, minSubagents: 2, timeoutMin: 20, expect: { revisit: true } });
    expect(s.prompt).toMatch(/history panel listing the last 10 calculations/);
    expect(s.prompt).toMatch(/only ask me if you must/);
    expect(scenarioCategories(s)).toContain('revisit');
    expect(REVISIT_MESSAGE).toBe('Change: the history panel must also show the date and time of each calculation and have a Clear history button. Use your team.');
  });

  it('the user comes back only when the orchestrator is on the shelf and no longer busy', () => {
    const o = agent('o', 'revisit-opus-1', { state: 'stopped', finished: true });
    expect(readyToRevisit(o)).toBe(true);
    expect(readyToRevisit(agent('o', 'x', { state: 'working', finished: true }))).toBe(false);
    expect(readyToRevisit(agent('o', 'x', { state: 'stopped', finished: true, queued: 1 }))).toBe(false);
    expect(readyToRevisit(agent('o', 'x', { state: 'waiting' }))).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------- cycle 2 arms and --revisit-delay

/** The cycle 2 arm files (docs/cycle2-plan.md section 2). Typed against Settings, so a key the product lacks fails the typecheck. */
const CYCLE2_ARMS: Record<string, Partial<Settings>> = {
  'ttl-all-5m': { orchestratorCacheTtl: '5m' },
  'effort-low': { orchestratorEffort: 'low' },
  advisor: { orchestratorAdvisor: 'opus' },
  'board-auto': { boardAuto: true },
  textcheck: { textFirstChecks: true },
  brief: { briefLimit: 900 },
  gate: { gate: 'report', briefSchema: true },
  'gate-brief': { gate: 'report', briefSchema: true },
  'gate-brief-owns': { gate: 'report', briefSchema: true, ownership: 'block' },
  'all-review': { gate: 'report+finish', briefSchema: true, ownership: 'block', reviewWorkers: true, teamShapes: true },
  guards: { stallRule: true, claimGuard: true },
};

/** The cycle 3 arm files (docs/cycle3-plan.md sections 2 and 4). The Sonnet orchestrator itself is `--orchestrator sonnet`, not a setting of the arm. */
const CYCLE3_ARMS: Record<string, Partial<Settings>> = {
  'sonnet-finishwaits': { finishWaits: true },
  'reviewer-runs': { reviewWorkers: true, reviewerRuns: true },
  evaluator: { evaluator: 'firstFinish' },
  'review-eval': { reviewWorkers: true, reviewerRuns: true, evaluator: 'firstFinish' },
  testwriter: { testWriter: true, gate: 'report+finish' },
  'worker-effort-low': { workerEffort: 'low' },
  'advisor-prompt': { orchestratorAdvisor: 'opus', advisorPrompt: true },
};

describe('evals/arms/*.json', () => {
  const dir = path.resolve(__dirname, '..', 'arms');

  it('has a file for every cycle 3 setting arm, with exactly the settings of the plan', () => {
    for (const [name, settings] of Object.entries(CYCLE3_ARMS)) {
      const file = path.join(dir, `${name}.json`);
      expect(fs.existsSync(file), name).toBe(true);
      expect(JSON.parse(fs.readFileSync(file, 'utf8')), name).toEqual(settings);
    }
  });

  it('has a file for every cycle 2 setting arm, with exactly the settings of the plan', () => {
    for (const [name, settings] of Object.entries(CYCLE2_ARMS)) {
      const file = path.join(dir, `${name}.json`);
      expect(fs.existsSync(file), name).toBe(true);
      expect(JSON.parse(fs.readFileSync(file, 'utf8')), name).toEqual(settings);
    }
  });

  it('every arm file in the folder is a JSON object that --settings @file accepts', () => {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    expect(files.length).toBeGreaterThanOrEqual(15);
    for (const f of files) {
      const parsed = parseSettingsJson(`@${path.join(dir, f)}`);
      expect(parsed, f).not.toBeNull();
      expect(Object.keys(parsed ?? {}).length, f).toBeGreaterThan(0);
    }
  });

  it('the briefLimit of the brief arm is inside the range the server accepts', () => {
    const limit = CYCLE2_ARMS.brief?.briefLimit ?? 0;
    expect(limit).toBeGreaterThanOrEqual(BRIEF_LIMIT_MIN);
    expect(limit).toBeLessThanOrEqual(BRIEF_LIMIT_MAX);
  });
});

describe('--revisit-delay', () => {
  it('defaults to 0 (the change request goes out at once) and takes minutes, fractions included', () => {
    expect(parseEvalArgs([], {}).revisitDelayMin).toBe(0);
    expect(parseEvalArgs(['--revisit-delay', '6'], {}).revisitDelayMin).toBe(6);
    expect(parseEvalArgs(['--revisit-delay', '0.5', '--scenarios', 'revisit'], {}).revisitDelayMin).toBe(0.5);
  });

  it('rejects a negative number, text, an empty value and more than 3 hours', () => {
    for (const bad of ['-1', 'soon', '', '181']) expect(() => parseRevisitDelay(bad), bad).toThrow(/--revisit-delay must be a number of minutes/);
    expect(parseRevisitDelay(undefined)).toBe(0);
    expect(parseRevisitDelay('180')).toBe(180);
  });

  it('is in the usage text', () => {
    expect(USAGE).toMatch(/--revisit-delay MIN/);
  });

  it('revisitWaitLeftMs counts down from the moment the orchestrator was seen finished and is 0 without a delay', () => {
    expect(revisitWaitLeftMs(1000, 1000, 0)).toBe(0);
    expect(revisitWaitLeftMs(1000, 1000, 6)).toBe(360_000);
    expect(revisitWaitLeftMs(1000, 181_000, 6)).toBe(180_000);
    expect(revisitWaitLeftMs(1000, 361_000, 6)).toBe(0);
    expect(revisitWaitLeftMs(1000, 999_999, 6)).toBe(0); // never negative
    expect(revisitWaitLeftMs(0, 15_000, 0.5)).toBe(15_000);
  });
});
