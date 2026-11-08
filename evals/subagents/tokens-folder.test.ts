import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseEvalArgs } from './args.js';
import { agent, Tx } from './testkit.js';
import { accountBatch, accountStoredRun, readAgentLogs, renderTokensSummary, summarize, tokensAndWrite, totalsByModel } from './tokens-folder.js';
import { slimCliLog } from './tokens.js';
import type { RunResult } from './types.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const line = (e: unknown): string => JSON.stringify({ session_id: 's1', ...(e as object) });
let ids = 0;
/** A CLI log: one API call per entry (message_start + one assistant event + message_delta), then the replies. */
function cliLog(calls: { write: number; read: number; output: number; blocks: unknown[]; replies?: [string, string][] }[]): string {
  const out: string[] = [];
  for (const c of calls) {
    const id = `msg_${++ids}`;
    const usage = { input_tokens: 2, cache_creation_input_tokens: c.write, cache_read_input_tokens: c.read };
    out.push(line({ type: 'stream_event', event: { type: 'message_start', message: { id, usage: { ...usage, output_tokens: 3 } } } }));
    out.push(line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { text: 'x'.repeat(50) } } }));
    out.push(line({ type: 'assistant', message: { id, content: c.blocks, usage: { ...usage, output_tokens: 3 } } }));
    out.push(line({ type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { ...usage, output_tokens: c.output } } }));
    for (const [tid, body] of c.replies ?? []) out.push(line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: tid, content: body }] } }));
  }
  return out.join('\n') + '\n';
}

const use = (id: string, name: string, input: unknown = {}) => ({ type: 'tool_use', id, name, input });
const WORKER_LOG = cliLog([
  { write: 1800, read: 4800, output: 900, blocks: [use('w1', 'Write')], replies: [['w1', 'File created']] },
  { write: 950, read: 6600, output: 40, blocks: [{ type: 'text', text: 'done' }] },
]);
const ORCH_LOG = cliLog([
  { write: 900, read: 6000, output: 300, blocks: [use('o1', 'mcp__console__spawn', { name: 'html-worker', task: 'x' })], replies: [['o1', 'Started html-worker.']] },
  { write: 400, read: 6900, output: 60, blocks: [{ type: 'text', text: 'Waiting.' }] },
  { write: 700, read: 7300, output: 200, blocks: [use('o2', 'mcp__console__finish', { outcome: 'ok' })], replies: [['o2', 'ok: you are finished. Reply with one short closing line.']] },
  { write: 300, read: 8000, output: 50, blocks: [{ type: 'text', text: 'Done.' }] },
]);

/** A round folder as the harness writes it: results.json, run folder with transcripts, data/logs/<agentId>/<session>.jsonl. */
function roundFolder(opts: { slimCopy?: boolean; noLogs?: boolean } = {}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-tokens-'));
  dirs.push(root);
  const orch = agent('orch-id', 'tip-sonnet-1', { model: 'claude-sonnet-5-5' });
  orch.status.costUsd = 0.05;
  const worker = agent('w-id', 'html-worker', { model: 'claude-haiku-5-5', spawnedBy: 'orch-id' });
  worker.status.costUsd = 0.02;
  const orchTx = new Tx().user(0, 'Build a tip calculator').tool(1, 'mcp__console__spawn', { name: 'html-worker' }, { text: 'Started html-worker.' }).turnEnd(5, 'Done.');
  const workerTx = new Tx().user(1, 'Create index.html').tool(2, 'Write', { file_path: 'index.html' }, { text: 'File created' }).turnEnd(3, 'done');
  const run = path.join(root, 'tip', 'sonnet-1');
  fs.mkdirSync(path.join(run, 'transcripts'), { recursive: true });
  fs.writeFileSync(path.join(run, 'transcripts', 'tip-sonnet-1.json'), JSON.stringify({ agent: orch, items: orchTx.items }));
  fs.writeFileSync(path.join(run, 'transcripts', 'html-worker.json'), JSON.stringify({ agent: worker, items: workerTx.items }));
  if (opts.slimCopy) fs.writeFileSync(path.join(run, 'transcripts', 'tip-sonnet-1.cli.jsonl'), slimCliLog(ORCH_LOG));
  if (!opts.noLogs) {
    for (const [id, log] of [['orch-id', ORCH_LOG], ['w-id', WORKER_LOG]] as const) {
      fs.mkdirSync(path.join(root, 'data', 'logs', id), { recursive: true });
      fs.writeFileSync(path.join(root, 'data', 'logs', id, 's1.jsonl'), log);
    }
  }
  const result = { scenario: 'tip', orchestrator: 'claude-sonnet-5-5', run: 1, dir: 'tip\\sonnet-1', startedAt: 'a', timedOut: false, score: { pass: true, criteria: [], metrics: { tokensTotal: 0 } }, outcome: null, finalAnswer: '', workers: [] } as unknown as RunResult;
  const broken = { scenario: 'tip', orchestrator: 'claude-sonnet-5-5', run: 2, dir: 'tip\\sonnet-2', startedAt: 'a', timedOut: false, error: 'server died', score: null, outcome: null, finalAnswer: '', workers: [] } as unknown as RunResult;
  fs.writeFileSync(path.join(root, 'results.json'), JSON.stringify({ meta: { variant: null }, groups: [], runs: [result, broken] }));
  return root;
}

describe('readAgentLogs', () => {
  it('joins the session files of an agent and is empty without any', () => {
    const root = roundFolder();
    expect(readAgentLogs(root, 'orch-id')).toBe(ORCH_LOG);
    expect(readAgentLogs(root, 'nobody')).toBe('');
  });
});

describe('accountStoredRun / accountBatch', () => {
  it('accounts the orchestrator and the worker per API call, with the CLI cost', () => {
    const root = roundFolder();
    const batch = accountBatch(root);
    expect(batch.folder).toBe(path.basename(root));
    expect(batch.runs).toHaveLength(1);
    expect(batch.skipped).toEqual(['tip/sonnet-2']); // the broken run has no transcripts
    const acc = (batch.runs[0] as (typeof batch.runs)[number]).account;
    expect(acc.dir).toBe('tip/sonnet-1');
    expect(acc.orchestrator.apiTurns).toBe(4);
    expect(acc.subagents.apiTurns).toBe(2);
    expect(acc.orchestrator.usd).toBe(0.05);
    expect(acc.subagents.usd).toBe(0.02);
    expect(acc.total.usage.output).toBe(300 + 60 + 200 + 50 + 900 + 40);
    expect(acc.orchestrator.consoleTools.spawn?.calls).toBe(1);
    expect(acc.orchestrator.tiny.closing.turns).toBe(1);
    expect(acc.orchestrator.tiny.waiting.turns).toBe(1);
    expect(acc.agents.map((a) => a.role).sort()).toEqual(['orchestrator', 'subagent']);
  });

  it('prefers the slim copy stored next to the transcript', () => {
    const root = roundFolder({ slimCopy: true });
    // break the round-level log: only the copy in the run folder can give the orchestrator its turns
    fs.rmSync(path.join(root, 'data', 'logs', 'orch-id'), { recursive: true });
    const done = accountStoredRun(root, (JSON.parse(fs.readFileSync(path.join(root, 'results.json'), 'utf8')) as { runs: RunResult[] }).runs[0] as RunResult);
    expect(done?.transcriptOnly).toBe(false);
    expect(done?.account.orchestrator.apiTurns).toBe(4);
  });

  it('falls back to the transcript when an agent has no CLI log', () => {
    const root = roundFolder({ noLogs: true });
    const batch = accountBatch(root);
    expect(batch.transcriptOnly).toEqual(['tip/sonnet-1']);
    const acc = (batch.runs[0] as (typeof batch.runs)[number]).account;
    expect(acc.agents.every((a) => a.source === 'transcript')).toBe(true);
    expect(acc.orchestrator.consoleTools.spawn?.calls).toBe(1);
  });

  it('throws a clear error for a folder without results.json', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-tokens-empty-'));
    dirs.push(root);
    expect(() => accountBatch(root)).toThrow(/no results\.json/);
  });
});

describe('summaries', () => {
  it('groups by model and scenario, with an ALL row per model', () => {
    const root = roundFolder();
    const runs = accountBatch(root).runs;
    const rows = summarize(runs);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ model: 'claude-sonnet-5-5', scenario: 'tip', runs: 1 });
    expect(totalsByModel(runs)[0]).toMatchObject({ scenario: 'ALL', runs: 1 });
  });

  it('renders the tables with per-run figures, spawn deliveries and the subagent share', () => {
    const root = roundFolder();
    const md = renderTokensSummary(accountBatch(root).runs, 'Test');
    expect(md).toContain('## Test');
    expect(md).toContain('| sonnet | tip | 1 |');
    expect(md).toContain('### Where the USD goes');
    expect(md).toContain('### Console tools');
    expect(md).toContain('| sonnet | spawn |');
    expect(md).toContain('### Waste, tiny turns, cache');
    // 0.02 of 0.07 USD is the worker
    expect(md).toMatch(/\| sonnet \| tip \| 1 \|[^\n]*\| 29% \|\n/);
  });

  it('splits output, cache writes and cache reads for the orchestrator and for the workers, with shares of the list-price USD', () => {
    const md = renderTokensSummary(accountBatch(roundFolder()).runs, 'Test');
    expect(md).toContain('### Orchestrator and workers: output, cache writes, cache reads');
    const row = (agents: string): string[] => {
      const line = md.split('\n').find((l) => new RegExp(`^\\| sonnet \\| tip \\| ${agents} \\| 1 \\|`).test(l));
      expect(line, agents).toBeDefined();
      return (line as string).split('|').slice(1, -1).map((c) => c.trim());
    };
    for (const agents of ['orchestrator', 'workers']) {
      const cells = row(agents);
      expect(cells).toHaveLength(13);
      const shares = cells.slice(9).map((c) => Number(c.replace('%', '')));
      expect(shares.every((n) => Number.isFinite(n))).toBe(true);
      expect(shares.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(98); // four rounded shares of one total
      expect(shares.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(102);
    }
    expect(row('orchestrator')[8]).toBe('$0.050');
    expect(row('workers')[8]).toBe('$0.020');
    // the ALL row of the model covers both sides too
    expect(md).toMatch(/\| sonnet \| ALL \| orchestrator \| 1 \|/);
  });

  it('tokensAndWrite writes tokens.json and tokens.md next to the results', () => {
    const root = roundFolder();
    const { jsonFile, mdFile } = tokensAndWrite(root);
    const json = JSON.parse(fs.readFileSync(jsonFile, 'utf8')) as { runs: { dir: string; total: { apiTurns: number } }[]; skipped: string[] };
    expect(json.runs[0]?.dir).toBe('tip/sonnet-1');
    expect(json.runs[0]?.total.apiTurns).toBe(6);
    expect(json.skipped).toEqual(['tip/sonnet-2']);
    expect(fs.readFileSync(mdFile, 'utf8')).toContain('Token accounting:');
  });
});

describe('--tokens', () => {
  it('parses a comma list and repeated flags', () => {
    expect(parseEvalArgs(['--tokens', 'a,b', '--tokens', 'c']).tokens).toEqual(['a', 'b', 'c']);
    expect(parseEvalArgs([]).tokens).toEqual([]);
  });
});
