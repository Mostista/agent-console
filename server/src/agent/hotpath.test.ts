import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeRuntime, type TestRuntime } from '../../test/helpers.js';
import { EventParser, type ParseOutput } from './parser.js';
import type { AgentManager } from './manager.js';

/** The pieces of the manager the benchmark reaches into (stdout handling is private; the process calls it once per line). */
interface Internals {
  runtimes: Map<string, { session: unknown }>;
  onOutput(rt: unknown, sessionId: string, out: ParseOutput): void;
}

const SESSION = 'sess-bench';
const DELTAS_PER_MESSAGE = 18;

/** `turns` turns of 25 lines each: stream start, 18 text deltas, the assistant text, a tool_use, its tool_result, a rate limit event, the result. */
function syntheticLines(turns: number): string[] {
  const lines: string[] = [];
  const o = (v: unknown) => lines.push(JSON.stringify(v));
  let tokens = 0;
  let cost = 0;
  for (let t = 1; t <= turns; t++) {
    const mid = `msg_${t}`;
    const usage = { input_tokens: 3, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000 + t * 10, output_tokens: 5 };
    if (t === 1) o({ type: 'system', subtype: 'init', session_id: SESSION, model: 'claude-fake', cwd: '/w', tools: [] });
    else o({ type: 'user', message: { role: 'user', content: `go ${t}` }, session_id: SESSION, parent_tool_use_id: null, uuid: `u${t}`, isReplay: true });
    o({ type: 'stream_event', event: { type: 'message_start', message: { id: mid, usage } }, parent_tool_use_id: null });
    o({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, parent_tool_use_id: null });
    for (let d = 0; d < DELTAS_PER_MESSAGE; d++) {
      o({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: `word${d} ` } }, parent_tool_use_id: null });
    }
    o({ type: 'assistant', message: { id: mid, model: 'claude-fake', role: 'assistant', content: [{ type: 'text', text: 'word '.repeat(DELTAS_PER_MESSAGE) }], usage }, parent_tool_use_id: null, uuid: `a${t}`, session_id: SESSION });
    const toolId = `toolu_${t}`;
    o({ type: 'assistant', message: { id: `${mid}b`, model: 'claude-fake', role: 'assistant', content: [{ type: 'tool_use', id: toolId, name: 'Bash', input: { command: 'node -v' } }], usage }, parent_tool_use_id: null, uuid: `b${t}`, session_id: SESSION });
    o({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content: 'v24.0.0', is_error: false }] }, parent_tool_use_id: null, uuid: `r${t}`, session_id: SESSION });
    o({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.05, resetsAt: 1793302200 } } }, session_id: SESSION });
    tokens += 1104 + 1000 + t * 10;
    cost += 0.01;
    o({
      type: 'result', subtype: 'success', is_error: false, result: 'done', num_turns: 1, duration_ms: 50, session_id: SESSION, total_cost_usd: cost, usage,
      modelUsage: { 'claude-fake': { inputTokens: 3 * t, outputTokens: 5 * t, cacheReadInputTokens: tokens, cacheCreationInputTokens: 100 * t, costUSD: cost, contextWindow: 200000 } },
    });
    // pad to 25 lines per turn with extra deltas so the mix is about 80% deltas
    for (let k = 0; k < 4; k++) o({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'x' } }, parent_tool_use_id: null });
  }
  return lines;
}

describe('hot path: 5,000 stream-json lines through the parser, the manager and the store', () => {
  let rt: TestRuntime | undefined;
  afterEach(async () => {
    vi.restoreAllMocks();
    await rt?.cleanup();
    rt = undefined;
  });

  it('prepares each SQL text once, batches the writes and coalesces the broadcasts', () => {
    rt = makeRuntime();
    const manager = rt.manager as AgentManager;
    const { config } = manager.createAgent({ name: 'bench' });
    rt.store.createSession({ agentId: config.id, gen: 1, sessionId: SESSION, startedAt: new Date().toISOString(), model: 'claude-fake' });
    const internals = manager as unknown as Internals;
    const runtime = internals.runtimes.get(config.id)!;
    runtime.session = rt.store.latestSession(config.id);

    const lines = syntheticLines(200);
    expect(lines.length).toBeGreaterThanOrEqual(5000);
    const parser = new EventParser();
    const outputs = lines.map((l, i) => parser.feed(l, 1_000_000 + i));
    const deltaCount = outputs.reduce((n, o) => n + o.deltas.length, 0);
    expect(deltaCount).toBeGreaterThan(3500);

    const prepared: string[] = [];
    const real = rt.store.db.prepare.bind(rt.store.db);
    vi.spyOn(rt.store.db, 'prepare').mockImplementation((sql: string) => {
      prepared.push(sql);
      return real(sql);
    });
    rt.messages.length = 0;
    const started = performance.now();
    for (const out of outputs) internals.onOutput(runtime, SESSION, out);
    manager.getAgent(config.id); // status reads the cached totals
    const ms = performance.now() - started;

    // Each distinct statement is prepared once, not once per line (5,000 lines used to mean 10,000+ prepares).
    expect(new Set(prepared).size).toBe(prepared.length);
    expect(prepared.length).toBeLessThan(40);

    // Deltas leave in batches: far fewer frames than deltas, and none as the one-per-delta message.
    const batches = rt.messages.filter((m) => m.type === 'transcript.deltas');
    const sent = batches.reduce((n, m) => n + (m.type === 'transcript.deltas' ? m.deltas.length : 0), 0);
    expect(rt.messages.some((m) => m.type === 'transcript.delta')).toBe(false);
    expect(batches.length).toBeLessThan(deltaCount / 10);
    expect(sent).toBeGreaterThan(0);
    expect(sent).toBeLessThanOrEqual(deltaCount);

    // Everything was stored, in order, once.
    const items = rt.store.listTranscript(config.id, 0, 100_000);
    expect(items.length).toBe(rt.store.lastSeq(config.id));
    expect(items.map((i) => i.seq)).toEqual(items.map((_, i) => i + 1));
    expect(items.filter((i) => i.kind === 'tool_call')).toHaveLength(200);
    // Cached totals equal what the database says.
    expect(manager.getAgent(config.id).status.tokensUsedTotal).toBe(rt.store.agentTotals(config.id).tokensUsed);
    console.log("BENCH", { lines: lines.length, deltaCount, prepared: prepared.length, batches: batches.length, ms: Math.round(ms) });
    expect(ms).toBeLessThan(4000);
  });
});
