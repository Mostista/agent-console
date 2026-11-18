import { spawn } from 'node:child_process';
import path from 'node:path';
import type { PageCheck } from '@console/shared';
import { oneLine } from '../text.js';

/**
 * The console opens a changed page itself at `deliver` (docs/ARCHITECTURE.md, guarantee 13): it runs the agents' own check helper
 * (server/hooks/console-check.mjs) on the file and reads the one JSON line it prints.
 */

export interface PageCheckResult {
  ok: boolean;
  mode: PageCheck['mode'];
  errors: string[];
  found: number;
}

/** How long one page check may take before the helper is killed. */
export const PAGE_CHECK_LIMIT_MS = 60_000;
/** Error lines kept per page, and how long each may be. */
const MAX_ERRORS = 5;
const MAX_ERROR_CHARS = 200;
const MODES: ReadonlySet<string> = new Set<PageCheck['mode']>(['playwright', 'syntax-only', 'none']);
const NO_RESULT: PageCheckResult = { ok: false, mode: 'none', errors: ['the check printed no result'], found: 1 };

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function clipLine(s: string): string {
  const line = oneLine(s);
  return line.length > MAX_ERROR_CHARS ? `${line.slice(0, MAX_ERROR_CHARS - 1)}…` : line;
}

/** Pure: the helper's stdout (its last non-empty line is one JSON object) → the result. */
export function parseCheckOutput(stdout: string): PageCheckResult {
  const last = stdout.split('\n').map((l) => l.trim()).filter((l) => l !== '').pop();
  if (last === undefined) return NO_RESULT;
  let o: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(last);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return NO_RESULT;
    o = parsed as Record<string, unknown>;
  } catch {
    return NO_RESULT;
  }
  if (typeof o.mode !== 'string' || !MODES.has(o.mode)) return NO_RESULT;
  const ok = o.ok === true;
  // The syntax-only check reports its findings as syntaxErrors and missing script files.
  const found = [
    ...strings(o.consoleErrors),
    ...strings(o.pageErrors),
    ...strings(o.syntaxErrors),
    ...strings(o.missing).map((m) => `missing script ${m}`),
    ...(typeof o.error === 'string' && o.error.trim() !== '' ? [o.error] : []),
  ]
    .map(clipLine)
    .filter((e) => e !== '');
  if (!ok && found.length === 0) found.push('the check failed without saying why');
  return { ok, mode: o.mode as PageCheck['mode'], errors: found.slice(0, MAX_ERRORS), found: found.length };
}

/** Runs `node <helper> <file>` (no shell, cwd = the file's folder, the file by its base name), PAGE_CHECK_LIMIT_MS at most. Never rejects. */
export function runPageCheck(helper: string, file: string, limitMs: number = PAGE_CHECK_LIMIT_MS): Promise<PageCheckResult> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (r: PageCheckResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };
    let stdout = '';
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(process.execPath, [helper, path.basename(file)], { cwd: path.dirname(file), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (err) {
      resolve({ ok: false, mode: 'none', errors: [clipLine(`the check could not start: ${err instanceof Error ? err.message : String(err)}`)], found: 1 });
      return;
    }
    const timedOut: PageCheckResult = { ok: false, mode: 'none', errors: [`the check timed out after ${limitMs / 1000} s`], found: 1 };
    let killed = false;
    // On the limit the helper is killed and the answer given once it has exited (its folder is free again), or 5 s later at most.
    const timer = setTimeout(() => {
      killed = true;
      child.kill();
      setTimeout(() => done(timedOut), 5000).unref();
    }, limitMs);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => {
      stdout += d;
    });
    child.on('error', (err) => done(killed ? timedOut : { ok: false, mode: 'none', errors: [clipLine(`the check could not start: ${err.message}`)], found: 1 }));
    child.on('close', () => done(killed ? timedOut : parseCheckOutput(stdout)));
  });
}
