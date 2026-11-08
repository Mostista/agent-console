import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LineBuffer, AgentProcess, type ProcessExit, type ProcessStatus } from './process.js';
import type { ParseOutput } from './parser.js';

const FAKE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'test', 'fake-claude.mjs');

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-proc-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

interface Harness {
  proc: AgentProcess;
  statuses: ProcessStatus[];
  outputs: ParseOutput[];
  exit: Promise<ProcessExit>;
  logFile: string;
}

function start(extraArgs: string[] = []): Harness {
  const statuses: ProcessStatus[] = [];
  const outputs: ParseOutput[] = [];
  let resolveExit!: (e: ProcessExit) => void;
  const exit = new Promise<ProcessExit>((r) => (resolveExit = r));
  const logFile = path.join(dir, 'logs', 'a1', 's1.jsonl');
  const proc = new AgentProcess({
    launch: {
      file: process.execPath,
      args: [FAKE, '--session-id', 's1', '--model', 'claude-fake', ...extraArgs],
      env: { PATH: process.env.PATH ?? '' },
      cwd: dir,
    },
    logFile,
    handlers: {
      onOutput: (o) => outputs.push(o),
      onStatus: (s) => statuses.push(s),
      onExit: resolveExit,
    },
  });
  return { proc, statuses, outputs, exit, logFile };
}

async function until(cond: () => boolean, ms = 5000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('AgentProcess: messages injected into a running turn', () => {
  it('stays working until the result that answers both, then goes back to waiting', async () => {
    const h = start();
    h.proc.send('merge');
    // Wait for the fake to report the turn has started (its first output); it keeps that turn open until the next message.
    await until(() => h.outputs.length > 0);
    expect(h.outputs.some((o) => o.turnEnded)).toBe(false);
    h.proc.send('second'); // arrives mid-turn: the CLI injects it, so only ONE result follows
    await until(() => h.statuses.at(-1) === 'waiting' && h.outputs.some((o) => o.turnEnded));
    expect(h.outputs.filter((o) => o.turnEnded)).toHaveLength(1);
    const texts = h.outputs.flatMap((o) => o.items).flatMap((i) => (i.kind === 'assistant_text' ? [i.text] : []));
    expect(texts).toEqual(['echo: merge+second']); // the one answer covers both messages
    expect(h.proc.status).toBe('waiting');
    await h.proc.stop();
    const exit = await h.exit;
    expect(exit.requested).toBe(true);
    expect(h.proc.status).toBe('stopped'); // not "error": no turn was left unanswered
  });

  it('a queued second message (its own turn) keeps the process working until that second result', async () => {
    const h = start();
    h.proc.send('slow');
    h.proc.send('slow');
    await until(() => h.statuses.at(-1) === 'waiting');
    expect(h.outputs.filter((o) => o.turnEnded)).toHaveLength(2); // not "waiting" after the first result
    await h.proc.stop();
  });
});

describe('LineBuffer', () => {
  it('reassembles lines split across chunks, including multi-byte characters', () => {
    const lb = new LineBuffer();
    const bytes = Buffer.from('{"a":"é"}\n{"b":2}\npartial', 'utf8');
    const cut = bytes.indexOf(0xc3) + 1; // split inside the two-byte é
    expect(lb.push(bytes.subarray(0, cut))).toEqual([]);
    expect(lb.push(bytes.subarray(cut))).toEqual(['{"a":"é"}', '{"b":2}']);
    expect(lb.end()).toEqual(['partial']);
  });

  it('strips CRLF', () => {
    expect(new LineBuffer().push(Buffer.from('a\r\nb\r\n'))).toEqual(['a', 'b']);
  });
});

describe('AgentProcess', () => {
  it('goes starting -> working -> waiting across a turn, queues a mid-turn message, and logs raw stdout', async () => {
    const h = start();
    expect(h.proc.status).toBe('starting');
    h.proc.send('slow');
    h.proc.send('second'); // sent mid-turn: queued by the CLI
    await until(() => h.outputs.filter((o) => o.turnEnded).length === 2);
    expect(h.statuses).toEqual(['working', 'waiting']); // one working span covers both queued turns
    expect(h.proc.status).toBe('waiting');
    const texts = h.outputs.flatMap((o) => o.items).filter((i) => i.kind === 'assistant_text');
    expect(texts.map((t) => (t.kind === 'assistant_text' ? t.text : ''))).toEqual(['echo: slow', 'echo: second']);

    const exit = await h.proc.stop();
    expect(exit.requested).toBe(true);
    expect(h.proc.status).toBe('stopped');

    const lines = fs.readFileSync(h.logFile, 'utf8').trim().split('\n');
    expect(lines.length).toBeGreaterThan(6);
    expect(JSON.parse(lines[0] ?? '{}').subtype).toBe('init');
  });

  it('ignores the harmless unrecognized_model stderr line', async () => {
    const h = start();
    h.proc.send('hi');
    await until(() => h.outputs.some((o) => o.turnEnded));
    await h.proc.stop();
    const stderrLog = path.join(dir, 'logs', 'a1', 's1.stderr.log');
    expect(fs.readFileSync(stderrLog, 'utf8')).toBe('');
  });

  it('survives non-JSON stdout lines', async () => {
    const h = start();
    h.proc.send('garbage');
    await until(() => h.outputs.some((o) => o.turnEnded));
    expect(h.outputs.some((o) => o.skipped)).toBe(true);
    expect(h.proc.parser.skippedLines).toBe(1);
    await h.proc.stop();
  });

  it('reports a crash as error with the stderr tail', async () => {
    const h = start();
    h.proc.send('crash');
    const exit = await h.exit;
    expect(exit.code).toBe(3);
    expect(exit.requested).toBe(false);
    expect(exit.stderrTail).toContain('simulated crash');
    expect(exit.stderrTail).not.toContain('unrecognized_model');
    expect(h.proc.status).toBe('error');
    expect(h.statuses[h.statuses.length - 1]).toBe('error');
    expect(() => h.proc.send('again')).toThrow(/not running/);
  });

  it('kills a process that ignores stdin close after the grace period', async () => {
    const h = start();
    h.proc.send('hang');
    await until(() => h.proc.status === 'working');
    const t0 = Date.now();
    const exit = await h.proc.stop(300);
    expect(exit.requested).toBe(true);
    expect(Date.now() - t0).toBeLessThan(4000);
    expect(h.proc.status).toBe('stopped');
    expect(h.proc.alive).toBe(false);
  });

  it('reports a missing executable as an error instead of hanging', async () => {
    const statuses: ProcessStatus[] = [];
    const proc = new AgentProcess({
      launch: { file: path.join(dir, 'does-not-exist.exe'), args: [], env: {}, cwd: dir },
      logFile: path.join(dir, 'l.jsonl'),
      handlers: { onOutput: () => undefined, onStatus: (s) => statuses.push(s), onExit: () => undefined },
    });
    await until(() => !proc.alive);
    expect(proc.status).toBe('error');
  });
});

describe('LineBuffer cursor', () => {
  it('splits many lines in one chunk and keeps the partial tail across chunks', () => {
    const lb = new LineBuffer();
    expect(lb.push(Buffer.from('a\nb\nc'))).toEqual(['a', 'b']);
    expect(lb.push(Buffer.from('d\n\ne\nf'))).toEqual(['cd', '', 'e']);
    expect(lb.push(Buffer.from('\n'))).toEqual(['f']);
    expect(lb.end()).toEqual([]);
  });

  it('one huge line without a newline arrives intact, however it is cut', () => {
    const lb = new LineBuffer();
    const big = 'z'.repeat(300_000);
    for (let i = 0; i < big.length; i += 7000) expect(lb.push(Buffer.from(big.slice(i, i + 7000)))).toEqual([]);
    expect(lb.push(Buffer.from('\nnext\n'))).toEqual([big, 'next']);
  });

  it('handles a CRLF split between chunks and a chunk of only a newline', () => {
    const lb = new LineBuffer();
    expect(lb.push(Buffer.from('x\r'))).toEqual([]);
    expect(lb.push(Buffer.from('\n'))).toEqual(['x']);
    expect(lb.push(Buffer.from('\n'))).toEqual(['']);
  });
});
