import { describe, expect, it } from 'vitest';
import { Tx } from './testkit.js';
import {
  accountAgent,
  accountFromTranscript,
  accountRun,
  addUsage,
  advisorUsage,
  cacheReadShare,
  consoleCalls,
  consoleToolOf,
  listUsd,
  messageKind,
  parseCliLog,
  replyWaste,
  slimCliLog,
  sumAccounts,
  tinyBucket,
  totalUsage,
  wakeTurnTokens,
  wasteCallCount,
  zeroUsage,
  type AgentAccount,
  type AgentMeta,
  type Usage,
} from './tokens.js';

// ---- a tiny stream-json log builder: what the CLI writes with --include-partial-messages ----
interface Block {
  type: 'tool_use' | 'text' | 'thinking';
  id?: string;
  name?: string;
  input?: unknown;
  text?: string;
}
const tool = (id: string, name: string, input: unknown = {}): Block => ({ type: 'tool_use', id, name, input });
const text = (t: string): Block => ({ type: 'text', text: t });

class Log {
  private lines: string[] = [];
  /** Message ids are unique across logs, as the API's are. */
  private static ids = 0;
  constructor(private session = 's1') {}
  private push(e: unknown): this {
    this.lines.push(JSON.stringify({ session_id: this.session, ...(e as object) }));
    return this;
  }
  /** One API call: message_start (input side), one `assistant` event per block (stale output), message_delta (final output). */
  call(u: { input?: number; write?: number; read?: number; output: number; w5?: number; w1?: number }, blocks: Block[], opts: { stream?: boolean; id?: string } = {}): this {
    const id = opts.id ?? `msg_${++Log.ids}`;
    const ttl = u.w5 !== undefined || u.w1 !== undefined ? { cache_creation: { ephemeral_5m_input_tokens: u.w5 ?? 0, ephemeral_1h_input_tokens: u.w1 ?? 0 } } : {};
    const usage = { input_tokens: u.input ?? 2, cache_creation_input_tokens: u.write ?? 0, cache_read_input_tokens: u.read ?? 0, ...ttl };
    if (opts.stream !== false) this.push({ type: 'stream_event', event: { type: 'message_start', message: { id, usage: { ...usage, output_tokens: 3 } } } });
    for (const b of blocks) this.push({ type: 'assistant', timestamp: '2026-10-31T10:00:00Z', message: { id, content: [b], usage: { ...usage, output_tokens: 3 } } });
    if (opts.stream !== false) this.push({ type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { ...usage, output_tokens: u.output } } });
    else this.lines[this.lines.length - 1] = JSON.stringify({ session_id: this.session, type: 'assistant', message: { id, content: [blocks[blocks.length - 1]], usage: { ...usage, output_tokens: u.output } } });
    return this;
  }
  result(toolUseId: string, body: string, isError = false): this {
    return this.push({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: [{ type: 'text', text: body }], is_error: isError }] } });
  }
  message(t: string): this {
    return this.push({ type: 'user', isReplay: true, message: { role: 'user', content: t } });
  }
  delta(): this {
    return this.push({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'xxxxxxxxxxxxxxxxxxxx' } } });
  }
  end(usage: Usage, cost: number, numTurns: number): this {
    return this.push({ type: 'result', total_cost_usd: cost, num_turns: numTurns, duration_ms: 1000, usage: { input_tokens: usage.input, cache_creation_input_tokens: usage.cacheWrite, cache_read_input_tokens: usage.cacheRead, output_tokens: usage.output } });
  }
  text(): string {
    return this.lines.join('\n') + '\n';
  }
}

const meta = (over: Partial<AgentMeta> = {}): AgentMeta => ({ agentId: 'a1', name: 'orch', role: 'orchestrator', model: 'claude-sonnet-5-5', ...over });

describe('parseCliLog', () => {
  it('reads one entry per message id, with the FINAL output from message_delta and the blocks of every assistant event', () => {
    const log = new Log()
      .call({ write: 6000, output: 540 }, [tool('t1', 'mcp__console__milestones', { set: ['a'] }), tool('t2', 'mcp__console__request', { title: 'q' })])
      .result('t1', 'ok 0/1')
      .result('t2', 'ok abc')
      .call({ write: 700, read: 6000, output: 90 }, [text('Working on it.')]);
    const p = parseCliLog(log.text());
    expect(p.turns).toHaveLength(2);
    expect(p.turns[0]?.usage).toEqual({ input: 2, cacheWrite: 6000, cacheRead: 0, output: 540 });
    expect(p.turns[0]?.outputExact).toBe(true);
    expect(p.turns[0]?.toolUses.map((u) => u.name)).toEqual(['mcp__console__milestones', 'mcp__console__request']);
    expect(p.turns[1]?.textChars).toBe('Working on it.'.length);
    expect(p.turns[0]?.firstOfSession).toBe(true);
    expect(p.turns[1]?.firstOfSession).toBe(false);
    expect(p.replies.get('t1')).toMatchObject({ chars: 6, head: 'ok 0/1', isError: false });
  });

  it('without stream events the output is the largest value seen, flagged inexact', () => {
    const p = parseCliLog(new Log().call({ write: 100, output: 77 }, [text('hi')], { stream: false }).text());
    expect(p.turns[0]?.usage.output).toBe(77);
    expect(p.turns[0]?.outputExact).toBe(false);
  });

  it('classifies injected messages and spots a capped result', () => {
    const p = parseCliLog(
      new Log()
        .message('Build a todo app')
        .call({ write: 10, output: 5 }, [text('x')])
        .message('[console] Your question "Look?" was answered: teal')
        .message('[result from html-worker]\nfile written\n[cut: 120 more characters, see the subagent\'s chat]')
        .message('[message from peer] hello')
        .text(),
    );
    expect(p.messages.map((m) => m.kind)).toEqual(['user', 'console', 'result', 'message']);
    expect(p.messages.map((m) => m.capped)).toEqual([false, false, true, false]);
    expect(p.messages[1]?.beforeTurn).toBe(1);
    expect(messageKind('  [console] x')).toBe('console');
  });

  it('counts sessions by session_id and skips lines that are not JSON', () => {
    const a = new Log('s1').call({ write: 500, output: 5 }, [text('a')]).text();
    const b = new Log('s2').call({ write: 500, output: 5 }, [text('b')]).text();
    const p = parseCliLog(`${a}not json\n${b}`);
    expect(p.sessions).toBe(2);
    expect(p.turns.map((t) => [t.session, t.firstOfSession])).toEqual([[0, true], [1, true]]);
  });

  it('records result events', () => {
    const p = parseCliLog(new Log().call({ output: 5 }, [text('a')]).end({ input: 2, cacheWrite: 0, cacheRead: 0, output: 5 }, 0.01, 3).text());
    expect(p.results).toEqual([{ usage: { input: 2, cacheWrite: 0, cacheRead: 0, output: 5 }, costUsd: 0.01, numTurns: 3, durationMs: 1000, session: 0, byModel: {} }]);
  });
});

describe('slimCliLog', () => {
  it('drops the per-character stream deltas and nothing the parser needs', () => {
    const log = new Log().message('hello').delta().delta().call({ write: 100, output: 9 }, [tool('t1', 'Write')]).delta().result('t1', 'done').delta();
    const slim = slimCliLog(log.text());
    expect(slim).not.toContain('content_block_delta');
    expect(slim.length).toBeLessThan(log.text().length);
    const a = parseCliLog(log.text());
    const b = parseCliLog(slim);
    expect(b.turns).toEqual(a.turns);
    expect([...b.replies.entries()]).toEqual([...a.replies.entries()]);
    expect(b.messages).toEqual(a.messages);
  });
  it('is empty for an empty log', () => {
    expect(slimCliLog('')).toBe('');
  });
});

describe('prices and helpers', () => {
  it('Sonnet fits the CLI prices exactly', () => {
    // from a stored turn: 8 in, 13058 write, 25276 read, 4007 out cost $0.0973732
    expect(listUsd('claude-sonnet-5-5', { input: 8, cacheWrite: 13058, cacheRead: 25276, output: 4007 })).toBeCloseTo(0.0973732, 6);
  });
  it('consoleToolOf', () => {
    expect(consoleToolOf('mcp__console__finish')).toBe('finish');
    expect(consoleToolOf('Write')).toBeNull();
  });
  it('replyWaste tells console errors, refused finish and malformed input apart', () => {
    const r = (head: string) => ({ toolUseId: 'x', chars: head.length, head, isError: false });
    expect(replyWaste('mcp__console__finish', r('error: you cannot finish yet: 2 milestones still open'))).toBe('refusedFinish');
    expect(replyWaste('mcp__console__request', r('error: options are only for kind question'))).toBe('consoleError');
    expect(replyWaste('mcp__console__finish', r('<tool_use_error>InputValidationError: bad</tool_use_error>'))).toBe('slip');
    expect(replyWaste('Edit', r('<tool_use_error>File has not been read yet</tool_use_error>'))).toBe('slip');
    expect(replyWaste('Bash', r('error: not found'))).toBeNull();
    expect(replyWaste('mcp__console__finish', r('ok: you are finished.'))).toBeNull();
    expect(replyWaste('mcp__console__finish', undefined)).toBeNull();
  });
});

/** A run in the shape the console produces: prefix call, work, a refused finish, a repeat, a finish, a closing line. */
function sampleLog(): Log {
  return new Log()
    .message('Build a site and ask me about the look')
    // 0: milestones + request together, the first call of the session (prefix 6,000 written, 100 read)
    .call({ write: 6000, read: 100, output: 500 }, [tool('t1', 'mcp__console__milestones', { set: ['a', 'b'] }), tool('t2', 'mcp__console__request', { title: 'Look?' })])
    .result('t1', 'ok 0/2, open: a; b')
    .result('t2', 'ok abc')
    // 1: waiting line after a request? No: a work call writing a file (output 3,000 tokens)
    .call({ write: 800, read: 6100, output: 3000 }, [text('Building.'), tool('t3', 'Write', { file_path: 'index.html' })])
    .result('t3', 'File created')
    .message('[console] Your question "Look?" was answered: teal')
    // 2: console + work in one call (milestones tick next to a Write); the write of call 1's output (3,000) is billed here
    .call({ write: 3300, read: 6900, output: 400 }, [tool('t4', 'mcp__console__milestones', { completed: 1 }), tool('t5', 'Write', { file_path: 'app.js' })])
    .result('t4', 'ok 1/2')
    .result('t5', 'File created')
    // 3: finish too early: refused
    .call({ write: 500, read: 10200, output: 120 }, [tool('t6', 'mcp__console__finish', { outcome: 'done' })])
    .result('t6', 'error: you cannot finish yet: 1 milestone still open ("b")')
    // 4: the same milestones call again: a repeat
    .call({ write: 200, read: 10700, output: 60 }, [tool('t7', 'mcp__console__milestones', { completed: 1 })])
    .result('t7', 'ok 1/2')
    // 5: finish accepted
    .call({ write: 100, read: 10900, output: 300 }, [tool('t8', 'mcp__console__finish', { outcome: 'done' })])
    .result('t8', 'ok: you are finished. Reply with one short closing line.')
    // 6: the closing line (tiny, after finish)
    .call({ write: 350, read: 11000, output: 80 }, [text('The site is ready.')]);
}

describe('accountAgent', () => {
  const log = parseCliLog(sampleLog().text());
  const turnsUsage = log.turns.reduce((u, t) => addUsage(u, t.usage), zeroUsage());
  const acc = accountAgent(meta({ costUsd: 0.05 }), log);

  it('sums the API calls and scales the USD to the CLI cost', () => {
    expect(acc.apiTurns).toBe(7);
    expect(acc.usage).toEqual(turnsUsage);
    expect(acc.usd).toBe(0.05);
    expect(acc.source).toBe('cli-log');
    expect(acc.firstCall).toEqual({ input: 2, cacheWrite: 6000, cacheRead: 100, output: 500 });
  });

  it('partitions usage and USD: prefix + console + tiny + work = the agent total', () => {
    const parts = [acc.prefix, acc.consoleTurns, tinyBucket(acc), acc.work];
    const usage = parts.reduce((u, b) => addUsage(u, b.usage), zeroUsage());
    expect(usage).toEqual(acc.usage);
    expect(parts.reduce((s, b) => s + b.usd, 0)).toBeCloseTo(0.05, 9);
    expect(acc.prefix.turns).toBe(1);
    expect(acc.prefix.usage).toEqual({ input: 2, cacheWrite: 6000, cacheRead: 100, output: 0 });
  });

  it('counts console calls per tool, with the solo turns they sit in', () => {
    expect(consoleCalls(acc)).toBe(6);
    expect(acc.consoleTools.milestones).toMatchObject({ calls: 3, turns: 3, soloTurns: 2 }); // call 0 and call 4 are console-only; call 2 mixes a Write
    expect(acc.consoleTools.request).toMatchObject({ calls: 1, turns: 1, soloTurns: 1 });
    expect(acc.consoleTools.finish).toMatchObject({ calls: 2, turns: 2, soloTurns: 2, errors: 1 });
    expect(acc.consoleTurns.turns).toBe(5);
    expect(acc.consoleSolo.turns).toBe(4);
    expect(acc.consoleTools.finish?.replyChars).toBe('ok: you are finished. Reply with one short closing line.'.length + 'error: you cannot finish yet: 1 milestone still open ("b")'.length);
  });

  it('a call owns the cache write of what it added (billed on the next call)', () => {
    // call 1 wrote 3,000 tokens of output; call 2 paid 3,300 to cache them: the Write turn (work) owns that write
    expect(acc.work.turns).toBe(1);
    expect(acc.work.usage.output).toBe(3000);
    expect(acc.work.usage.cacheWrite).toBe(3300);
    expect(acc.work.usage.cacheRead).toBe(6100);
  });

  it('finds the tiny closing turn, the waste calls and the repeat', () => {
    expect(acc.tiny.closing.turns).toBe(1);
    expect(acc.tiny.waiting.turns + acc.tiny.other.turns).toBe(0);
    expect(acc.wasteCalls).toEqual({ refusedFinish: 1, consoleError: 0, slip: 0, resent: 1 });
    expect(wasteCallCount(acc)).toBe(2);
    expect(acc.waste.turns).toBe(2); // the refused finish and the repeated milestones call are each a whole waste turn
  });

  it('flags big cache writes with their cause and does not flag the first call', () => {
    expect(acc.cache.bigWrites.turns).toBe(1); // call 2 wrote 3,300 (> 2,000)
    expect(acc.cache.bigWriteCauses).toEqual({ ownOutput: 1, toolResult: 0, message: 0, other: 0 });
    expect(acc.cache.misses.turns).toBe(0);
    expect(cacheReadShare(acc.usage)).toBeGreaterThan(0.8);
  });

  it('counts the injected messages with the calls that read them', () => {
    expect(acc.notices.console).toMatchObject({ count: 1, maxChars: '[console] Your question "Look?" was answered: teal'.length, capped: 0 });
    expect(acc.notices.user.count).toBe(1);
    expect(acc.notices.console.carriedReadTokens).toBe(Math.ceil(acc.notices.console.chars / 4) * 5); // arrived before call 2 of 0..6
  });

  it('detects a cache miss: the read falls far below what the last call had cached', () => {
    const miss = parseCliLog(new Log().call({ write: 5000, output: 10 }, [tool('a', 'Write')]).result('a', 'ok').call({ write: 5000, read: 100, output: 10 }, [text('x')]).text());
    const a = accountAgent(meta(), miss);
    expect(a.cache.misses.turns).toBe(1);
    expect(a.cache.bigWrites.turns).toBe(1);
  });

  it('a second session starts again with a prefix and is not a miss', () => {
    const two = parseCliLog(new Log('s1').call({ write: 6000, output: 10 }, [text('a')]).text() + new Log('s2').call({ write: 6000, output: 10 }, [text('b')]).text());
    const a = accountAgent(meta(), two);
    expect(a.prefix.turns).toBe(2);
    expect(a.cache.misses.turns).toBe(0);
    expect(a.cache.bigWrites.turns).toBe(0);
  });

  it('without a stored CLI cost the USD is the list-price estimate', () => {
    const a = accountAgent(meta(), log);
    expect(a.costUsd).toBeNull();
    expect(a.usd).toBeCloseTo(listUsd('claude-sonnet-5-5', turnsUsage), 9);
  });

  it('malformed tool input is a slip and counts as a whole waste turn', () => {
    const l = parseCliLog(new Log().call({ write: 100, output: 20 }, [tool('x', 'mcp__console__finish', {})]).result('x', '<tool_use_error>InputValidationError: bad</tool_use_error>', true).text());
    const a = accountAgent(meta(), l);
    expect(a.wasteCalls.slip).toBe(1);
    expect(a.waste.turns).toBe(1);
  });

  it('a waiting line after spawn or request is tiny/waiting; a long answer is not tiny', () => {
    const l = parseCliLog(
      new Log()
        .call({ write: 100, output: 40 }, [tool('s', 'mcp__console__spawn', { name: 'w' })])
        .result('s', 'Started w.')
        .call({ write: 10, read: 100, output: 20 }, [text('Waiting for the worker.')])
        .call({ write: 10, read: 120, output: 400 }, [text('A long final answer. '.repeat(30))])
        .text(),
    );
    const a = accountAgent(meta(), l);
    expect(a.tiny.waiting.turns).toBe(1);
    expect(a.tiny.closing.turns + a.tiny.other.turns).toBe(0);
    expect(a.work.turns).toBe(1);
  });
});

describe('accountFromTranscript', () => {
  it('gives totals and call counts without turn buckets', () => {
    const tx = new Tx()
      .user(0, 'Build it')
      .tool(1, 'mcp__console__milestones', { set: ['a'] }, { text: 'ok 0/1' })
      .tool(2, 'mcp__console__finish', { outcome: 'x' }, { text: 'error: you cannot finish yet: 1 milestone still open ("a")' })
      .user(3, '[result from w]\nhello')
      .turnEnd(4, 'done');
    const a = accountFromTranscript(meta(), tx.items);
    expect(a.source).toBe('transcript');
    expect(a.usage).toEqual({ input: 1, cacheWrite: 0, cacheRead: 0, output: 1 });
    expect(a.cliTurns).toBe(1);
    expect(a.apiTurns).toBe(3);
    expect(a.consoleTools.milestones?.calls).toBe(1);
    expect(a.consoleTools.finish).toMatchObject({ calls: 1, errors: 1 });
    expect(a.notices.result.count).toBe(1);
    expect(a.notices.user.count).toBe(1);
    expect(a.consoleTurns.turns).toBe(0);
  });
});

describe('sumAccounts and accountRun', () => {
  const orch = accountAgent(meta({ costUsd: 0.05 }), parseCliLog(sampleLog().text()));
  const worker = accountAgent(
    meta({ agentId: 'w1', name: 'html-worker', role: 'subagent', model: 'claude-haiku-5-5', costUsd: 0.02 }),
    parseCliLog(new Log('w').call({ write: 1800, read: 4800, output: 900 }, [tool('x', 'Write')]).result('x', 'ok').call({ write: 950, read: 6600, output: 40 }, [text('done')]).text()),
  );

  it('adds counters and keeps maxima as maxima', () => {
    const total = sumAccounts([orch, worker], 'all');
    expect(total.usage).toEqual(addUsage(orch.usage, worker.usage));
    expect(total.usd).toBeCloseTo(0.07, 9);
    expect(total.costUsd).toBeCloseTo(0.07, 9);
    expect(total.apiTurns).toBe(9);
    expect(consoleCalls(total)).toBe(consoleCalls(orch));
    expect(total.prefix.turns).toBe(2);
    expect(total.notices.console.maxChars).toBe(orch.notices.console.maxChars);
    expect(totalUsage(total.firstCall)).toBe(totalUsage(orch.firstCall) + totalUsage(worker.firstCall));
  });

  it('splits a run into orchestrator, subagents and peers', () => {
    const run = accountRun({ dir: 'tip/sonnet-1', scenario: 'tip', model: 'claude-sonnet-5-5' }, [orch, worker]);
    expect(run.orchestrator.apiTurns).toBe(7);
    expect(run.subagents.apiTurns).toBe(2);
    expect(run.peers.apiTurns).toBe(0);
    expect(run.total.usd).toBeCloseTo(run.orchestrator.usd + run.subagents.usd, 9);
    expect(run.subagents.consoleTurns.turns).toBe(0);
  });

  it('turnEndUsage survives only when every agent has it', () => {
    const a: AgentAccount = { ...orch, turnEndUsage: { input: 1, cacheWrite: 2, cacheRead: 3, output: 4 } };
    expect(sumAccounts([a, a], 'x').turnEndUsage).toEqual({ input: 2, cacheWrite: 4, cacheRead: 6, output: 8 });
    expect(sumAccounts([a, { ...worker, turnEndUsage: null }], 'x').turnEndUsage).toBeNull();
  });
});

describe('cache writes priced by TTL', () => {
  const S = 'claude-sonnet-5-5'; // input $2/M: 5m write $2.5/M, 1h write $4/M
  it('listUsd prices the 5m and 1h parts at 1.25x and 2x input, the rest at the table or the given fallback', () => {
    expect(listUsd(S, { input: 0, cacheWrite: 1e6, cacheWrite5m: 1e6, cacheWrite1h: 0, cacheRead: 0, output: 0 })).toBeCloseTo(2.5, 9);
    expect(listUsd(S, { input: 0, cacheWrite: 1e6, cacheWrite5m: 0, cacheWrite1h: 1e6, cacheRead: 0, output: 0 })).toBeCloseTo(4, 9);
    expect(listUsd(S, { input: 0, cacheWrite: 3e6, cacheWrite5m: 1e6, cacheWrite1h: 1e6, cacheRead: 0, output: 0 })).toBeCloseTo(2.5 + 4 + 4, 9);
    expect(listUsd(S, { input: 0, cacheWrite: 1e6, cacheRead: 0, output: 0 }, '5m')).toBeCloseTo(2.5, 9);
    expect(listUsd(S, { input: 0, cacheWrite: 1e6, cacheRead: 0, output: 0 })).toBeCloseTo(4, 9);
  });

  it('parseCliLog reads the breakdown, slimming keeps it, and addUsage sums it', () => {
    const raw = new Log().call({ write: 900, w5: 900, output: 5 }, [tool('a', 'Write')]).delta().result('a', 'ok').call({ write: 300, w1: 300, read: 900, output: 5 }, [text('x')]).text();
    const p = parseCliLog(raw);
    expect(p.turns[0]?.usage).toEqual({ input: 2, cacheWrite: 900, cacheWrite5m: 900, cacheWrite1h: 0, cacheRead: 0, output: 5 });
    expect(p.turns[1]?.usage).toMatchObject({ cacheWrite: 300, cacheWrite5m: 0, cacheWrite1h: 300 });
    const slim = slimCliLog(raw);
    expect(slim).toContain('"ephemeral_5m_input_tokens":900');
    expect(parseCliLog(slim).turns).toEqual(p.turns);
    const sum = p.turns.reduce((u, t) => addUsage(u, t.usage), zeroUsage());
    expect(sum).toMatchObject({ cacheWrite: 1200, cacheWrite5m: 900, cacheWrite1h: 300 });
  });

  /** One output-only call, then one that writes 1M tokens to the cache: the first call owns the write (see accountAgent). */
  const writeLog = (ttl: { w5?: number; w1?: number }): string =>
    new Log().call({ input: 0, output: 1e6 }, [tool('a', 'Write')]).result('a', 'ok').call({ input: 0, write: 1e6, ...ttl, output: 0 }, [text('x')]).text();
  const workUsd = (role: AgentMeta['role'], log: string): { work: number; total: number } => {
    const a = accountAgent(meta({ role, costUsd: 1 }), parseCliLog(log));
    const parts = [a.prefix, a.consoleTurns, tinyBucket(a), a.work];
    return { work: a.work.usd, total: parts.reduce((s, b) => s + b.usd, 0) };
  };

  it('a call with the breakdown is priced at its own TTL whatever the role', () => {
    // output $10 + 5m write $2.5 (scaled to $1): the work call holds both, the prefix call holds nothing (no input, no write)
    const a = accountAgent(meta({ role: 'orchestrator', costUsd: 1 }), parseCliLog(writeLog({ w5: 1e6 })));
    expect(a.work.usage).toMatchObject({ output: 1e6, cacheWrite: 1e6, cacheWrite5m: 1e6 });
    expect(listUsd(S, a.work.usage)).toBeCloseTo(12.5, 9);
    const b = accountAgent(meta({ role: 'subagent', costUsd: 1 }), parseCliLog(writeLog({ w1: 1e6 })));
    expect(listUsd(S, b.work.usage, '5m')).toBeCloseTo(14, 9);
  });

  it('without the breakdown a worker log uses the 5m rate and an orchestrator log the 1h rate', () => {
    const noTtl = writeLog({});
    // the closing tiny call has no output and no next write: all USD sits in the work call either way, so compare the unscaled list prices
    const worker = accountAgent(meta({ role: 'subagent' }), parseCliLog(noTtl));
    const orch = accountAgent(meta({ role: 'orchestrator' }), parseCliLog(noTtl));
    expect(worker.usd).toBeCloseTo(10 + 2.5, 9);
    expect(orch.usd).toBeCloseTo(10 + 4, 9);
    expect(worker.work.usd).toBeCloseTo(12.5, 9);
  });

  it('the split moves with the TTL, the buckets still add up to the agent total, and the agents to the run total', () => {
    // three calls: the middle one's output and the write it caused belong to it; its split between output and write follows the TTL
    const log = (ttl: { w5?: number; w1?: number }): string =>
      new Log()
        .call({ write: 5000, ...ttl, output: 100 }, [tool('a', 'Write')])
        .result('a', 'ok')
        .call({ write: 2000, ...(ttl.w5 !== undefined ? { w5: 2000 } : ttl.w1 !== undefined ? { w1: 2000 } : {}), read: 5000, output: 4000 }, [tool('b', 'Write')])
        .result('b', 'ok')
        .call({ write: 4100, ...(ttl.w5 !== undefined ? { w5: 4100 } : ttl.w1 !== undefined ? { w1: 4100 } : {}), read: 7000, output: 60 }, [text('done')])
        .text();
    const w5 = workUsd('subagent', log({ w5: 5000 }));
    const w1 = workUsd('subagent', log({ w1: 5000 }));
    const fb = workUsd('subagent', log({}));
    for (const r of [w5, w1, fb]) expect(r.total).toBeCloseTo(1, 9);
    expect(w5.work).toBeCloseTo(fb.work, 9); // the worker fallback is the 5m rate
    expect(w1.work).not.toBeCloseTo(w5.work, 3);
    const accs = [accountAgent(meta({ role: 'subagent', costUsd: 0.3 }), parseCliLog(log({ w5: 5000 }))), accountAgent(meta({ agentId: 'o', costUsd: 0.7 }), parseCliLog(log({ w1: 5000 })))];
    for (const a of accs) expect([a.prefix, a.consoleTurns, tinyBucket(a), a.work].reduce((s, b) => s + b.usd, 0)).toBeCloseTo(a.usd, 9);
    const run = accountRun({ dir: 'x/sonnet-1', scenario: 'x', model: S }, accs);
    expect(run.total.usd).toBeCloseTo(1, 9);
    expect(run.total.usage.cacheWrite5m).toBe(11100);
    expect(run.total.usage.cacheWrite1h).toBe(11100);
  });
});

describe('wakeTurnTokens and advisorUsage (cycle 2 T-A)', () => {
  const u = (cacheWrite: number): Usage => ({ input: 1, cacheWrite, cacheRead: 0, output: 1 });
  const at = (min: number): string => new Date(Date.UTC(2026, 10, 8, 12, min)).toISOString();
  it('counts the cache write of calls that follow a gap of 5 minutes or more in the same session', () => {
    const turns = [
      { ts: at(0), session: 0, usage: u(1000) },
      { ts: at(1), session: 0, usage: u(50) },
      { ts: at(7), session: 0, usage: u(400) },
      { ts: at(12), session: 0, usage: u(300) },
      { ts: at(40), session: 1, usage: u(9000) },
    ];
    expect(wakeTurnTokens(turns)).toBe(700);
    expect(wakeTurnTokens([{ ts: null, session: 0, usage: u(5) }, { ts: at(30), session: 0, usage: u(5) }])).toBe(0);
  });
  it('advisor usage is every other model in the last result of each process', () => {
    const results = [
      { session: 0, byModel: { main: u(10), opus: { input: 100, cacheWrite: 0, cacheRead: 0, output: 5 } } },
      { session: 0, byModel: { main: u(20), opus: { input: 300, cacheWrite: 0, cacheRead: 0, output: 9 } } },
    ];
    expect(advisorUsage(results, 'main')).toEqual({ input: 300, cacheWrite: 0, cacheRead: 0, output: 9 });
    expect(advisorUsage([{ session: 0, byModel: { main: u(1) } }], 'main')).toEqual(zeroUsage());
  });
});
