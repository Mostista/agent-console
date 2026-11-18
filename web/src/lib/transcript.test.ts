import { describe, expect, it } from 'vitest';
import type { FinishedInfo, MessageSource, TranscriptItem } from '@console/shared';
import {
  addPending,
  applyDeltas,
  buildTimeline,
  agentText,
  clipOutput,
  createTimelineMemo,
  MAX_ITEMS,
  imageFromBlock,
  imagesOf,
  emptyTranscript,
  findWorker,
  isClampedNote,
  isOpenDelivery,
  overflowsLines,
  parseResultMessage,
  spawnInfo,
  toolStatus,
  mergeItems,
  removePending,
  updatePending,
  type PendingUser,
  type TranscriptState,
} from './transcript';

const T0 = Date.parse('2026-10-30T10:00:00.000Z');
const ts = (offsetMs = 0) => new Date(T0 + offsetMs).toISOString();

let seq = 0;
const next = () => ++seq;

function user(text: string, offsetMs = 0, s = next()): TranscriptItem {
  return { kind: 'user_message', seq: s, ts: ts(offsetMs), text };
}
function text(messageId: string, blockIndex: number, body: string, s = next()): TranscriptItem {
  return { kind: 'assistant_text', seq: s, ts: ts(), messageId, blockIndex, text: body };
}
function thinking(messageId: string, blockIndex: number, body: string, durationMs: number | null = null, s = next()): TranscriptItem {
  return { kind: 'thinking', seq: s, ts: ts(), messageId, blockIndex, text: body, durationMs };
}
function call(toolUseId: string, name = 'Bash', input: Record<string, unknown> = { command: 'node -v' }, s = next()): TranscriptItem {
  return { kind: 'tool_call', seq: s, ts: ts(), toolUseId, name, input, startedAt: ts() };
}
function result(toolUseId: string, preview = 'v24.15.0', ok = true, s = next()): TranscriptItem {
  return { kind: 'tool_result', seq: s, ts: ts(), toolUseId, ok, preview, fullLength: preview.length, durationMs: 120 };
}
function turnEnd(s = next(), isError = false): TranscriptItem {
  return {
    kind: 'turn_end', seq: s, ts: ts(), usage: { input: 1, cacheCreation: 0, cacheRead: 0, output: 1 },
    durationMs: 4300, isError, subtype: isError ? 'error_max_turns' : 'success', resultText: '', costUsd: 0,
  };
}
const pendingMsg = (textBody: string, offsetMs = 0, localId = `l-${textBody}`): PendingUser => ({
  localId, text: textBody, sentAt: T0 + offsetMs, queued: false, failed: null,
});

function fresh(): TranscriptState {
  seq = 0;
  return emptyTranscript();
}

describe('mergeItems', () => {
  it('dedupes by seq and keeps ascending order', () => {
    let s = fresh();
    s = mergeItems(s, [user('a', 0, 2), text('m1', 0, 'hi', 3)]);
    s = mergeItems(s, [user('a', 0, 2), user('first', 0, 1)], { older: true });
    expect(s.items.map((i) => i.seq)).toEqual([1, 2, 3]);
    const same = mergeItems(s, [user('a', 0, 2)]);
    expect(same).toBe(s);
  });
});

describe('optimistic user message reconciliation', () => {
  it('removes the pending message when the CLI echoes it, without duplicating', () => {
    let s = fresh();
    s = addPending(s, pendingMsg('Run node -v', 0));
    expect(buildTimeline(s).filter((e) => e.type === 'user')).toHaveLength(1);

    s = mergeItems(s, [user('Run node -v', 800)]);
    const users = buildTimeline(s).filter((e) => e.type === 'user');
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ type: 'user', text: 'Run node -v', pending: null });
    expect(s.pending).toEqual([]);
  });

  it('matches ignoring surrounding whitespace', () => {
    let s = addPending(fresh(), pendingMsg('  hello\n', 0));
    s = mergeItems(s, [user('hello', 100)]);
    expect(s.pending).toEqual([]);
  });

  it('consumes one pending message per echoed item, oldest first', () => {
    let s = fresh();
    s = addPending(s, pendingMsg('again', 0, 'a'));
    s = addPending(s, pendingMsg('again', 10, 'b'));
    s = mergeItems(s, [user('again', 500)]);
    expect(s.pending.map((p) => p.localId)).toEqual(['b']);
    s = mergeItems(s, [user('again', 900)]);
    expect(s.pending).toEqual([]);
  });

  it('keeps pending messages that were not echoed yet, after confirmed items', () => {
    let s = fresh();
    s = mergeItems(s, [user('one', -60_000), text('m1', 0, 'working on it')]);
    s = addPending(s, pendingMsg('two', 0));
    const tl = buildTimeline(s);
    expect(tl.map((e) => e.type)).toEqual(['user', 'agent', 'user']);
    expect(tl[2]).toMatchObject({ text: 'two', pending: { localId: 'l-two' } });
  });

  it('does not let an older identical message (from history) consume a pending one', () => {
    let s = fresh();
    s = addPending(s, pendingMsg('same', 0));
    s = mergeItems(s, [user('same', -3_600_000)]); // an hour before the send
    expect(s.pending).toHaveLength(1);
    s = mergeItems(s, [user('same', 50_000, 99)], { older: true });
    expect(s.pending).toHaveLength(1);
  });

  it('can update (queued/failed) and remove a pending message', () => {
    let s = addPending(fresh(), pendingMsg('x'));
    s = updatePending(s, 'l-x', { queued: true });
    expect(s.pending[0]).toMatchObject({ queued: true, failed: null });
    s = updatePending(s, 'l-x', { failed: 'boom' });
    expect(s.pending[0]!.failed).toBe('boom');
    expect(removePending(s, 'l-x').pending).toEqual([]);
  });
});

describe('delta assembly', () => {
  it('concatenates chunks per block and shows them as a streaming block', () => {
    let s = fresh();
    s = applyDeltas(s, [
      { messageId: 'm1', blockIndex: 0, kind: 'text', text: 'Hel' },
      { messageId: 'm1', blockIndex: 0, kind: 'text', text: 'lo ' },
      { messageId: 'm1', blockIndex: 0, kind: 'text', text: 'world' },
    ]);
    const [entry] = buildTimeline(s);
    expect(entry).toMatchObject({ type: 'agent', blocks: [{ type: 'text', text: 'Hello world', streaming: true }] });
  });

  it('keeps thinking and text blocks of one message apart, in stream order', () => {
    let s = fresh();
    s = applyDeltas(s, [
      { messageId: 'm1', blockIndex: 0, kind: 'thinking', text: 'hmm' },
      { messageId: 'm1', blockIndex: 1, kind: 'text', text: 'answer' },
      { messageId: 'm1', blockIndex: 0, kind: 'thinking', text: ' ok' },
    ]);
    const entry = buildTimeline(s)[0]!;
    expect(entry.type === 'agent' && entry.blocks.map((b) => [b.type, b.type === 'tool' || b.type === 'error' ? '' : b.text])).toEqual([
      ['thinking', 'hmm ok'],
      ['text', 'answer'],
    ]);
  });

  it('replaces the streamed buffer with the final item, without duplicating text', () => {
    let s = fresh();
    s = applyDeltas(s, [{ messageId: 'm1', blockIndex: 0, kind: 'text', text: 'Hello' }]);
    s = mergeItems(s, [text('m1', 0, 'Hello there')]);
    expect(s.streams).toEqual({});
    const blocks = (buildTimeline(s)[0] as Extract<ReturnType<typeof buildTimeline>[number], { type: 'agent' }>).blocks;
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ text: 'Hello there', streaming: false });
  });

  it('ignores late deltas for a block that already has its final item', () => {
    let s = fresh();
    s = mergeItems(s, [text('m1', 0, 'done')]);
    const after = applyDeltas(s, [{ messageId: 'm1', blockIndex: 0, kind: 'text', text: 'late' }]);
    expect(after).toBe(s);
  });

  it('only drops the matching kind and clears everything on turn_end', () => {
    let s = fresh();
    s = applyDeltas(s, [
      { messageId: 'm1', blockIndex: 0, kind: 'thinking', text: 'think' },
      { messageId: 'm1', blockIndex: 1, kind: 'text', text: 'txt' },
    ]);
    s = mergeItems(s, [thinking('m1', 0, 'think', 2100)]);
    expect(Object.keys(s.streams)).toEqual(['m1:1:text']);
    s = mergeItems(s, [turnEnd()]);
    expect(s.streams).toEqual({});
  });

  it('starts a new agent group after a user message when streaming begins', () => {
    let s = fresh();
    s = mergeItems(s, [user('go')]);
    s = applyDeltas(s, [{ messageId: 'm1', blockIndex: 0, kind: 'text', text: 'ok' }]);
    expect(buildTimeline(s).map((e) => e.type)).toEqual(['user', 'agent']);
  });
});

describe('tool call and result pairing', () => {
  it('pairs a result with its call, across other items', () => {
    let s = fresh();
    s = mergeItems(s, [
      user('node -v?'),
      text('m1', 0, "I'll check."),
      call('t1'),
      call('t2', 'Read', { file_path: 'a.ts' }),
      result('t2', 'file contents'),
      result('t1', 'v24.15.0'),
      text('m2', 0, 'Node is v24.15.0'),
      turnEnd(),
    ]);
    const tl = buildTimeline(s);
    expect(tl.map((e) => e.type)).toEqual(['user', 'agent', 'divider']);
    const agent = tl[1]!;
    if (agent.type !== 'agent') throw new Error('expected agent entry');
    expect(agent.blocks.map((b) => b.type)).toEqual(['text', 'tool', 'tool', 'text']);
    const tools = agent.blocks.filter((b) => b.type === 'tool');
    expect(tools[0]).toMatchObject({ call: { toolUseId: 't1' }, result: { preview: 'v24.15.0', ok: true } });
    expect(tools[1]).toMatchObject({ call: { toolUseId: 't2' }, result: { preview: 'file contents' } });
    expect(tl[2]).toMatchObject({ type: 'divider', label: 'done · 4.3s', tone: 'muted' });
  });

  it('leaves a call without a result as running, and picks up the result when it arrives', () => {
    let s = fresh();
    s = mergeItems(s, [user('go'), call('t1')]);
    const running = buildTimeline(s)[1];
    expect(running).toMatchObject({ blocks: [{ type: 'tool', result: null }] });
    s = mergeItems(s, [result('t1', 'boom', false)]);
    expect(buildTimeline(s)[1]).toMatchObject({ blocks: [{ type: 'tool', result: { ok: false, preview: 'boom' } }] });
  });

  it('ignores orphan results and subagent items, and shows error items and failed turns inline', () => {
    let s = fresh();
    const sub: TranscriptItem = { ...(text('m9', 0, 'inside subagent') as Extract<TranscriptItem, { kind: 'assistant_text' }>), parentToolUseId: 'tx' };
    s = mergeItems(s, [result('gone'), sub, { kind: 'error', seq: next(), ts: ts(), message: 'stderr tail' }, turnEnd(next(), true)]);
    const tl = buildTimeline(s);
    expect(tl).toHaveLength(2);
    expect(tl[0]).toMatchObject({ type: 'agent', blocks: [{ type: 'error', message: 'stderr tail' }] });
    expect(tl[1]).toMatchObject({ type: 'divider', tone: 'danger', label: 'turn failed · error_max_turns' });
  });

  it('skips empty assistant text and local-command turn ends', () => {
    let s = fresh();
    const lc = { ...(turnEnd() as Extract<TranscriptItem, { kind: 'turn_end' }>), localCommand: 'compact' };
    s = mergeItems(s, [text('m1', 0, '   '), lc]);
    expect(buildTimeline(s)).toEqual([]);
  });
});

describe('clipOutput', () => {
  it('clips long output until expanded', () => {
    const long = 'x'.repeat(3000);
    expect(clipOutput(long, false, 100)).toEqual({ shown: 'x'.repeat(100), clipped: true });
    expect(clipOutput(long, true, 100)).toEqual({ shown: long, clipped: false });
    expect(clipOutput('short', false, 100)).toEqual({ shown: 'short', clipped: false });
  });
});

describe('clamping long messages from other agents', () => {
  it('clamps only agent-to-agent messages', () => {
    expect(isClampedNote('tester')).toBe(true);
    expect(isClampedNote(null)).toBe(false);
  });

  it('flags text taller than the line limit, with rounding slack', () => {
    const lh = 18.75;
    expect(overflowsLines(lh * 6, lh)).toBe(false);
    expect(overflowsLines(lh * 6 + 0.6, lh)).toBe(false);
    expect(overflowsLines(lh * 7, lh)).toBe(true);
    expect(overflowsLines(lh * 3, lh)).toBe(false);
    expect(overflowsLines(100, 10, 5)).toBe(true);
  });

  it('never flags unusable measurements', () => {
    expect(overflowsLines(Number.NaN, 18)).toBe(false);
    expect(overflowsLines(500, 0)).toBe(false);
    expect(overflowsLines(500, Number.NaN)).toBe(false);
  });
});

describe('queued messages (sent while the agent works)', () => {
  const label = (tl: ReturnType<typeof buildTimeline>) => tl.map((e) => (e.type === 'user' ? `user:${e.text}:${e.pending ? 'queued' : 'sent'}` : e.type));

  it('shows each one at once after the live turn, and each replay turns exactly one into a normal message', () => {
    let s = fresh();
    s = mergeItems(s, [user('start', -120_000), text('m1', 0, 'on it')]);
    s = addPending(s, { ...pendingMsg('second', 1000), queued: true });
    s = addPending(s, { ...pendingMsg('third', 2000), queued: true });
    expect(label(buildTimeline(s))).toEqual(['user:start:sent', 'agent', 'user:second:queued', 'user:third:queued']);
    // the turn ends, the CLI starts the next one and replays the first queued message
    s = mergeItems(s, [turnEnd(), user('second', 5000)]);
    expect(label(buildTimeline(s))).toEqual(['user:start:sent', 'agent', 'divider', 'user:second:sent', 'user:third:queued']);
  });

  it('keeps a queued message dimmed (pending) until its own echo, even when another message echoes first', () => {
    let s = fresh();
    s = addPending(s, { ...pendingMsg('a', 0), queued: true });
    s = addPending(s, { ...pendingMsg('b', 100), queued: true });
    s = mergeItems(s, [user('b', 5000)]);
    expect(s.pending.map((p) => p.text)).toEqual(['a']);
  });
});

describe('images in messages and tool results', () => {
  const png = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } };

  it('reads base64 and file image blocks from `images` or `content`, and ignores everything else', () => {
    const item = { kind: 'user_message', seq: 1, ts: ts(), text: 'look', content: [{ type: 'text', text: 'look' }, png, { type: 'image', source: { type: 'file', path: 'C:\\x\\a.png' } }] };
    expect(imagesOf(item)).toEqual([
      { kind: 'data', mediaType: 'image/png', data: 'iVBORw0KGgo=' },
      { kind: 'file', path: 'C:\\x\\a.png' },
    ]);
    expect(imagesOf({ images: [png] })).toHaveLength(1);
    expect(imagesOf({ text: 'plain' })).toEqual([]);
    expect(imagesOf(null)).toEqual([]);
  });

  it('refuses anything that is not a plain raster image', () => {
    expect(imageFromBlock({ type: 'image', source: { type: 'base64', media_type: 'image/svg+xml', data: 'AAAA' } })).toBeNull();
    expect(imageFromBlock({ type: 'image', source: { type: 'base64', media_type: 'text/html', data: 'AAAA' } })).toBeNull();
    expect(imageFromBlock({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA" onerror="x' } })).toBeNull();
    expect(imageFromBlock({ type: 'image', source: { type: 'url', url: 'https://evil.example/x.png' } })).toBeNull();
    expect(imageFromBlock({ type: 'image', source: { type: 'file', path: '' } })).toBeNull();
    expect(imageFromBlock({ type: 'text', text: 'x' })).toBeNull();
  });

  it('returns the same array for the same item, so memoized messages do not re-render', () => {
    const item = { images: [png] };
    expect(imagesOf(item)).toBe(imagesOf(item));
    expect(imagesOf({})).toBe(imagesOf({ a: 1 }));
  });

  it('puts user images on the user entry, tool result images on the tool block, and pending images on the pending entry', () => {
    let s = fresh();
    const u = { ...user('see this'), images: [png] } as unknown as TranscriptItem;
    const r = { ...result('t1', ''), images: [png] } as unknown as TranscriptItem;
    s = mergeItems(s, [u, call('t1', 'Read', { file_path: 'a.png' }), r]);
    s = addPending(s, { ...pendingMsg('later'), images: imagesOf({ images: [png] }) });
    const tl = buildTimeline(s);
    expect(tl[0]).toMatchObject({ type: 'user', images: [{ kind: 'data' }] });
    const agentEntry = tl[1]!;
    expect(agentEntry.type === 'agent' && agentEntry.blocks[0]).toMatchObject({ type: 'tool', images: [{ kind: 'data' }] });
    expect(tl[2]).toMatchObject({ type: 'user', pending: { localId: 'l-later' }, images: [{ kind: 'data' }] });
  });

  it('gives messages without images the shared empty list', () => {
    const s = mergeItems(fresh(), [user('hi'), call('t1'), result('t1')]);
    expect(buildTimeline(s)[0]).toMatchObject({ images: [] });
  });
});

describe('worker results', () => {
  it('parses a result, keeping the markdown body', () => {
    expect(parseResultMessage('[result from scout]\n## Found\n- a\n- b')).toEqual({ from: 'scout', failed: false, body: '## Found\n- a\n- b' });
    expect(parseResultMessage('[result from scout-2]\r\nDone.')).toEqual({ from: 'scout-2', failed: false, body: 'Done.' });
    expect(parseResultMessage('[result from scout]')).toEqual({ from: 'scout', failed: false, body: '' });
  });

  it('parses a failure with its reason', () => {
    expect(parseResultMessage('[result from scout] failed: turn failed (error_max_turns)')).toEqual({ from: 'scout', failed: true, body: 'turn failed (error_max_turns)' });
    expect(parseResultMessage('[result from scout] failed:')).toEqual({ from: 'scout', failed: true, body: '' });
  });

  it('does not take a result whose text only mentions "failed:" on its own line as a failure', () => {
    expect(parseResultMessage('[result from scout]\nfailed: nothing, all good')).toEqual({ from: 'scout', failed: false, body: 'failed: nothing, all good' });
  });

  it('ignores text that only looks similar', () => {
    expect(parseResultMessage('result from scout')).toBeNull();
    expect(parseResultMessage('  [result from scout]\nx')).toBeNull();
    expect(parseResultMessage('[result from ]\nx')).toBeNull();
    expect(parseResultMessage('[result from scout] and then some')).toBeNull();
    expect(parseResultMessage('[message from scout] hi')).toBeNull();
  });

  it('turns a replayed result into a result entry and leaves "[message from" alone', () => {
    const s = mergeItems(fresh(), [user('[result from a]\nall done'), user('[result from b] failed: boom'), user('[message from c] hello'), user('[result from d] nope')]);
    const tl = buildTimeline(s);
    expect(tl[0]).toMatchObject({ type: 'result', from: 'a', failed: false, body: 'all done' });
    expect(tl[1]).toMatchObject({ type: 'result', from: 'b', failed: true, body: 'boom' });
    expect(tl[2]).toMatchObject({ type: 'note', from: 'c', body: 'hello' });
    expect(tl[3]).toMatchObject({ type: 'user', text: '[result from d] nope' });
  });
});

describe('spawnInfo', () => {
  const res = (preview: string, ok = true) => ({ kind: 'tool_result', seq: 1, ts: ts(), toolUseId: 't', ok, preview, fullLength: preview.length, durationMs: 5 }) as Extract<TranscriptItem, { kind: 'tool_result' }>;

  it('takes name and first task line', () => {
    expect(spawnInfo({ name: 'scout', task: '\n  Read the logs\nthen summarise', model: 'sonnet' }, null)).toEqual({ name: 'scout', taskLine: 'Read the logs', refused: null });
  });

  it('uses the name the server really gave (suffix for a duplicate)', () => {
    expect(spawnInfo({ name: 'scout', task: 't' }, res('Started scout-2. Its result will arrive as a message "[result from scout-2]".'))?.name).toBe('scout-2');
  });

  it('reports a refusal and survives missing input', () => {
    expect(spawnInfo({ name: 'scout', task: 't' }, res('Too many running workers (6).\nMore text', false))?.refused).toBe('Too many running workers (6).');
    // a refusal the console answers as ordinary text is not "Started"
    expect(spawnInfo({ name: 'scribe', task: 't' }, res('not started: your team already has scribe with no task yet. Give this work to it with message, or call spawn again to start a new worker as well.', true))?.refused).toMatch(/^not started: your team already has scribe/);
    expect(spawnInfo({ name: 'x', task: 't' }, res('error: app.js is owned by logic: message logic instead', true))?.refused).toBe('error: app.js is owned by logic: message logic instead');
    expect(spawnInfo({ name: 'late', task: 't' }, res('Queued late-2: it starts when a worker slot is free (8 working, cap 8). Its result will arrive as a message "[result from late-2]".', true))).toMatchObject({ name: 'late-2', refused: null });
    expect(spawnInfo({ task: 't' }, null)).toBeNull();
    expect(spawnInfo({ name: 'a' }, null)?.taskLine).toBe('');
  });
});

describe('findWorker', () => {
  const a = (id: string, name: string, spawnedBy: string | null) => ({ config: { id, name, spawnedBy } });
  const agents = { p: a('p', 'boss', null), s1: a('s1', 'scout', 'p'), s2: a('s2', 'scout', 'other'), s3: a('s3', 'writer', 'p') };
  it('only finds workers of that parent', () => {
    expect(findWorker(agents, 'p', 'scout')?.config.id).toBe('s1');
    expect(findWorker(agents, 'p', 'boss')).toBeUndefined();
    expect(findWorker(agents, 'zzz', 'scout')).toBeUndefined();
  });
});

describe('agentText (the copy button)', () => {
  it('joins the text blocks of a turn and skips thinking, tools and errors', () => {
    const s = mergeItems(fresh(), [thinking('m1', 0, 'hmm'), text('m1', 1, 'First part.'), call('t1'), result('t1'), text('m2', 0, 'Second part.')]);
    const a = buildTimeline(s)[0]!;
    expect(a.type === 'agent' && agentText(a.blocks)).toBe('First part.\n\nSecond part.');
  });
});

describe('mergeItems: appends, order and the memory cap', () => {
  it('appends in-order batches without touching earlier items, and ignores repeats', () => {
    let s = fresh();
    s = mergeItems(s, [user('a'), text('m1', 0, 'x')]);
    const first = s.items;
    s = mergeItems(s, [call('t1'), call('t2')]);
    expect(s.items.map((i) => i.seq)).toEqual([1, 2, 3, 4]);
    expect(s.items.slice(0, 2)).toEqual(first);
    const same = mergeItems(s, [s.items[3]!]);
    expect(same).toBe(s);
  });

  it('inserts out-of-order and overlapping batches by seq, deduped, and dedupes inside one batch', () => {
    let s = fresh();
    s = mergeItems(s, [user('a', 0, 10), user('b', 0, 30)]);
    s = mergeItems(s, [user('c', 0, 20), user('d', 0, 30), user('e', 0, 20), user('f', 0, 40)]);
    expect(s.items.map((i) => i.seq)).toEqual([10, 20, 30, 40]);
  });

  it('keeps at most MAX_ITEMS live items, drops the oldest, and says older ones exist', () => {
    let s = fresh();
    s = { ...s, load: 'ready' };
    for (let n = 0; n < MAX_ITEMS + 150; n++) s = mergeItems(s, [user(`m${n}`)]);
    expect(s.items.length).toBeLessThanOrEqual(MAX_ITEMS);
    expect(s.items.length).toBeGreaterThan(400);
    expect(s.items[s.items.length - 1]!.seq).toBe(MAX_ITEMS + 150);
    expect(s.hasMore).toBe(true);
  });

  it('stops trimming once the user paged back, and never trims an older page it was asked for', () => {
    let s = { ...fresh(), paged: true };
    for (let n = 0; n < MAX_ITEMS + 50; n++) s = mergeItems(s, [user(`m${n}`)]);
    expect(s.items.length).toBe(MAX_ITEMS + 50);
    let t = fresh();
    t = mergeItems(t, Array.from({ length: MAX_ITEMS }, (_, n) => user(`m${n}`, 0, 1000 + n)));
    t = mergeItems(t, Array.from({ length: 100 }, (_, n) => user(`o${n}`, 0, 900 + n)), { older: true });
    expect(t.items.length).toBe(MAX_ITEMS + 100);
    expect(t.items[0]!.seq).toBe(900);
  });
});

describe('applyDeltas', () => {
  const delta = (messageId: string, blockIndex: number, body: string, kind: 'text' | 'thinking' = 'text') => ({ messageId, blockIndex, kind, text: body });

  it('returns the same state when every delta is late, and does not mutate the old streams', () => {
    let s = fresh();
    s = mergeItems(s, [text('m1', 0, 'done')]);
    expect(applyDeltas(s, [delta('m1', 0, 'late')])).toBe(s);
    const a = applyDeltas(s, [delta('m2', 0, 'he'), delta('m2', 0, 'llo')]);
    const b = applyDeltas(a, [delta('m2', 0, '!')]);
    expect(Object.values(a.streams)[0]!.text).toBe('hello');
    expect(Object.values(b.streams)[0]!.text).toBe('hello!');
  });

  it('still sees finals that arrived after earlier frames (the finals set follows the items)', () => {
    let s = fresh();
    s = applyDeltas(s, [delta('m1', 0, 'abc')]);
    s = mergeItems(s, [text('m1', 0, 'abc')]);
    expect(Object.keys(s.streams)).toEqual([]);
    expect(applyDeltas(s, [delta('m1', 0, 'again')])).toBe(s);
  });
});

describe('buildTimeline with a memo (incremental)', () => {
  /** Whatever the memo does, the result must equal a from-scratch build. */
  const same = (state: TranscriptState, memo = createTimelineMemo()) => {
    const inc = buildTimeline(state, memo);
    expect(inc).toEqual(buildTimeline(state));
    return inc;
  };

  it('matches a full rebuild across appends, a late tool result, streaming and pending messages', () => {
    let s = fresh();
    const memo = createTimelineMemo();
    s = mergeItems(s, [user('go'), text('m1', 0, 'on it'), call('t1'), call('t2')]);
    same(s, memo);
    s = applyDeltas(s, [{ messageId: 'm2', blockIndex: 0, kind: 'text', text: 'wor' }]);
    same(s, memo);
    s = mergeItems(s, [result('t2', 'two')]);
    same(s, memo);
    s = mergeItems(s, [result('t1', 'one'), text('m2', 0, 'working'), turnEnd()]);
    const tl = same(s, memo);
    expect(tl.map((e) => e.type)).toEqual(['user', 'agent', 'divider']);
    s = mergeItems(s, [user('again'), call('t3'), result('t3', 'three'), text('m3', 0, 'ok'), turnEnd()]);
    s = addPending(s, pendingMsg('more'));
    const tl2 = same(s, memo);
    expect(tl2[tl2.length - 1]).toMatchObject({ type: 'user', text: 'more' });
  });

  it('keeps finished entries and blocks identical between calls, and replaces only what a late result changed', () => {
    let s = fresh();
    const memo = createTimelineMemo();
    s = mergeItems(s, [user('go'), call('t1'), turnEnd(), user('next'), text('m1', 0, 'hi')]);
    const a = buildTimeline(s, memo);
    s = applyDeltas(s, [{ messageId: 'm2', blockIndex: 0, kind: 'text', text: 'x' }]);
    const b = buildTimeline(s, memo);
    expect(b[0]).toBe(a[0]);
    expect(b[1]).toBe(a[1]); // the closed turn with its running tool call
    const blocksOf = (e: (typeof a)[number] | undefined) => (e?.type === 'agent' ? e.blocks : []);
    expect(blocksOf(b[4])[0]).toBe(blocksOf(a[4])[0]); // the live tail reuses the finished block
    s = mergeItems(s, [result('t1', 'late')]);
    const c = buildTimeline(s, memo);
    expect(c[0]).toBe(a[0]);
    expect(c[1]).not.toBe(a[1]); // the call of an earlier turn got its result
    expect(c[1]).toMatchObject({ blocks: [{ type: 'tool', result: { preview: 'late' } }] });
    expect(c).toEqual(buildTimeline(s));
  });

  it('resets itself when older items are prepended or the front is trimmed', () => {
    let s = fresh();
    const memo = createTimelineMemo();
    s = mergeItems(s, [user('b', 0, 20), text('m1', 0, 'x', 21)]);
    same(s, memo);
    s = mergeItems(s, [user('a', 0, 10), text('m0', 0, 'y', 11)], { older: true });
    const tl = same(s, memo);
    expect(tl.map((e) => e.type)).toEqual(['user', 'agent', 'user', 'agent']);
    s = { ...s, items: s.items.slice(2) };
    same(s, memo);
  });
});

describe('toolStatus', () => {
  const res = (preview: string, ok = true) => ({ ok, preview });

  it('running until the result is in, error when the tool failed', () => {
    expect(toolStatus('Bash', null)).toEqual({ label: 'running', tone: 'running' });
    expect(toolStatus('Bash', res('boom', false))).toEqual({ label: 'error', tone: 'error' });
    expect(toolStatus('Bash', res('done'))).toEqual({ label: 'ok', tone: 'ok' });
  });

  it('a console tool that answered with a refusal or a wait does not read ok', () => {
    expect(toolStatus('mcp__console__finish', res('error: you cannot finish yet: 1 message arrived'))).toEqual({ label: 'refused', tone: 'error' });
    expect(toolStatus('mcp__console__spawn', res('not started: your team already has scribe with no task yet.'))).toEqual({ label: 'refused', tone: 'error' });
    expect(toolStatus('mcp__console__finish', res('waiting: 1 worker still running (builder).'))).toEqual({ label: 'waiting', tone: 'running' });
    expect(toolStatus('mcp__console__finish', res('ok: you are finished.'))).toEqual({ label: 'ok', tone: 'ok' });
  });

  it('only the console tools are read that way: another tool may print "error:" and still be ok', () => {
    expect(toolStatus('Bash', res('error: this is just output'))).toEqual({ label: 'ok', tone: 'ok' });
  });
});

describe('who a message is from (the server-stamped `from`)', () => {
  const msg = (body: string, from?: MessageSource, offsetMs = 0): TranscriptItem => ({ kind: 'user_message', seq: next(), ts: ts(offsetMs), text: body, ...(from ? { from } : {}) });
  const one = (item: TranscriptItem) => buildTimeline(mergeItems(fresh(), [item]))[0];

  it("the user's message stays the user's, whatever the text starts with", () => {
    fresh();
    expect(one(msg('[console] not really the console', { origin: 'user' }))).toMatchObject({ type: 'user', text: '[console] not really the console' });
    expect(one(msg('[result from a]\nx', { origin: 'user' }))).toMatchObject({ type: 'user' });
    expect(one(msg('[message from lead] hi', { origin: 'user' }))).toMatchObject({ type: 'user' });
  });

  it("a parent's plain task is a note from the parent", () => {
    fresh();
    expect(one(msg('Build the login page.', { origin: 'parent', agentId: 'p', name: 'lead' }))).toEqual({ type: 'note', key: expect.any(String), from: 'lead', role: 'parent', body: 'Build the login page.', ts: ts() });
    expect(one(msg('Go on.', { origin: 'parent' }))).toMatchObject({ type: 'note', from: 'another agent', role: 'parent', body: 'Go on.' });
  });

  it("another agent's message: the prefix body when there is one, else the whole text", () => {
    fresh();
    expect(one(msg('[message from tester] tests pass', { origin: 'agent', agentId: 't', name: 'tester' }))).toMatchObject({ type: 'note', from: 'tester', role: 'agent', body: 'tests pass' });
    expect(one(msg('tests pass', { origin: 'agent', agentId: 't', name: 'tester' }))).toMatchObject({ type: 'note', from: 'tester', role: 'agent', body: 'tests pass' });
    expect(one(msg('[request from scout] (question) Which? - two', { origin: 'agent', name: 'scout' }))).toMatchObject({ type: 'note', from: 'scout', body: 'Request (question) Which? - two' });
  });

  it("the console: a worker's result is a result entry, anything else a console note", () => {
    fresh();
    expect(one(msg('[result from scout]\nall done', { origin: 'console', agentId: 's', name: 'scout' }))).toMatchObject({ type: 'result', from: 'scout', failed: false, body: 'all done' });
    expect(one(msg('[console] Your request "x" was ACCEPTED.', { origin: 'console' }))).toMatchObject({ type: 'note', from: null, role: 'console', body: 'Your request "x" was ACCEPTED.' });
    expect(one(msg('Keep going with the tests.', { origin: 'console' }))).toMatchObject({ type: 'note', from: null, role: 'console', body: 'Keep going with the tests.' });
  });

  it('without `from` (items stored earlier) the prefix decides, as before', () => {
    fresh();
    expect(one(msg('hello'))).toMatchObject({ type: 'user', text: 'hello' });
    expect(one(msg('[message from c] hi'))).toMatchObject({ type: 'note', from: 'c', role: 'agent', body: 'hi' });
    expect(one(msg('[console] note'))).toMatchObject({ type: 'note', from: null, role: 'console', body: 'note' });
    expect(one(msg('[result from a]\nx'))).toMatchObject({ type: 'result', from: 'a' });
  });

  it("an echo removes a pending message only when it is the user's", () => {
    let s = addPending(fresh(), pendingMsg('Build it'));
    s = mergeItems(s, [msg('Build it', { origin: 'parent', name: 'lead' }, 100)]);
    expect(s.pending).toHaveLength(1);
    s = mergeItems(s, [msg('Build it', { origin: 'console' }, 200)]);
    expect(s.pending).toHaveLength(1);
    s = mergeItems(s, [msg('Build it', { origin: 'user' }, 300)]);
    expect(s.pending).toHaveLength(0);
    s = addPending(s, pendingMsg('again', 400));
    s = mergeItems(s, [msg('again', undefined, 500)]);
    expect(s.pending).toHaveLength(0);
  });
});

describe('deliveries in the chat', () => {
  const info = (outcome = 'Did it.', nextSteps?: string[]): FinishedInfo => ({
    at: ts(),
    durationMs: 240_000,
    tokens: 847_000,
    report: { outcome, workedWith: [], decisions: [], source: 'agent', ...(nextSteps ? { next: nextSteps } : {}) },
  });
  const delivery = (i: FinishedInfo = info(), continues?: { round: number; of: number; step: string }): TranscriptItem => ({ kind: 'delivery', seq: next(), ts: ts(), info: i, ...(continues ? { continues } : {}) });

  it('a delivery closes the agent group, and a later tool call starts a new one', () => {
    const d = info('Shipped.', ['Add tests']);
    const s = mergeItems(fresh(), [text('m1', 0, 'working on it'), call('t1'), delivery(d), call('t2'), result('t2')]);
    const tl = buildTimeline(s);
    expect(tl.map((e) => e.type)).toEqual(['agent', 'delivery', 'agent']);
    expect(tl[1]).toMatchObject({ type: 'delivery', info: d, continues: null });
    expect(tl[2]).toMatchObject({ type: 'agent', blocks: [{ type: 'tool', call: { toolUseId: 't2' } }] });
  });

  it('carries `continues` when the console sent the agent on', () => {
    const s = mergeItems(fresh(), [delivery(info(), { round: 1, of: 3, step: 'Add tests' })]);
    expect(buildTimeline(s)[0]).toMatchObject({ type: 'delivery', continues: { round: 1, of: 3, step: 'Add tests' } });
  });

  it('the incremental build gives the same entries as a fresh one', () => {
    const memo = createTimelineMemo();
    let s = mergeItems(fresh(), [text('m1', 0, 'a')]);
    buildTimeline(s, memo);
    s = mergeItems(s, [delivery(), call('t9')]);
    expect(buildTimeline(s, memo)).toEqual(buildTimeline(s));
  });

  it('isOpenDelivery: only the last delivery, with nothing from the user after it', () => {
    let s = mergeItems(fresh(), [user('do it', 0, next()), delivery(), text('m1', 0, 'more'), delivery()]);
    let tl = buildTimeline(s);
    expect(tl.map((e) => e.type)).toEqual(['user', 'delivery', 'agent', 'delivery']);
    expect(isOpenDelivery(tl, 1)).toBe(false);
    expect(isOpenDelivery(tl, 3)).toBe(true);
    expect(isOpenDelivery(tl, 0)).toBe(false);
    expect(isOpenDelivery(tl, 9)).toBe(false);

    // the agent's own words or a note after it keep it open; the user's message (sent or still pending) closes it
    s = mergeItems(s, [text('m2', 0, 'p.s.'), { kind: 'user_message', seq: next(), ts: ts(), text: 'hi', from: { origin: 'agent', name: 'b' } }]);
    tl = buildTimeline(s);
    expect(isOpenDelivery(tl, 3)).toBe(true);
    tl = buildTimeline(addPending(s, pendingMsg('next please')));
    expect(isOpenDelivery(tl, 3)).toBe(false);
    s = mergeItems(s, [user('thanks', 0, next())]);
    expect(isOpenDelivery(buildTimeline(s), 3)).toBe(false);
  });
});
