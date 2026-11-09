/** Cycle 3 harness hygiene (docs/cycle3-plan.md H1 d): --orchestrator-effort, the private scratch folder, finish waits and group I of the metrics. */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseEvalArgs, parseOrchestratorEffort, USAGE } from './args.js';
import { computeRunMetrics, METRICS_VERSION } from './metrics.js';
import { METRIC_DEFS, metricSections, type MetricRun } from './report.js';
import { scoreRun } from './score.js';
import { serverEnv } from './server.js';
import { LONG_TASK, SPEC, Tx, goodRun } from './testkit.js';
import { finishOutcomes } from './tx.js';

describe('--orchestrator-effort', () => {
  it('defaults to none (no effort sent, the product default applies); --effort is the same flag', () => {
    expect(parseEvalArgs([], {}).effort).toBeNull();
    expect(parseEvalArgs(['--orchestrator-effort', 'medium'], {}).effort).toBe('medium');
    expect(parseEvalArgs(['--orchestrator-effort', 'none'], {}).effort).toBeNull();
    expect(parseEvalArgs(['--orchestrator-effort', 'HIGH'], {}).effort).toBe('high');
    expect(parseEvalArgs(['--effort', 'low'], {}).effort).toBe('low');
    expect(parseOrchestratorEffort('low', 'low')).toBe('low');
    expect(USAGE).toMatch(/--orchestrator-effort low\|medium\|high\|xhigh\|max\|none/);
  });

  it('rejects an unknown level and two different values', () => {
    expect(() => parseOrchestratorEffort('extreme')).toThrow(/low, medium, high, xhigh, max or none/);
    expect(() => parseOrchestratorEffort('low', 'high')).toThrow(/same flag/);
  });
});

describe('the private scratch folder and app port of a round', () => {
  const opts = { dataDir: 'd', port: 4950, webPort: 4951 };

  it('sets TMP, TEMP and TMPDIR of the server (and so of every agent) to the folder, and EVAL_APP_PORT', () => {
    const scratch = path.join('runs', 'r1', 'tmp');
    const env = serverEnv({ ...opts, scratchDir: scratch, appPort: 5051 }, { TMP: 'C:\\Temp', TEMP: 'C:\\Temp', PATH: 'p' });
    for (const k of ['TMP', 'TEMP', 'TMPDIR']) expect(env[k]).toBe(path.resolve(scratch));
    expect(env.EVAL_APP_PORT).toBe('5051');
    expect(env.PATH).toBe('p');
  });

  it('leaves the environment alone without them', () => {
    const env = serverEnv(opts, { TMP: 'C:\\Temp' });
    expect(env.TMP).toBe('C:\\Temp');
    expect(env.EVAL_APP_PORT).toBeUndefined();
  });
});

const wait = 'waiting: 2 workers running; finish again when they report';

describe('finish waits', () => {
  it('a "waiting: " reply is a wait: neither a refused attempt nor an accepted finish', () => {
    const items = new Tx()
      .user(0, 'go')
      .tool(1, 'mcp__console__finish', { outcome: 'x' }, { ok: true, text: wait })
      .tool(2, 'mcp__console__finish', { outcome: 'x' }, { ok: false, text: 'error: 1 subagent is still running' })
      .tool(3, 'mcp__console__finish', { outcome: 'x' }, { text: 'ok: you are finished.' }).items;
    const o = finishOutcomes(items);
    expect(o.waits).toHaveLength(1);
    expect(o.attempts).toHaveLength(2);
    expect(o.refused).toHaveLength(1);
    expect(o.accepted).toHaveLength(1);
  });

  it('a run whose Sonnet orchestrator waited once still passes the finish criterion; metrics.i.finishWaits is 1', () => {
    const run = goodRun();
    const items = run.transcripts.o ?? [];
    const finishAt = items.findIndex((i) => i.kind === 'tool_call' && i.name === 'mcp__console__finish');
    const waitTx = new Tx().tool(29, 'mcp__console__finish', { outcome: 'x' }, { text: wait }).items;
    // put the wait before the results arrive (seq order matters only relative to the other calls)
    const early = items.findIndex((i) => i.kind === 'user_message' && i.text.startsWith('[result from markup]'));
    run.transcripts.o = [...items.slice(0, early), ...waitTx.map((w) => ({ ...w, seq: 100 + w.seq, ...('toolUseId' in w ? { toolUseId: 'wait-1' } : {}) })), ...items.slice(early)];
    expect(finishAt).toBeGreaterThan(0);
    const score = scoreRun(run);
    expect(score.criteria.find((c) => c.id === 'finish')).toMatchObject({ ok: true });
    expect(score.metrics.finishCalls).toBe(1);
    expect(score.metrics.refusedFinishes).toBe(0);
    expect(computeRunMetrics(run).i?.finishWaits).toBe(1);
    expect(computeRunMetrics(goodRun()).i?.finishWaits).toBe(0);
  });
});

describe('metrics group I', () => {
  it('is metrics version 6 and has files read per agent and the workers spawned with their tool profile', () => {
    expect(METRICS_VERSION).toBe(6);
    const run = goodRun();
    run.transcripts.a = new Tx().user(2, LONG_TASK).tool(5, 'Read', { file_path: 'C:\\w\\lib\\a.js' }, { text: 'x' }).tool(6, 'Read', { file_path: 'C:/w/lib/A.js' }, { text: 'x' }).tool(7, 'Read', { file_path: 'b.js' }, { text: 'x' }).tool(8, 'Grep', { pattern: 'x' }, { text: '' }).turnEnd(9, 'done').items;
    run.transcripts.o = [...(run.transcripts.o ?? []), ...new Tx().tool(40, 'mcp__console__spawn', { name: 'checker', task: 't', kind: 'review' }, { text: 'Started checker. Its result will arrive as a message "[result from checker]".' }).items.map((i, n) => ({ ...i, seq: 900 + n }))];
    const i = computeRunMetrics(run).i!;
    expect(i.filesRead.find((f) => f.name === 'markup')).toEqual({ name: 'markup', reads: 3, distinct: 2 });
    expect(i.filesRead[0]?.name).toBe('todo-lead');
    expect(i.workers.map((w) => w.name)).toEqual(['markup', 'logic']);
    expect(i.workers[0]?.tools).toEqual({ Read: 3, Grep: 1 });
    expect(i.workers[0]?.kind).toBeNull();
    expect(i.defectsFixed).toBeNull();
    expect(i.testsPass).toBeNull();
  });

  it('counts defects fixed and regressions: a hard step outside the defect and exempt lists is a regression', () => {
    const run = goodRun({ scenario: { ...SPEC, defects: { steps: ['d1', 'd2'], exempt: ['e1'] } } });
    run.outcome = { ok: false, detail: '', consoleErrors: [], steps: [{ name: 'd1', ok: true }, { name: 'd2', ok: false }, { name: 'e1', ok: false }, { name: 'x', ok: false }, { name: 'y', ok: false, soft: true }, { name: 'z', ok: true }] };
    expect(computeRunMetrics(run).i).toMatchObject({ defectsFixed: 1, defectsTotal: 2, regressions: 1 });
    run.outcome = { ok: false, detail: 'outcome check crashed: x', consoleErrors: [], steps: [], crashed: true };
    expect(computeRunMetrics(run).i).toMatchObject({ defectsFixed: null, regressions: null });
  });

  it('has report rows and a table section that skip runs stored before version 6', () => {
    const ids = METRIC_DEFS.filter((d) => d.group === 'I').map((d) => d.id);
    expect(ids).toEqual(['defectsFixed', 'regressions', 'testsPass', 'testsUnchanged', 'finishWaits', 'filesRead']);
    const m = computeRunMetrics(goodRun());
    const runs: MetricRun[] = [{ scenario: 'todo', orchestrator: 'claude-opus-5-5', plain: false, pass: true, metrics: m }];
    const section = metricSections(runs).find((s) => s.title.startsWith('I.'));
    expect(section?.title).toBe('I. Outcome counts and scouting');
    const old: MetricRun = { ...runs[0]!, metrics: { ...m, i: undefined } };
    expect(METRIC_DEFS.filter((d) => d.group === 'I').every((d) => d.value(old) === null)).toBe(true);
  });
});
