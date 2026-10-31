/** Persistent workers (docs/workers-spec.md, Evals): results/finish with idle and retired workers, the followup scenario's criteria, depth metrics. */
import { describe, expect, it } from 'vitest';
import { computeRunMetrics, isVerificationCall, BRIEF_TARGET_CHARS, type RunMetrics } from './metrics.js';
import { METRIC_DEFS, metricSections, type MetricRun } from './report.js';
import { scenarioById, scenarioCategories } from './registry.js';
import { scoreRun } from './score.js';
import { violations } from './scoreboard.js';
import { Tx, agent, goodRun } from './testkit.js';
import type { CriterionId, RunData } from './types.js';
import { followUpArrived, resultBlocks, scanFollowUps, spawnCallOf, workerEnd, workerResults } from './workers.js';

const failing = (run: RunData): CriterionId[] => scoreRun(run).criteria.filter((c) => !c.ok).map((c) => c.id);
const detail = (run: RunData, id: CriterionId): string => scoreRun(run).criteria.find((c) => c.id === id)?.detail ?? '';

/** A brief of the kind the spec asks for: goal, files, rules, how to verify, what to report. */
const BRIEF =
  'Build a todo list in this folder: index.html, styles.css and app.js, plain JavaScript, no build step. Add a todo, tick it done, delete it, and keep them in localStorage under "todos". ' +
  'Read index.html first and use its ids. When you are done, load it in jsdom or run node --check app.js, fix what fails, and report what you built, how you checked it and what is left.';
const FOLLOW_UP = 'Also add a clear-all button that removes every todo.';
const OK_FINISH = 'ok: you are finished. Reply with one short closing line.';

const FOLLOWUP_SPEC = { id: 'followup', minSubagents: 1, maxSubagents: 4, expect: { followUps: { min: 1 } } } as const;

interface Opts {
  /** The worker's end state: 'idle' = reported and idle (not finished), 'retired' = on the shelf, 'working' = still mid-turn. */
  end?: 'idle' | 'retired' | 'working';
  /** Parent sends the follow-up (default true). */
  followUp?: boolean;
  /** The worker's second report arrives (default true). */
  secondReport?: boolean;
  /** Text of the second report. */
  secondBody?: string;
  /** Send the message before the worker's first report instead of after it. */
  early?: boolean;
  /** Result of the message call. */
  messageResult?: { ok?: boolean; text: string };
  /** Whether the worker's chat shows the follow-up (default true). */
  arrives?: boolean;
  /** The parent's answer comes before the second report. */
  answerEarly?: boolean;
}

/** One persistent worker, one follow-up and a second report: the shape of a good `followup` run. */
function followupRun(o: Opts = {}): RunData {
  const end = o.end ?? 'idle';
  const orch = agent('o', 'todo-lead', { model: 'claude-sonnet-5-5', tokens: 5000 });
  const worker =
    end === 'retired'
      ? agent('b', 'builder', { spawnedBy: 'o', finished: true, state: 'stopped', model: 'claude-sonnet-5-5', tokens: 4000 })
      : agent('b', 'builder', { spawnedBy: 'o', state: end === 'working' ? 'working' : 'waiting', model: 'claude-sonnet-5-5', tokens: 4000 });
  const send = o.followUp !== false;
  const o1 = new Tx()
    .user(0, 'Build a todo app')
    .tool(1, 'mcp__console__spawn', { name: 'builder', task: BRIEF, model: 'sonnet' }, { text: 'Started builder. Its report will arrive as a message "[result from builder]".' });
  if (send && o.early) o1.tool(2, 'mcp__console__message', { to: 'builder', text: FOLLOW_UP }, o.messageResult ?? { text: 'ok: delivered to builder' });
  o1.assistant(3, 'The builder is working, waiting for its report.').turnEnd(3, 'The builder is working, waiting for its report.');
  o1.user(20, '[result from builder]\nBuilt index.html, styles.css and app.js; checked with node --check.');
  if (send && !o.early) o1.tool(22, 'mcp__console__message', { to: 'builder', text: FOLLOW_UP }, o.messageResult ?? { text: 'ok: delivered to builder' });
  if (o.answerEarly) o1.assistant(23, 'The todo app is ready.').turnEnd(23, 'The todo app is ready.');
  else o1.turnEnd(23, 'Asked the builder for a clear-all button, waiting.');
  if (o.secondReport !== false) o1.user(40, `[result from builder]\n${o.secondBody ?? 'Added a Clear all button (app.js, index.html), verified in jsdom.'}`);
  o1.tool(41, 'Read', { file_path: 'app.js' }, { text: 'ok' });
  o1.tool(42, 'mcp__console__finish', { outcome: 'Todo app with clear-all built' }, { text: OK_FINISH });
  if (!o.answerEarly) o1.assistant(43, 'The todo app is ready in index.html.').turnEnd(43, 'The todo app is ready in index.html.');
  const w = new Tx()
    .user(2, BRIEF)
    .tool(5, 'Write', { file_path: 'app.js' }, { text: 'ok' })
    .tool(10, 'Bash', { command: 'node --check app.js' }, { text: 'ok' })
    .assistant(18, 'Built and checked.')
    .turnEnd(18, 'Built index.html, styles.css and app.js; checked with node --check.');
  if (send && o.arrives !== false) {
    w.user(o.early ? 2.5 : 23, FOLLOW_UP)
      .tool(30, 'Edit', { file_path: 'app.js' }, { text: 'ok' })
      .tool(33, 'Bash', { command: 'node verify.js' }, { text: 'ok' })
      .turnEnd(38, 'Added a Clear all button (app.js, index.html), verified in jsdom.');
  }
  return {
    scenario: FOLLOWUP_SPEC,
    orchestrator: orch,
    subagents: [worker],
    transcripts: { o: o1.items, b: w.items },
    outcome: { ok: true, detail: 'ok', steps: [], consoleErrors: [], files: { index: true, styles: true, app: true } },
    wallMs: 45_000,
    timedOut: false,
  };
}

describe('workers.ts helpers', () => {
  it('resultBlocks keeps every block, also two from one worker and coalesced ones', () => {
    const t = new Tx().user(1, '[result from a]\none\n[result from b] failed: boom').user(2, '[result from a]\ntwo').user(3, 'hello').items;
    expect(resultBlocks(t).map((b) => [b.name, b.failed, b.body])).toEqual([['a', false, 'one'], ['b', true, 'boom'], ['a', false, 'two']]);
  });

  it('a follow-up is an accepted message to a worker that already reported', () => {
    const scan = scanFollowUps(followupRun());
    expect(scan.followUps).toHaveLength(1);
    expect(scan.followUps[0]).toMatchObject({ worker: 'builder', text: FOLLOW_UP });
    expect(followUpArrived(followupRun(), scan.followUps[0] as never)).toBe(true);
  });

  it('a message before the worker reported is a nudge; one to a stranger or a refused one is not a follow-up either', () => {
    expect(scanFollowUps(followupRun({ early: true }))).toMatchObject({ followUps: [], beforeReport: 1 });
    expect(scanFollowUps(followupRun({ messageResult: { ok: false, text: 'error: no such agent' } }))).toMatchObject({ followUps: [], refused: 1 });
    const run = followupRun();
    run.subagents = [agent('x', 'other', { spawnedBy: 'o' })];
    expect(scanFollowUps(run)).toMatchObject({ followUps: [], toOthers: 1 });
  });

  it('workerResults: the report a follow-up asked for counts, a repeated one without follow-up is a duplicate', () => {
    expect(workerResults(followupRun())).toMatchObject({ duplicates: 0 });
    expect(workerResults(followupRun()).legit).toHaveLength(2);
    const noAsk = followupRun({ followUp: false });
    expect(workerResults(noAsk)).toMatchObject({ duplicates: 1 });
    expect(workerResults(noAsk).legit).toHaveLength(1);
  });

  it('spawnCallOf finds the accepted spawn of a worker', () => {
    expect(spawnCallOf(followupRun(), 'builder')?.input.task).toBe(BRIEF);
    expect(spawnCallOf(followupRun(), 'nobody')).toBeUndefined();
  });

  it('workerEnd: retired, auto-finished, idle after a report; never mid-turn, crashed or silent', () => {
    const idle = agent('b', 'w', { state: 'waiting' });
    const shelved = agent('b', 'w', { state: 'stopped', finished: true });
    expect(workerEnd(shelved, true)).toEqual({ ok: true, kind: 'finished' });
    expect(workerEnd(idle, true)).toEqual({ ok: true, kind: 'idle-reported' });
    expect(workerEnd(agent('b', 'w', { state: 'idle' }), true).ok).toBe(true);
    // the server says it reported
    expect(workerEnd(Object.assign(agent('b', 'w', { state: 'stopped' }), { reported: true }), false)).toEqual({ ok: true, kind: 'idle-reported' });
    expect(workerEnd(Object.assign(agent('b', 'w', { state: 'waiting' }), { reports: 2 }), false).ok).toBe(true);
    // not ok
    expect(workerEnd(idle, false)).toEqual({ ok: false, problem: 'ended as waiting, not finished' });
    expect(workerEnd(agent('b', 'w', { state: 'working' }), true).problem).toBe('ended as working, not finished');
    expect(workerEnd(agent('b', 'w', { state: 'working', finished: true }), true).problem).toBe('ended as working');
    expect(workerEnd(agent('b', 'w', { state: 'error' }), true).ok).toBe(false);
    expect(workerEnd(agent('b', 'w', { state: 'stopped' }), true).ok).toBe(false); // stopped, never finished, no server report: as before
  });
});

describe('b results with persistent workers', () => {
  it('a worker idle after reporting ends the task as well as a retired one', () => {
    for (const end of ['idle', 'retired'] as const) {
      const run = followupRun({ end });
      expect(failing(run)).toEqual([]);
      expect(scoreRun(run).pass).toBe(true);
    }
    expect(detail(followupRun({ end: 'idle' }), 'results')).toBe('all 1 subagent(s) delivered a result (0 finished or retired, 1 idle after reporting)');
    expect(detail(followupRun({ end: 'retired' }), 'results')).toBe('all 1 subagent(s) finished and delivered a result');
  });

  it('a worker still mid-turn at the parent finish fails results and finish', () => {
    const run = followupRun({ end: 'working' });
    expect(failing(run)).toEqual(expect.arrayContaining(['results', 'finish']));
    expect(detail(run, 'results')).toMatch(/builder ended as working, not finished/);
    expect(detail(run, 'finish')).toMatch(/finished while a subagent had not ended/);
  });

  it('an idle worker that never reported still fails (no result, not finished)', () => {
    const run = goodRun();
    run.subagents = [agent('a', 'markup', { spawnedBy: 'o', state: 'waiting' }), run.subagents[1] as never];
    run.transcripts.o = (run.transcripts.o ?? []).filter((i) => !(i.kind === 'user_message' && i.text.startsWith('[result from markup]')));
    expect(detail(run, 'results')).toMatch(/markup ended as waiting, not finished/);
    expect(detail(run, 'results')).toMatch(/no result delivered for markup/);
  });

  it('old runs with auto-finished workers score as before', () => {
    const run = goodRun();
    expect(detail(run, 'results')).toBe('all 2 subagent(s) finished and delivered a result');
    expect(scoreRun(run).pass).toBe(true);
    expect(scoreRun(run).criteria.map((c) => c.id)).not.toContain('followup-sent');
  });

  it('a failed second report fails results', () => {
    const run = followupRun({ secondBody: '' });
    run.transcripts.o = (run.transcripts.o ?? []).map((i) => (i.kind === 'user_message' && i.seq > 8 && i.text.startsWith('[result from') ? { ...i, text: '[result from builder] failed: process crashed' } : i));
    expect(detail(run, 'results')).toMatch(/builder failed: process crashed/);
  });

  it('waited: the answer must come after the follow-up report, not just after the first', () => {
    const run = followupRun({ answerEarly: true });
    expect(failing(run)).toContain('waited');
    expect(detail(run, 'waited')).toMatch(/no orchestrator answer after the last result|before the last result/);
    expect(failing(followupRun())).not.toContain('waited');
  });

  it('a second report that never comes leaves the follow-up unanswered', () => {
    const run = followupRun({ secondReport: false });
    expect(failing(run)).toContain('followup-reported');
  });
});

describe('followup criteria', () => {
  it('a good run passes both', () => {
    const c = scoreRun(followupRun()).criteria;
    expect(c.find((x) => x.id === 'followup-sent')).toMatchObject({ ok: true });
    expect(c.find((x) => x.id === 'followup-reported')).toMatchObject({ ok: true });
    expect(detail(followupRun(), 'followup-sent')).toMatch(/1 follow-up\(s\) to builder after it reported; 1 arrived/);
  });

  it('criteria are only scored for scenarios that expect follow-ups, in spawn order', () => {
    const ids = scoreRun(followupRun()).criteria.map((c) => c.id);
    expect(ids.slice(0, 7)).toEqual(['spawned', 'results', 'waited', 'behaved', 'models', 'followup-sent', 'followup-reported']);
  });

  it('no message at all: both fail', () => {
    const run = followupRun({ followUp: false });
    expect(failing(run)).toEqual(expect.arrayContaining(['followup-sent', 'followup-reported']));
    expect(detail(run, 'followup-sent')).toMatch(/0 follow-up\(s\).*never called message/);
    expect(detail(run, 'followup-reported')).toMatch(/no follow-up was sent/);
  });

  it('a message before the worker reported is not a follow-up', () => {
    const run = followupRun({ early: true });
    expect(detail(run, 'followup-sent')).toMatch(/1 message\(s\) to a worker before it had reported/);
  });

  it('a refused message is not a follow-up', () => {
    const run = followupRun({ messageResult: { ok: false, text: 'error: not allowed' } });
    expect(detail(run, 'followup-sent')).toMatch(/1 message call\(s\) refused/);
  });

  it('the worker never received it', () => {
    const run = followupRun({ arrives: false });
    expect(detail(run, 'followup-sent')).toMatch(/worker's chat has no such message/);
  });

  it('no second report after the follow-up fails followup-reported only', () => {
    const run = followupRun({ secondReport: false });
    expect(failing(run)).toContain('followup-reported');
    expect(failing(run)).not.toContain('followup-sent');
    expect(detail(run, 'followup-reported')).toMatch(/no second result from builder/);
  });

  it('a second result that is only the first one again does not count', () => {
    const run = followupRun({ secondReport: false });
    run.transcripts.o = new Tx().user(0, 'go').user(20, '[result from builder]\nfirst').tool(22, 'mcp__console__message', { to: 'builder', text: FOLLOW_UP }, { text: 'ok: delivered' }).items;
    expect(detail(run, 'followup-reported')).toMatch(/no second result/);
  });

  it('the scenario is registered with the spec criteria and a clear-all requirement', () => {
    const s = scenarioById('followup');
    expect(s).toBeDefined();
    expect(s?.expect?.followUps).toEqual({ min: 1 });
    expect(s?.expectSpawn).toBe(true);
    expect(s?.requirements).toContain('step:clear all removes every todo');
    expect(s?.prompt).toMatch(/follow-up/i);
    expect(s?.prompt).toMatch(/clear all/i);
    expect(scenarioCategories(s as never)).toEqual(['spawn', 'finish', 'app-works']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('F: worker depth metrics', () => {
  const depth = (run: RunData) => (computeRunMetrics(run).f.depth as NonNullable<RunMetrics['f']['depth']>);

  it('tool calls, verification steps, brief length and follow-ups per worker', () => {
    const d = depth(followupRun());
    expect(d.perWorker).toEqual([{ name: 'builder', toolCalls: 4, verificationSteps: 2, briefChars: BRIEF.length, followUps: 1, reports: 2 }]);
    expect(d).toMatchObject({ toolCallsPerWorker: 4, verificationPerWorker: 2, followUpsPerWorker: 1, fewestVerification: 2, shortestBrief: BRIEF.length, meanBrief: BRIEF.length, unverified: 0, thinBriefs: 0, appTask: true });
    expect(BRIEF.length).toBeGreaterThanOrEqual(BRIEF_TARGET_CHARS);
  });

  it('a thin, unchecked worker is flagged', () => {
    const run = goodRun({ outcome: { ok: true, detail: 'ok', steps: [], consoleErrors: [], files: { index: true, styles: true, app: true } } });
    // goodRun: LONG_TASK (< 300 chars), Write only, no checks, no follow-ups
    const d = depth(run);
    expect(d.perWorker.map((w) => [w.toolCalls, w.verificationSteps, w.followUps, w.reports])).toEqual([[1, 0, 0, 1], [1, 0, 0, 1]]);
    expect(d).toMatchObject({ unverified: 2, thinBriefs: 2, fewestVerification: 0, followUpsPerWorker: 0, appTask: true });
    expect(d.shortestBrief).toBeLessThan(BRIEF_TARGET_CHARS);
  });

  it('the brief is the spawn task; the worker first message is the fallback', () => {
    const run = followupRun();
    run.transcripts.o = (run.transcripts.o ?? []).filter((i) => !(i.kind === 'tool_call' && i.name.endsWith('spawn')));
    expect(depth(run).perWorker[0]?.briefChars).toBe(BRIEF.length); // from the worker chat
  });

  it('no workers: nothing is measured', () => {
    const d = depth(goodRun({ subagents: [], transcripts: { o: new Tx().user(0, 'hi').turnEnd(1, 'x').items } }));
    expect(d).toMatchObject({ perWorker: [], toolCallsPerWorker: null, verificationPerWorker: null, fewestVerification: null, shortestBrief: null, unverified: 0, thinBriefs: 0 });
  });

  it('which calls are verification steps', () => {
    const call = (name: string, input: Record<string, unknown>) => ({ kind: 'tool_call' as const, seq: 1, ts: '', toolUseId: 't', name, input, startedAt: '' });
    expect(isVerificationCall(call('Bash', { command: 'node --check app.js' }))).toBe(true);
    expect(isVerificationCall(call('Bash', { command: 'npx vitest run' }))).toBe(true);
    expect(isVerificationCall(call('Bash', { command: 'node -e "const {JSDOM}=require(\'jsdom\')"' }))).toBe(true);
    expect(isVerificationCall(call('Bash', { command: 'npx playwright test' }))).toBe(true);
    expect(isVerificationCall(call('mcp__Claude_Browser__navigate', { url: 'file:///x' }))).toBe(true);
    expect(isVerificationCall(call('Bash', { command: 'npm install jsdom' }))).toBe(false);
    expect(isVerificationCall(call('Bash', { command: 'ls -la' }))).toBe(false);
    expect(isVerificationCall(call('Write', { file_path: 'a.js', content: 'run it in a browser with node' }))).toBe(false);
    expect(isVerificationCall(call('mcp__console__finish', { outcome: 'chrome node' }))).toBe(false);
  });

  it('a follow-up report is not a duplicate result and does not distort the delivery delay', () => {
    const e = computeRunMetrics(followupRun()).e;
    expect(e.results).toMatchObject({ workers: 1, delivered: 1, lost: 0, duplicates: 0 });
    // first result 2 s after the first turn end (18 s), second 2 s after the second turn end (38 s)
    expect(e.results.delaysMs).toEqual([2000, 2000]);
    // the same second result without a follow-up is a duplicate
    expect(computeRunMetrics(followupRun({ followUp: false })).e.results).toMatchObject({ duplicates: 1 });
  });

  it('a worker idle after reporting is not an unfinished worker; one mid-turn is', () => {
    expect(computeRunMetrics(followupRun({ end: 'idle' })).e.stability).toMatchObject({ unfinishedWorkers: 0, stuck: false });
    expect(computeRunMetrics(followupRun({ end: 'retired' })).e.stability.unfinishedWorkers).toBe(0);
    expect(computeRunMetrics(followupRun({ end: 'working' })).e.stability).toMatchObject({ unfinishedWorkers: 1, stuck: true });
  });
});

// ---------------------------------------------------------------------------------------------------------------------

function metricRun(over: Partial<MetricRun> & { mutate?: (m: RunMetrics) => void; run?: RunData } = {}): MetricRun {
  const m = computeRunMetrics(over.run ?? followupRun());
  over.mutate?.(m);
  return { scenario: 'followup', orchestrator: 'claude-sonnet-5-5', plain: false, pass: true, metrics: m, ...(over.scenario ? { scenario: over.scenario } : {}) };
}

describe('F: scoreboard tables', () => {
  const group = (runs: MetricRun[]) => metricSections(runs).find((s) => s.title.startsWith('F.'));

  it('the new figures are in the F table and its legend', () => {
    const f = group([metricRun()]);
    expect(f?.legend).toMatch(/tool calls per worker/);
    expect(f?.legend).toMatch(/verification steps per worker \(fewest\)/);
    expect(f?.legend).toMatch(/brief length in chars \(shortest\)/);
    expect(f?.legend).toMatch(/follow-ups per worker/);
    const cell = f?.body[0]?.[1] ?? '';
    expect(cell).toMatch(new RegExp(`4 / 2 / ${BRIEF.length} / 1$`));
  });

  it('metrics stored without depth read as not measured', () => {
    const old = metricRun({ mutate: (m) => delete m.f.depth });
    expect(() => metricSections([old])).not.toThrow();
    expect((group([old])?.body[0]?.[1] ?? '').endsWith('- / - / - / -')).toBe(true);
    for (const id of ['toolsPerWorker', 'verifyPerWorker', 'briefChars', 'followUpsPerWorker']) expect(METRIC_DEFS.find((d) => d.id === id)?.value(old)).toBeNull();
  });

  it('targets: brief >= 300 chars, >= 1 verification step per worker on app tasks only', () => {
    const verify = METRIC_DEFS.find((d) => d.id === 'verifyPerWorker');
    const brief = METRIC_DEFS.find((d) => d.id === 'briefChars');
    expect(brief?.target?.text).toBe('>= 300 chars');
    expect(verify?.target?.text).toBe('>= 1 on app tasks');
    const thin = metricRun({ mutate: (m) => Object.assign(m.f.depth as object, { shortestBrief: 120, fewestVerification: 0 }) });
    const notApp = metricRun({ mutate: (m) => Object.assign(m.f.depth as object, { shortestBrief: 120, fewestVerification: 0, appTask: false }) });
    const v = violations([thin, notApp, metricRun()]);
    const byId = (id: string) => v.find((x) => x.def.id === id);
    expect(byId('briefChars')).toMatchObject({ violating: 2, measuredRuns: 3 });
    expect(byId('verifyPerWorker')).toMatchObject({ violating: 1, measuredRuns: 2 }); // the non-app run is not held to it
  });
});
