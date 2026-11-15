import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { ImageInput } from '@console/shared';
import { buildUserLine } from './input.js';
import type { Launch } from './launch.js';
import { EventParser, type Cumulative, type ParseOutput } from './parser.js';

/** Process-level status. The manager maps it to the agent-level AgentState. */
export type ProcessStatus = 'starting' | 'working' | 'waiting' | 'stopped' | 'error';

export interface ProcessExit {
  code: number | null;
  signal: NodeJS.Signals | null;
  /** True when stop() was called before the exit. */
  requested: boolean;
  stderrTail: string;
}

export interface AgentProcessHandlers {
  /** Called for every stdout line with what the parser made of it (also for skipped lines). */
  onOutput(output: ParseOutput, line: string): void;
  onStatus(status: ProcessStatus, detail: string | null): void;
  onExit(exit: ProcessExit): void;
}

export interface AgentProcessOptions {
  launch: Launch;
  /** Raw stdout lines are appended here (data/logs/<agentId>/<sessionId>.jsonl). Stderr goes next to it as .stderr.log. */
  logFile: string;
  baseline?: Cumulative | null;
  handlers: AgentProcessHandlers;
  /** Injected clock for tests. */
  now?: () => number;
  log?: (message: string) => void;
}

/** How long a tool call may run when its input names no time-out of its own: Bash 2 minutes (the CLI's default), anything else 10 minutes. */
export const DEFAULT_TOOL_MS: { Bash: number; other: number } = { Bash: 120_000, other: 600_000 };
/** Added to every tool call's own time before a silent process counts as stalled. */
export const TOOL_SLACK_MS = 120_000;

/** A tool call that has started and not returned yet. */
interface OpenTool {
  name: string;
  /** One line for "interrupted while <doing>": `Bash: npm test`. */
  label: string;
  /** Until when it may be silent (ms on the process clock). */
  deadline: number;
}

/** "Bash: npm test" / "Edit: src/app.ts" / "Read": what an open tool call is doing, in one short line. */
export function toolLabel(name: string, input: Record<string, unknown>): string {
  const detail = [input.command, input.file_path, input.path, input.pattern, input.url].find((v): v is string => typeof v === 'string' && v.trim() !== '');
  if (detail === undefined) return name;
  const line = detail.replace(/\s+/g, ' ').trim();
  return `${name}: ${line.length > 80 ? `${line.slice(0, 79)}…` : line}`;
}

/** The CLI prints this on stderr for models newer than the CLI itself. Harmless (CLAUDE.md). */
const HARMLESS_STDERR = /\[claude-code:unrecognized_model\]/;
const STDERR_TAIL_LINES = 30;

/** Splits a byte stream into lines. Holds back a trailing partial line until its newline arrives. */
export class LineBuffer {
  private readonly decoder = new StringDecoder('utf8');
  private pending = '';
  /** Where the next newline search starts: everything before it is already known to hold no newline. */
  private scanFrom = 0;

  push(chunk: Buffer): string[] {
    this.pending += this.decoder.write(chunk);
    return this.drain();
  }

  /** Remaining partial line at end of stream, if any. */
  end(): string[] {
    this.pending += this.decoder.end();
    const rest = this.pending;
    this.pending = '';
    this.scanFrom = 0;
    return rest.trim() ? [rest] : [];
  }

  private drain(): string[] {
    // A cursor walks the chunk and the buffer is sliced once at the end, not once per line. A long line without a newline is
    // searched from where the previous chunk stopped, so a huge line is scanned once in total.
    const lines: string[] = [];
    const text = this.pending;
    let start = 0;
    let i: number;
    while ((i = text.indexOf('\n', Math.max(start, this.scanFrom))) !== -1) {
      lines.push(text.slice(start, i).replace(/\r$/, ''));
      start = i + 1;
      this.scanFrom = start;
    }
    this.pending = start === 0 ? text : text.slice(start);
    this.scanFrom = this.pending.length;
    return lines;
  }
}

/**
 * One `claude -p` process in stream-json mode. Lines go through an EventParser; the owner gets parsed
 * output and status changes via handlers.
 *
 * Status: starting (spawned) -> working (from `send` until the matching `result`) -> waiting (between turns)
 * -> stopped | error. `working` is a counter of unanswered sends. A message sent mid-turn is either queued for the next
 * turn (its own `result`) or injected into the running turn after a tool call (one `result` for both). The CLI echoes every
 * user message as a replay when it starts consuming it, so a `result` answers every message echoed since the last `result`.
 */
export class AgentProcess {
  readonly parser: EventParser;
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly handlers: AgentProcessHandlers;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private readonly stdoutLog: fs.WriteStream;
  private readonly stderrLog: fs.WriteStream;
  private readonly stderrTail: string[] = [];
  private currentStatus: ProcessStatus = 'starting';
  private unanswered = 0;
  /** User messages echoed (replayed) since the last result: all of them are answered by the next result. */
  private echoed = 0;
  private stopRequested = false;
  private exited = false;
  private exitPromise: Promise<ProcessExit>;
  /** When the process last printed a line or was sent a message (ms, this.now). */
  private lastEventAt: number;
  /** Tool calls that started and have not returned yet, by tool_use id, in start order. */
  private readonly openTools = new Map<string, OpenTool>();

  constructor(options: AgentProcessOptions) {
    this.handlers = options.handlers;
    this.now = options.now ?? Date.now;
    this.lastEventAt = this.now();
    this.log = options.log ?? (() => undefined);
    this.parser = new EventParser({ baseline: options.baseline ?? null, log: this.log });

    fs.mkdirSync(path.dirname(options.logFile), { recursive: true });
    this.stdoutLog = fs.createWriteStream(options.logFile, { flags: 'a' });
    this.stderrLog = fs.createWriteStream(options.logFile.replace(/\.jsonl$/, '') + '.stderr.log', { flags: 'a' });

    const { file, args, env, cwd } = options.launch;
    // No shell: a shell would drop empty-string arguments such as `--setting-sources ""`.
    this.child = spawn(file, args, { env, cwd, shell: false, windowsHide: true, stdio: 'pipe' });

    const stdout = new LineBuffer();
    this.child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk).forEach((l) => this.handleLine(l)));
    this.child.stdout.on('end', () => stdout.end().forEach((l) => this.handleLine(l)));

    const stderr = new LineBuffer();
    this.child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk).forEach((l) => this.handleStderr(l)));
    this.child.stderr.on('end', () => stderr.end().forEach((l) => this.handleStderr(l)));

    // Writing to a dead child raises EPIPE on stdin; the exit handler reports the real cause.
    this.child.stdin.on('error', (err) => this.log(`stdin error: ${err.message}`));

    this.exitPromise = new Promise<ProcessExit>((resolve) => {
      let spawnFailed = false;
      this.child.on('error', (err) => {
        // spawn failure (ENOENT ...): 'exit' may never fire.
        spawnFailed = true;
        this.stderrTail.push(`spawn failed: ${err.message}`);
        this.finish(resolve, null, null);
      });
      this.child.on('close', (code, signal) => {
        if (!spawnFailed) this.finish(resolve, code, signal);
      });
    });
    this.exitPromise.catch(() => undefined);
  }

  get pid(): number | undefined {
    return this.child.pid;
  }
  get status(): ProcessStatus {
    return this.currentStatus;
  }
  get alive(): boolean {
    return !this.exited;
  }
  /** True while `send` still works: alive and no stop requested. */
  get accepting(): boolean {
    return !this.exited && !this.stopRequested;
  }

  /** Writes one user message. Fine to call mid-turn: the CLI queues it. */
  send(text: string, images?: readonly ImageInput[]): void {
    if (this.exited || this.stopRequested) throw new Error('process is not running');
    const line = buildUserLine(text, images);
    this.child.stdin.write(line);
    this.unanswered++;
    this.lastEventAt = this.now();
    this.setStatus('working');
  }

  /** How long the process has printed nothing (and been sent nothing). */
  idleFor(now: number): number {
    return Math.max(0, now - this.lastEventAt);
  }

  /** True while a tool call that started is still inside its own time (its time-out or the default, plus TOOL_SLACK_MS). */
  hasOpenTool(now: number): boolean {
    for (const t of this.openTools.values()) if (t.deadline > now) return true;
    return false;
  }

  /** What the turn is doing right now, in one line: the latest tool call still open (`Bash: npm test`), else `thinking`. */
  doing(): string {
    const open = [...this.openTools.values()];
    return open.length > 0 ? open[open.length - 1]!.label : 'thinking';
  }

  /** Closes stdin so the CLI exits by itself; kills the process tree if it has not exited after `graceMs`. */
  async stop(graceMs = 3000): Promise<ProcessExit> {
    if (this.exited) return this.exitPromise;
    this.stopRequested = true;
    this.child.stdin.end();
    const timer = setTimeout(() => this.kill(), graceMs);
    try {
      return await this.exitPromise;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Kills the process and its children (taskkill /T on Windows: Bash tool children would otherwise linger). */
  kill(): void {
    if (this.exited) return;
    this.stopRequested = true;
    const pid = this.child.pid;
    if (process.platform === 'win32' && pid !== undefined) {
      const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' });
      killer.on('error', () => this.child.kill());
    } else {
      this.child.kill('SIGKILL');
    }
  }

  private handleLine(line: string): void {
    if (!line.trim()) return;
    this.stdoutLog.write(line + '\n');
    const now = this.now();
    this.lastEventAt = now;
    const output = this.parser.feed(line, now);
    for (const item of output.items) {
      if (item.kind === 'tool_call') {
        const own = item.input.timeout;
        const limit = typeof own === 'number' && own > 0 ? own : item.name === 'Bash' ? DEFAULT_TOOL_MS.Bash : DEFAULT_TOOL_MS.other;
        this.openTools.set(item.toolUseId, { name: item.name, label: toolLabel(item.name, item.input), deadline: now + limit + TOOL_SLACK_MS });
      } else if (item.kind === 'tool_result') {
        this.openTools.delete(item.toolUseId);
      }
    }
    if (output.turnEnded) this.openTools.clear();
    // Output first, status second: the turn_end item is stored before listeners see "waiting".
    this.handlers.onOutput(output, line);
    if (this.currentStatus === 'starting' && this.unanswered === 0) this.setStatus('waiting');
    if (output.items.some((i) => i.kind === 'user_message' && !i.parentToolUseId)) this.echoed++;
    if (output.turnEnded) {
      this.unanswered = Math.max(0, this.unanswered - Math.max(1, this.echoed));
      this.echoed = 0;
      if (this.unanswered === 0) this.setStatus('waiting');
    }
  }

  private handleStderr(line: string): void {
    if (!line.trim() || HARMLESS_STDERR.test(line)) return;
    this.stderrLog.write(line + '\n');
    this.stderrTail.push(line);
    if (this.stderrTail.length > STDERR_TAIL_LINES) this.stderrTail.shift();
  }

  private setStatus(status: ProcessStatus, detail: string | null = null): void {
    if (this.currentStatus === status && detail === null) return;
    this.currentStatus = status;
    this.handlers.onStatus(status, detail);
  }

  private finish(resolve: (exit: ProcessExit) => void, code: number | null, signal: NodeJS.Signals | null): void {
    if (this.exited) return;
    this.exited = true;
    const exit: ProcessExit = {
      code,
      signal,
      requested: this.stopRequested,
      stderrTail: this.stderrTail.join('\n'),
    };
    // A crash is any exit we did not ask for with a failure code, or while a turn was still unanswered.
    const crashed = !exit.requested && (code !== 0 || this.unanswered > 0);
    this.stdoutLog.end();
    this.stderrLog.end();
    this.setStatus(crashed ? 'error' : 'stopped', crashed ? exit.stderrTail || `exited with code ${code ?? signal}` : null);
    this.handlers.onExit(exit);
    resolve(exit);
  }
}
