import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { WEEKLY_CUTOFF_DEFAULT, pastCutoff, type NewTranscriptItem } from '@console/shared';
import {
  EventParser,
  PREVIEW_CHARS,
  computeCumulativeDelta,
  normalizeResetsAt,
  toolResultText,
  type ParseOutput,
  type ParserOptions,
  type TokenRecord,
} from './parser.js';

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'test', 'fixtures');
const T0 = Date.parse('2026-10-29T12:00:00Z');

function fixtureLines(name: string): string[] {
  return fs.readFileSync(path.join(FIXTURES, name), 'utf8').split('\n').filter(Boolean);
}

interface Collected {
  parser: EventParser;
  outputs: ParseOutput[];
  items: NewTranscriptItem[];
  records: TokenRecord[];
  logs: string[];
}

function run(lines: string[], options: ParserOptions = {}): Collected {
  const logs: string[] = [];
  const parser = new EventParser({ ...options, log: (m) => logs.push(m) });
  const outputs = lines.map((l, i) => parser.feed(l, T0 + i * 100));
  return {
    parser,
    outputs,
    items: outputs.flatMap((o) => o.items),
    records: outputs.flatMap((o) => o.tokenRecords),
    logs,
  };
}

const j = (o: unknown) => JSON.stringify(o);

const usage = (input: number, cc: number, cr: number, output: number) => ({
  input_tokens: input,
  cache_creation_input_tokens: cc,
  cache_read_input_tokens: cr,
  output_tokens: output,
});

function assistant(id: string, block: unknown, u = usage(2, 10, 100, 5), extra: Record<string, unknown> = {}) {
  return j({
    type: 'assistant',
    message: { id, model: 'claude-haiku-5-5', role: 'assistant', content: [block], usage: u },
    parent_tool_use_id: null,
    uuid: `u-${Math.random()}`,
    ...extra,
  });
}

function result(extra: Record<string, unknown> = {}) {
  return j({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'done',
    num_turns: 1,
    duration_ms: 1234,
    usage: usage(2, 10, 100, 5),
    total_cost_usd: 0.01,
    modelUsage: {
      'claude-haiku-5-5': {
        inputTokens: 2,
        outputTokens: 5,
        cacheReadInputTokens: 100,
        cacheCreationInputTokens: 10,
        costUSD: 0.01,
        contextWindow: 200000,
      },
    },
    ...extra,
  });
}

describe('fixture: real lean run without partial messages (ab-test t1-invoice, sonnet 5.5)', () => {
  const c = run(fixtureLines('ab-lean-invoice.jsonl'));

  it('computes context from the last main-loop assistant message: 8745', () => {
    // sums per request: 5984, 7947, 8434, 8745 (input + cache_creation + cache_read)
    expect(c.parser.contextTokens).toBe(8745);
    const contexts = c.outputs.map((o) => o.context).filter((x) => x !== undefined);
    expect(contexts).toEqual([5984, 7947, 8434, 8745]);
  });

  it('records one token record per message id, not per content block', () => {
    expect(c.records.filter((r) => r.messageId).map((r) => r.inputSide)).toContain(5984);
    const ids = new Set(c.records.map((r) => r.messageId));
    expect(ids.size).toBe(4);
  });

  it('trues up output tokens against result.usage (placeholders sum to 290, the turn used 628)', () => {
    const final = new Map<string, TokenRecord>();
    for (const r of c.records) final.set(r.messageId, { ...r });
    const total = [...final.values()].reduce((s, r) => s + r.output, 0);
    expect(total).toBe(628);
  });

  it('emits tool_call, tool_result with duration, assistant_text, and turn_end', () => {
    const kinds = c.items.map((i) => i.kind);
    expect(kinds.filter((k) => k === 'tool_call')).toHaveLength(3);
    expect(kinds.filter((k) => k === 'tool_result')).toHaveLength(3);
    expect(kinds.filter((k) => k === 'assistant_text')).toHaveLength(1);
    expect(kinds[kinds.length - 1]).toBe('turn_end');
    const call = c.items.find((i) => i.kind === 'tool_call');
    const res = c.items.find((i) => i.kind === 'tool_result');
    expect(call && call.kind === 'tool_call' && call.name).toBe('Bash');
    expect(res && res.kind === 'tool_result' && res.ok).toBe(true);
    expect(res && res.kind === 'tool_result' && res.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('reads the turn result: usage, cost, cumulative, context window', () => {
    const ended = c.outputs.find((o) => o.turnEnded)?.turnEnded;
    expect(ended?.usage).toEqual({ input: 8, cacheCreation: 8743, cacheRead: 22359, output: 628 });
    expect(ended?.cumulative.costUsd).toBeCloseTo(0.0457398, 6);
    expect(ended?.cumulative.tokens).toBe(8 + 628 + 22359 + 8743);
    expect(ended?.costDeltaUsd).toBeCloseTo(0.0457398, 6);
    expect(ended?.tokensDelta).toBe(31738);
    expect(c.parser.contextWindow).toBe(1_000_000);
  });

  it('captures rate-limit windows as ISO dates', () => {
    expect(c.parser.rateLimit.fiveHour?.utilization).toBe(0.03);
    expect(c.parser.rateLimit.sevenDay).toEqual({ utilization: 0.36, resetsAt: new Date(1793793600 * 1000).toISOString() });
  });

  it('skips nothing in a clean run', () => {
    expect(c.parser.skippedLines).toBe(0);
    expect(c.logs).toEqual([]);
  });
});

describe('fixture: real run with partial messages (haiku 5.5)', () => {
  const c = run(fixtureLines('haiku-partial-bash.jsonl'));

  it('emits text deltas and the final assistant_text with matching ids', () => {
    const deltas = c.outputs.flatMap((o) => o.deltas);
    expect(deltas.length).toBeGreaterThan(0);
    expect(deltas.every((d) => d.kind === 'text')).toBe(true);
    const text = c.items.find((i) => i.kind === 'assistant_text');
    expect(text && text.kind === 'assistant_text' && text.text).toContain('v24');
    expect(deltas[0]?.messageId).toBe(text && text.kind === 'assistant_text' ? text.messageId : '');
    expect(deltas[0]?.blockIndex).toBe(0);
    expect(deltas.map((d) => d.text).join('')).toBe('v24.15.0');
  });

  it('uses the final message_delta output tokens, so records sum to the turn total (84)', () => {
    const final = new Map<string, TokenRecord>();
    for (const r of c.records) final.set(r.messageId, { ...r });
    expect([...final.values()].map((r) => r.output)).toEqual([76, 8]);
  });

  it('ignores input_json_delta and stream bookkeeping events without emitting items', () => {
    expect(c.items.map((i) => i.kind)).toEqual(['user_message', 'tool_call', 'tool_result', 'assistant_text', 'turn_end']);
    expect(c.parser.contextWindow).toBe(200000);
    expect(c.parser.contextTokens).toBe(10831);
  });

  it('records the replayed user message as user_message', () => {
    const u = c.items[0];
    expect(u && u.kind === 'user_message' && u.text).toContain('node -v');
  });
});

describe('robustness', () => {
  it('logs and skips non-JSON lines, JSON without type, and unknown types, without crashing', () => {
    const c = run(['not json at all', '{"no":"type"}', '[1,2]', '{"type":"mystery","x":1}', '{"type":"mystery"}', '', '   ']);
    expect(c.items).toEqual([]);
    expect(c.parser.skippedLines).toBe(5);
    expect(c.logs.filter((l) => l.includes('mystery'))).toHaveLength(1); // unknown type logged once
    expect(c.outputs[0]?.skipped).toBe(true);
  });

  it('survives malformed known events', () => {
    const c = run([
      '{"type":"assistant"}',
      '{"type":"assistant","message":{"id":"m","content":"nope"}}',
      '{"type":"user","message":null}',
      '{"type":"result"}',
      '{"type":"rate_limit_event"}',
      '{"type":"stream_event"}',
      '{"type":"system"}',
    ]);
    expect(c.parser.skippedLines).toBeGreaterThanOrEqual(2);
  });

  it('ignores ignorable system events', () => {
    const c = run([
      '{"type":"system","subtype":"thinking_tokens","estimated_tokens":5}',
      '{"type":"system","subtype":"commands_changed"}',
      '{"type":"system","subtype":"status","status":"requesting"}',
    ]);
    expect(c.items).toEqual([]);
    expect(c.parser.skippedLines).toBe(0);
  });
});

describe('dedupe and context rules', () => {
  it('counts a message id once even when many content blocks share it', () => {
    const u = usage(3, 1000, 20000, 9);
    const c = run([
      assistant('msg_1', { type: 'thinking', thinking: 'hm' }, u),
      assistant('msg_1', { type: 'text', text: 'a' }, u),
      assistant('msg_1', { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }, u),
    ]);
    expect(c.records).toHaveLength(1);
    expect(c.parser.contextTokens).toBe(21003);
    expect(c.items.map((i) => i.kind)).toEqual(['thinking', 'assistant_text', 'tool_call']);
    expect(c.items.map((i) => ('blockIndex' in i ? i.blockIndex : -1))).toEqual([0, 1, -1]);
  });

  it('drops a repeated event uuid', () => {
    const line = assistant('msg_1', { type: 'text', text: 'a' }, usage(1, 1, 1, 1), { uuid: 'same' });
    const c = run([line, line]);
    expect(c.items).toHaveLength(1);
  });

  it('subagent events (parent_tool_use_id set) never change context, but are flagged in the transcript', () => {
    const c = run([
      assistant('msg_main', { type: 'text', text: 'main' }, usage(1, 100, 1000, 3)),
      assistant('msg_sub', { type: 'text', text: 'sub' }, usage(1, 5, 50000, 3), { parent_tool_use_id: 'toolu_parent' }),
    ]);
    expect(c.parser.contextTokens).toBe(1101);
    expect(c.records.map((r) => r.mainLoop)).toEqual([true, false]);
    const sub = c.items[1];
    expect(sub?.parentToolUseId).toBe('toolu_parent');
  });

  it('latest main-loop message wins, even when it is smaller (after compaction)', () => {
    const c = run([
      assistant('m1', { type: 'text', text: 'a' }, usage(1, 0, 50000, 1)),
      assistant('m2', { type: 'text', text: 'b' }, usage(1, 0, 1200, 1)),
    ]);
    expect(c.parser.contextTokens).toBe(1201);
  });

  it('ignores synthetic assistant messages for tokens and context, and surfaces them as errors', () => {
    const c = run([
      assistant('m1', { type: 'text', text: 'ok' }, usage(1, 0, 5000, 1)),
      j({
        type: 'assistant',
        message: { id: 'm2', model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: 'API Error: boom' }], usage: usage(0, 0, 0, 0) },
        parent_tool_use_id: null,
        uuid: 'syn',
      }),
    ]);
    expect(c.parser.contextTokens).toBe(5001);
    expect(c.items[1]).toMatchObject({ kind: 'error', message: 'API Error: boom' });
  });

  it('keeps a token record timestamp from the event timestamp when present', () => {
    const c = run([assistant('m1', { type: 'text', text: 'a' }, usage(1, 0, 1, 1), { timestamp: '2026-10-29T10:11:46.203Z' })]);
    expect(c.records[0]?.ts).toBe(Date.parse('2026-10-29T10:11:46.203Z'));
  });
});

describe('tool results', () => {
  it('truncates the preview but reports the full length; flags errors', () => {
    const big = 'x'.repeat(PREVIEW_CHARS + 500);
    const c = run([
      assistant('m1', { type: 'tool_use', id: 't1', name: 'Read', input: {} }),
      j({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: big, is_error: true }] }, parent_tool_use_id: null }),
    ]);
    const r = c.items[1];
    expect(r).toMatchObject({ kind: 'tool_result', ok: false, fullLength: PREVIEW_CHARS + 500 });
    expect(r && r.kind === 'tool_result' && r.preview.length).toBe(PREVIEW_CHARS + 1);
  });

  it('flattens block content including tool_reference', () => {
    expect(toolResultText([{ type: 'text', text: 'a' }, { type: 'tool_reference', tool_name: 'x' }, { type: 'image' }])).toBe(
      'a\n[tool_reference x]\n[image]',
    );
    expect(toolResultText(undefined)).toBe('');
  });

  it('does not treat non-replayed string user messages (compaction summary) as user messages', () => {
    const c = run([
      j({ type: 'user', message: { role: 'user', content: 'This session is being continued ...' } }),
      j({ type: 'user', message: { role: 'user', content: '<local-command-stdout>Compacted </local-command-stdout>' }, isReplay: true }),
      j({ type: 'user', message: { role: 'user', content: 'hello' }, isReplay: true }),
    ]);
    expect(c.items.map((i) => i.kind)).toEqual(['user_message']);
  });
});

describe('thinking', () => {
  it('derives a duration from partial-message block timing', () => {
    const lines = [
      j({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } }, parent_tool_use_id: null }),
      j({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }, parent_tool_use_id: null }),
      j({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'let me' } }, parent_tool_use_id: null }),
      assistant('m1', { type: 'thinking', thinking: 'let me think' }),
    ];
    const c = run(lines);
    expect(c.outputs[2]?.deltas).toEqual([{ messageId: 'm1', blockIndex: 0, kind: 'thinking', text: 'let me' }]);
    const t = c.items[0];
    expect(t).toMatchObject({ kind: 'thinking', text: 'let me think', durationMs: 200 });
  });

  it('has a null duration without partial messages', () => {
    const c = run([assistant('m1', { type: 'thinking', thinking: '' })]);
    expect(c.items[0]).toMatchObject({ kind: 'thinking', durationMs: null });
  });
});

describe('compaction (shapes from docs/research/mcp-overhead.md 2.4)', () => {
  const lines = [
    j({ type: 'system', subtype: 'status', status: 'compacting' }),
    j({ type: 'system', subtype: 'status', status: null, compact_result: 'success' }),
    j({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 6349, post_tokens: 839, cumulative_dropped_tokens: 5510, duration_ms: 8547 } }),
    j({ type: 'user', message: { role: 'user', content: '<local-command-stdout>Compacted </local-command-stdout>' }, isReplay: true }),
    j({
      type: 'result', subtype: 'success', is_error: false, result: '', local_command: 'compact', num_turns: 0,
      usage: usage(0, 0, 0, 0), total_cost_usd: 0.0125,
      modelUsage: { 'claude-haiku-5-5': { inputTokens: 1522, outputTokens: 300, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.0125, contextWindow: 200000 } },
    }),
  ];

  it('records status, compaction item, and resets context to post_tokens', () => {
    const c = run(['{"type":"assistant","message":{"id":"x","model":"m","content":[],"usage":{"input_tokens":1,"cache_read_input_tokens":6349}}}', ...lines]);
    expect(c.items.map((i) => i.kind)).toEqual(['status', 'status', 'compaction', 'turn_end']);
    expect(c.items[2]).toMatchObject({ kind: 'compaction', trigger: 'manual', preTokens: 6349, postTokens: 839, durationMs: 8547 });
    expect(c.parser.contextTokens).toBe(839);
    expect(c.parser.compactions).toBe(1);
  });

  it('the compaction spend shows up in the cumulative delta even though result.usage is zero', () => {
    const c = run(lines);
    const ended = c.outputs.find((o) => o.turnEnded)?.turnEnded;
    expect(ended?.usage).toEqual({ input: 0, cacheCreation: 0, cacheRead: 0, output: 0 });
    expect(ended?.tokensDelta).toBe(1822);
    expect(ended?.costDeltaUsd).toBeCloseTo((1522 * 0.1 + 300 * 0.5) / 1e6, 8); // Haiku 5.5 is priced from its tokens, not from the CLI's 0.0125
    const item = c.items.find((i) => i.kind === 'turn_end');
    expect(item).toMatchObject({ localCommand: 'compact' });
  });
});

describe('cumulative deltas across turns and resumed processes', () => {
  it('uses differences within one process', () => {
    const r = (cost: number, tokens: number) =>
      result({
        total_cost_usd: cost,
        modelUsage: { m: { inputTokens: tokens, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: cost, contextWindow: 1 } },
        usage: usage(tokens === 100 ? 100 : 50, 0, 0, 0),
      });
    const c = run([r(0.01, 100), r(0.025, 150), r(0.03, 150)]);
    const deltas = c.outputs.map((o) => o.turnEnded).filter(Boolean);
    expect(deltas.map((d) => d?.tokensDelta)).toEqual([100, 50, 0]);
    expect(deltas.map((d) => Math.round((d?.costDeltaUsd ?? 0) * 1000) / 1000)).toEqual([0.01, 0.015, 0.005]);
  });

  it('computeCumulativeDelta: baseline included in the first result of a resumed process', () => {
    // previous process ended at 1000 tokens / $0.10; this turn used 200 tokens; resumed counters report 1200 / $0.12
    const d = computeCumulativeDelta({ costUsd: 0.12, tokens: 1200 }, null, { costUsd: 0.1, tokens: 1000 }, 200);
    expect(d.includesPrior).toBe(true);
    expect(d.tokensDelta).toBe(200);
    expect(d.costDeltaUsd).toBeCloseTo(0.02);
  });

  it('computeCumulativeDelta: counters restart at zero in a resumed process', () => {
    const d = computeCumulativeDelta({ costUsd: 0.02, tokens: 200 }, null, { costUsd: 0.1, tokens: 1000 }, 200);
    expect(d.includesPrior).toBe(false);
    expect(d.tokensDelta).toBe(200);
    expect(d.costDeltaUsd).toBeCloseTo(0.02);
  });

  it('computeCumulativeDelta: without a baseline the first result is all new', () => {
    const d = computeCumulativeDelta({ costUsd: 0.5, tokens: 900 }, null, null, 900);
    expect(d).toEqual({ costDeltaUsd: 0.5, tokensDelta: 900, includesPrior: false });
  });

  it('computeCumulativeDelta: never returns negative deltas', () => {
    const d = computeCumulativeDelta({ costUsd: 0.01, tokens: 10 }, { costUsd: 0.02, tokens: 20 }, null, 0);
    expect(d.tokensDelta).toBe(0);
    expect(d.costDeltaUsd).toBe(0);
  });

  it('a resumed parser applies the baseline on its first result only', () => {
    const mk = (cost: number, tokens: number, turn: number) =>
      result({
        total_cost_usd: cost,
        usage: usage(turn, 0, 0, 0),
        modelUsage: { m: { inputTokens: tokens, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: cost, contextWindow: 1 } },
      });
    const c = run([mk(0.12, 1200, 200), mk(0.15, 1500, 300)], { baseline: { costUsd: 0.1, tokens: 1000 } });
    const ended = c.outputs.map((o) => o.turnEnded).filter(Boolean);
    expect(ended.map((e) => e?.tokensDelta)).toEqual([200, 300]);
    expect(ended[0]?.cumulativeIncludesPrior).toBe(true);
    expect(ended[1]?.cumulativeIncludesPrior).toBe(false);
  });
});

describe('result handling', () => {
  it('emits an error item after turn_end when the result is an error', () => {
    const c = run([result({ is_error: true, subtype: 'error_max_turns', result: 'Reached max turns' })]);
    expect(c.items.map((i) => i.kind)).toEqual(['turn_end', 'error']);
    expect(c.items[1]).toMatchObject({ message: 'Reached max turns' });
    expect(c.outputs[0]?.turnEnded?.isError).toBe(true);
  });

  it('clears per-turn dedupe state so a reused message id in a later turn is counted', () => {
    const c = run([
      assistant('same', { type: 'text', text: 'a' }, usage(1, 0, 100, 1)),
      result(),
      assistant('same', { type: 'text', text: 'b' }, usage(1, 0, 900, 1)),
    ]);
    expect(c.parser.contextTokens).toBe(901);
  });

  it('picks contextWindow from the init model when several models report', () => {
    const c = run([
      j({ type: 'system', subtype: 'init', session_id: 's1', model: 'claude-haiku-5-5' }),
      result({
        modelUsage: {
          'claude-other': { inputTokens: 1, outputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0, contextWindow: 1000000 },
          'claude-haiku-5-5': { inputTokens: 1, outputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0, contextWindow: 200000 },
        },
      }),
    ]);
    expect(c.parser.contextWindow).toBe(200000);
    expect(c.outputs[0]?.init).toEqual({ sessionId: 's1', model: 'claude-haiku-5-5' });
  });

  it('reads fast_mode_state / fast_mode_disabled_reason from init and result (none when absent)', () => {
    const c = run([
      j({ type: 'system', subtype: 'init', session_id: 's1', model: 'claude-opus-5-5', fast_mode_state: 'off', fast_mode_disabled_reason: 'extra_usage_disabled' }),
      result({ fast_mode_state: 'on' }),
      j({ type: 'system', subtype: 'init', session_id: 's1', model: 'claude-opus-5-5' }),
    ]);
    expect(c.outputs[0]?.fastMode).toEqual({ state: 'off', reason: 'extra_usage_disabled' });
    expect(c.outputs[1]?.fastMode).toEqual({ state: 'on', reason: null });
    expect(c.outputs[2]?.fastMode).toBeUndefined();
  });
});

describe('rate limits', () => {
  it('keeps the previous window when an event carries only one', () => {
    const ev = (w: unknown) => j({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: w } });
    const c = run([
      ev({ five_hour: { utilization: 0.1, resetsAt: 1793302200 }, seven_day: { utilization: 0.4, resetsAt: 1793793600 } }),
      ev({ five_hour: { utilization: 0.2, resetsAt: 1793302200 } }),
    ]);
    expect(c.parser.rateLimit.fiveHour?.utilization).toBe(0.2);
    expect(c.parser.rateLimit.sevenDay?.utilization).toBe(0.4);
    expect(c.outputs[1]?.rateLimit).toBeDefined();
  });

  it('fixture: a real-shaped event with the week at 97% (the weekly cutoff fixture) reads as past the default cutoff', () => {
    const c = run(fixtureLines('rate-limit-97.jsonl'));
    expect(c.outputs[0]?.rateLimit).toBeDefined();
    expect(c.parser.rateLimit.sevenDay).toEqual({ utilization: 0.97, resetsAt: '2026-11-04T12:00:00.000Z' });
    expect(c.parser.rateLimit.fiveHour?.utilization).toBe(0.31);
    expect(pastCutoff(c.parser.rateLimit.sevenDay, WEEKLY_CUTOFF_DEFAULT)).toBe(true);
    expect(pastCutoff(c.parser.rateLimit.sevenDay, 0.98)).toBe(false);
  });

  it('normalizes reset times', () => {
    expect(normalizeResetsAt(1793302200)).toBe('2026-10-29T19:30:00.000Z');
    expect(normalizeResetsAt(1793302200000)).toBe('2026-10-29T19:30:00.000Z');
    expect(normalizeResetsAt('2026-10-29T19:30:00Z')).toBe('2026-10-29T19:30:00.000Z');
    expect(normalizeResetsAt('garbage')).toBeNull();
    expect(normalizeResetsAt(undefined)).toBeNull();
  });
});

describe('fixture: real ultra run with thinking_tokens events (ab-test t3-shipping)', () => {
  it('parses cleanly and ends with a turn_end', () => {
    const c = run(fixtureLines('ab-ultra-shipping.jsonl'));
    expect(c.parser.skippedLines).toBe(0);
    expect(c.items[c.items.length - 1]?.kind).toBe('turn_end');
    expect(c.parser.contextTokens).toBe(9035);
  });
});

describe('fixture: real 4-turn lean session across a restart (smoke run, haiku 5.5, partial messages)', () => {
  const lines = fixtureLines('haiku-lean-smoke-session.jsonl');
  const inits = lines.map((l, i) => (l.includes('"subtype":"init"') ? i : -1)).filter((i) => i >= 0);
  const resumeAt = inits[3] ?? 0; // the fourth turn ran in a second, resumed process
  const process1 = run(lines.slice(0, resumeAt));
  const finalCum = process1.parser.cumulative;

  it('reads three turns from the first process with consistent per-turn deltas', () => {
    const ends = process1.outputs.map((o) => o.turnEnded).filter((t) => t !== undefined);
    expect(ends).toHaveLength(3);
    expect(ends.reduce((s, t) => s + t.tokensDelta, 0)).toBe(finalCum?.tokens);
    expect(ends.reduce((s, t) => s + t.costDeltaUsd, 0)).toBeCloseTo(finalCum?.costUsd ?? 0, 9);
    expect(ends[0]?.tokensDelta).toBe(21625); // first turn: cumulative == turn usage
  });

  it('streams thinking and records its duration when partial messages are on', () => {
    const all = run(lines);
    const thinkingDeltas = all.outputs.flatMap((o) => o.deltas).filter((d) => d.kind === 'thinking');
    expect(thinkingDeltas.length).toBeGreaterThan(0);
    const thinking = all.items.find((i) => i.kind === 'thinking');
    expect(thinking && thinking.kind === 'thinking' && thinking.durationMs).not.toBeNull();
  });

  it('a resumed process whose counters include the earlier process is detected via the baseline', () => {
    const resumed = run(lines.slice(resumeAt), { baseline: finalCum });
    const end = resumed.outputs.map((o) => o.turnEnded).find((t) => t !== undefined);
    expect(end?.cumulativeIncludesPrior).toBe(true);
    // delta is about one turn's usage (13408), not the whole cumulative history (~100K)
    expect(end?.tokensDelta).toBeGreaterThan(13000);
    expect(end?.tokensDelta).toBeLessThan(14000);
    expect(end?.cumulative.tokens).toBeGreaterThan(finalCum?.tokens ?? 0);
  });

  it('keeps the context of the latest request across the restart', () => {
    const all = run(lines);
    expect(all.parser.contextTokens).toBeGreaterThan(process1.parser.contextTokens);
    expect(all.items.filter((i) => i.kind === 'user_message')).toHaveLength(4);
    expect(all.parser.skippedLines).toBe(0);
  });

  it('turns a Read guard result into a tool_result with a bounded preview and the full length', () => {
    const all = run(lines);
    const results = all.items.filter((i) => i.kind === 'tool_result');
    expect(results.some((r) => r.kind === 'tool_result' && r.fullLength > 3000)).toBe(true);
  });
});
