import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { cleanEnv } from '../agent/launch.js';

/**
 * The gate (setting gate; docs/next-steps/cycle2-structures.md row 1): a shell command run by the console itself, so a worker's
 * "done" is checked by something other than the worker. Pure parts (tail, formatting) are separate from the process part.
 */

export const GATE_TIMEOUT_MS = 60_000;
export const GATE_TAIL_LINES = 20;
const MAX_LINE = 300;
/** Output kept in memory per run; the rest is dropped (the tail is what matters). */
const MAX_CAPTURE = 256 * 1024;

export interface GateResult {
  /** null when the command timed out or could not start. */
  exitCode: number | null;
  /** At most GATE_TAIL_LINES lines: the lines containing ERROR first, then the last lines. */
  tail: string;
  timedOut: boolean;
  /** Which shell ran the command: 'sh' (a POSIX shell) or 'cmd'. Absent for results built by hand. */
  shell?: 'sh' | 'cmd';
}

/** The last `max` non-empty lines of `output`, except that lines containing "error" (any case) come first. Original order inside both groups. */
export function gateTail(output: string, max = GATE_TAIL_LINES): string {
  const lines = output
    .split(/\r?\n/)
    .map((l) => l.replace(/\x1b\[[0-9;]*m/g, '').trimEnd())
    .filter((l) => l.trim() !== '')
    .map((l) => (l.length > MAX_LINE ? `${l.slice(0, MAX_LINE - 1)}…` : l));
  const isError = (l: string): boolean => /error/i.test(l);
  const errors = lines.filter(isError).slice(0, max);
  const others = lines.filter((l) => !isError(l));
  const room = Math.max(0, max - errors.length);
  return [...errors, ...(room > 0 ? others.slice(-room) : [])].join('\n');
}

/**
 * A POSIX shell for the gate on Windows: sh.exe from PATH, else Git for Windows' sh.exe. Null when there is none.
 * (Off Windows plain `sh` is always used.)
 */
export function findPosixShell(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = fs.existsSync): string | null {
  const dirs = (env.PATH ?? env.Path ?? '').split(';').filter((d) => d !== '');
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432, 'C:\\Program Files'].filter((d): d is string => Boolean(d));
  const candidates = [
    ...dirs.map((d) => path.win32.join(d, 'sh.exe')),
    ...roots.flatMap((r) => [path.win32.join(r, 'Git', 'bin', 'sh.exe'), path.win32.join(r, 'Git', 'usr', 'bin', 'sh.exe')]),
  ];
  return candidates.find((c) => exists(c)) ?? null;
}

let cachedShell: string | null | undefined;

/**
 * The process to run a shell command line without the CLAUDE and ANTHROPIC variables: `sh -c` when a POSIX shell exists (always
 * off Windows), else cmd.exe. `sh` is the shell path found on Windows (null: none, use cmd.exe; undefined: look it up).
 */
export function shellInvocation(
  cmd: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  sh: string | null | undefined = undefined,
): { file: string; args: string[]; verbatim: boolean; shell: 'sh' | 'cmd' } {
  if (platform === 'win32') {
    const found = sh === undefined ? (cachedShell ??= findPosixShell(env)) : sh;
    if (found) return { file: found, args: ['-c', cmd], verbatim: false, shell: 'sh' };
    return { file: env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${cmd}"`], verbatim: true, shell: 'cmd' };
  }
  return { file: 'sh', args: ['-c', cmd], verbatim: false, shell: 'sh' };
}

function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true }).on('error', () => undefined);
    else process.kill(-pid, 'SIGKILL');
  } catch {
    // already gone
  }
}

/**
 * Runs `cmd` in `cwd` through a shell (the command is a command line: pipes, quotes and `&&` must work) with the CLAUDE and
 * ANTHROPIC* variables stripped from the environment. Never rejects.
 */
export function runGate(cmd: string, cwd: string, options: { timeoutMs?: number } = {}): Promise<GateResult> {
  const timeoutMs = options.timeoutMs ?? GATE_TIMEOUT_MS;
  return new Promise((resolve) => {
    const sh = shellInvocation(cmd);
    let captured = '';
    let timedOut = false;
    let settled = false;
    const done = (exitCode: number | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode, tail: gateTail(captured), timedOut, shell: sh.shell });
    };
    let child;
    try {
      child = spawn(sh.file, sh.args, { cwd, env: cleanEnv(process.env), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, windowsVerbatimArguments: sh.verbatim, detached: process.platform !== 'win32' });
    } catch (err) {
      captured = `could not start: ${err instanceof Error ? err.message : String(err)}`;
      resolve({ exitCode: null, tail: gateTail(captured), timedOut: false, shell: sh.shell });
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
      // The tree is being killed; do not wait for pipes that a grandchild may keep open.
      setTimeout(() => done(null), 500).unref();
    }, timeoutMs);
    const take = (chunk: Buffer): void => {
      if (captured.length < MAX_CAPTURE) captured += chunk.toString('utf8');
      else captured = captured.slice(-MAX_CAPTURE / 2) + chunk.toString('utf8');
    };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    child.on('error', (err) => {
      captured += `\ncould not start: ${err.message}`;
      done(null);
    });
    child.on('close', (code) => done(timedOut ? null : code ?? null));
  });
}

/** "gate: <cmd> exit 1" with the tail underneath when it failed ("gate: <cmd> timed out after 60s"). A green gate is one line. */
export function formatGate(cmd: string, r: GateResult, timeoutMs = GATE_TIMEOUT_MS): string {
  const via = r.shell && gateFailed(r) ? ` (${r.shell})` : '';
  const head = r.timedOut ? `gate: ${cmd} timed out after ${Math.round(timeoutMs / 1000)}s${via}` : `gate: ${cmd} exit ${r.exitCode ?? 'n/a'}${via}`;
  return r.exitCode === 0 || r.tail === '' ? head : `${head}\n${r.tail}`;
}

export const gateFailed = (r: GateResult): boolean => r.timedOut || r.exitCode !== 0;
