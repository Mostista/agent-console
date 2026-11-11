import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Board } from '@console/shared';
import { LEAN_ENV, cleanEnv } from '../agent/launch.js';
import { clip, oneLine } from '../text.js';
import { killTree } from './kill-tree.js';

/**
 * The evaluator (setting evaluator = 'firstFinish'; docs/next-steps/cycle2-structures.md row 5, docs/cycle3-plan.md E1): on an
 * orchestrator's first accepted-to-be `finish`, one short `claude -p` process (not a graph agent: no console tools, no MCP config,
 * no transcripts) reads the user's request, the board, the decisions, the file list and the last gate output, looks at the files,
 * and answers JSON `{verdict, misses}`. A `fail` with at least one miss refuses that finish once.
 */

/** Explicit model id, never an alias. */
export const EVALUATOR_MODEL = 'claude-sonnet-5-5';
/** Read-only tools plus Bash to run a cheap check. */
export const EVALUATOR_TOOLS = 'Read,Glob,Grep,Bash';
export const EVALUATOR_MAX_TURNS = 12;
export const EVALUATOR_TIMEOUT_MS = 120_000;
/** After a timeout kill, how long to wait for the process to exit before reporting the timeout anyway (only reached if the kill fails). */
export const EVALUATOR_KILL_FALLBACK_MS = 10_000;
/** The most files the prompt lists. */
export const EVALUATOR_MAX_FILES = 60;

export type EvaluatorVerdict = 'pass' | 'fail' | 'unknown';

export interface EvaluatorMiss {
  requirement: string;
  evidence: string;
}

/** What the evaluator left on the runtime, and what the harness reads. */
export interface EvaluatorOutcome {
  verdict: EvaluatorVerdict;
  misses: EvaluatorMiss[];
  /** From the result JSON's total_cost_usd; 0 when there was none (timeout, crash). */
  costUsd: number;
  durationMs: number;
  /** ok: parsed an answer; timeout, error (could not start, non-zero exit, is_error) or parse (no JSON verdict in the answer): all three accept the finish. */
  status: 'ok' | 'timeout' | 'error' | 'parse';
}

export interface EvaluatorInput {
  /** The user's original request (the orchestrator's first user message). */
  request: string;
  board: Board | null;
  decisions: string[];
  /** The `outcome` text passed to `finish`. */
  outcome: string;
  files: Array<{ path: string; bytes: number }>;
  /** The last gate result the console has for this team (formatGate text), or null. */
  gateOutput: string | null;
}

/** "b1 [done] Title (owner) - note", one per line; "(no board)" when there is none. */
export function boardLines(board: Board | null): string {
  const items = board?.items ?? [];
  if (items.length === 0) return '(no board)';
  return items
    .map((i) => `- ${i.id} [${i.status}] ${clip(oneLine(i.title), 160)}${i.owner ? ` (${i.owner})` : ''}${i.note ? ` - ${clip(oneLine(i.note), 160)}` : ''}${i.closedAtFinish ? ' (closed at finish)' : ''}`)
    .join('\n');
}

/** The names and sizes of the files under `dir` (at most `max`; breadth first, node_modules, .git and other dot folders skipped, the console's own helper left out). */
export function listWorkFiles(dir: string, max = EVALUATOR_MAX_FILES): Array<{ path: string; bytes: number }> {
  const out: Array<{ path: string; bytes: number }> = [];
  const queue: string[] = [''];
  while (queue.length > 0 && out.length < max) {
    const rel = queue.shift()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name.startsWith('.') || e.name === 'console-check.mjs') continue;
      const childRel = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) queue.push(childRel);
      else if (e.isFile() && out.length < max) {
        try {
          out.push({ path: childRel, bytes: fs.statSync(path.join(dir, childRel)).size });
        } catch {
          // gone meanwhile
        }
      }
    }
  }
  return out;
}

/** The prompt of the one-shot evaluator process. */
export function buildEvaluatorPrompt(input: EvaluatorInput): string {
  const files = input.files.length === 0 ? '(no files)' : input.files.map((f) => `${f.path} (${f.bytes} B)`).join('\n');
  const decisions = input.decisions.length === 0 ? '(none)' : input.decisions.map((d) => `- ${clip(oneLine(d), 300)}`).join('\n');
  return [
    'You are a skeptical evaluator. A team of agents says it has finished the user\'s job. Decide from the FILES whether that is true. You work in the team\'s work folder and may read files and run commands there, but do not edit or create anything.',
    '',
    'The user\'s request:',
    '<<<',
    clip(input.request.trim(), 6000) || '(not available)',
    '>>>',
    '',
    'The team\'s board (its own claims, do not trust them):',
    boardLines(input.board),
    '',
    `The outcome it reported: ${clip(oneLine(input.outcome), 600) || '(none)'}`,
    'Decisions it reported:',
    decisions,
    '',
    'Files in the work folder:',
    files,
    '',
    `Last gate output: ${input.gateOutput ? clip(input.gateOutput.trim(), 1500) : '(no gate ran)'}`,
    '',
    'Check each requirement of the request against the files. Run the app\'s check or tests if that is cheap (node scripts, npm test); otherwise read the code. A requirement is met only when you saw it in the files or in a run.',
    'Answer with ONLY this JSON and no other text:',
    '{"verdict":"pass"|"fail"|"unknown","misses":[{"requirement":"...","evidence":"..."}]}',
    'Use "fail" only when at least one requirement is clearly not met, and list each such requirement with the file evidence. Use "unknown" when you could not tell. For "pass" misses is empty.',
  ].join('\n');
}

/** The first `{...}` block in `text` (balanced braces, strings respected) that parses to an object with a `verdict`; null when there is none. */
export function parseEvaluatorVerdict(text: string): { verdict: EvaluatorVerdict; misses: EvaluatorMiss[] } | null {
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') inString = false;
        continue;
      }
      if (c === '"') inString = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        try {
          const obj = JSON.parse(text.slice(start, i + 1)) as Record<string, unknown>;
          const v = typeof obj.verdict === 'string' ? obj.verdict.trim().toLowerCase() : '';
          if (v === 'pass' || v === 'fail' || v === 'unknown') {
            const misses: EvaluatorMiss[] = [];
            if (Array.isArray(obj.misses)) {
              for (const m of obj.misses) {
                if (m && typeof m === 'object') {
                  const r = (m as Record<string, unknown>).requirement;
                  const e = (m as Record<string, unknown>).evidence;
                  const requirement = typeof r === 'string' ? oneLine(r) : '';
                  if (requirement !== '') misses.push({ requirement: clip(requirement, 300), evidence: typeof e === 'string' ? clip(oneLine(e), 400) : '' });
                } else if (typeof m === 'string' && m.trim() !== '') misses.push({ requirement: clip(oneLine(m), 300), evidence: '' });
              }
            }
            return { verdict: v, misses };
          }
        } catch {
          // not JSON: try the next brace
        }
        break;
      }
    }
  }
  return null;
}

/** The refusal the orchestrator reads. Same `error: you cannot finish yet:` prefix as the other guards, so the harness counts it as a guard catch. */
export function evaluatorRefusal(misses: readonly EvaluatorMiss[]): string {
  const shown = misses
    .slice(0, 6)
    .map((m) => `${clip(m.requirement, 200)}${m.evidence ? `: ${clip(m.evidence, 240)}` : ''}`)
    .join(' | ');
  const more = misses.length > 6 ? ` (+${misses.length - 6} more)` : '';
  return `error: you cannot finish yet: evaluator found ${misses.length} miss${misses.length === 1 ? '' : 'es'}: ${shown}${more}. Fix them, or say in your decisions why not, then finish again: the next finish is not checked.`;
}

export interface EvaluatorRunOptions {
  /** Path of claude.exe (or the fake CLI's runner). */
  exe: string;
  /** Arguments placed before the flags (tests run a fake CLI through node). */
  exePrefixArgs?: readonly string[];
  /** The team's work folder. */
  cwd: string;
  /** Environment to start from. Default process.env. */
  baseEnv?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Default EVALUATOR_MODEL. */
  model?: string;
}

/** The process to start: no shell, no console tools (no MCP config), no API key (every CLAUDE* and ANTHROPIC* variable stripped, then the lean-mode ones). */
export function buildEvaluatorLaunch(options: EvaluatorRunOptions): { file: string; args: string[]; env: Record<string, string>; cwd: string } {
  const args = [
    ...(options.exePrefixArgs ?? []),
    '-p',
    '--output-format', 'json',
    '--model', options.model ?? EVALUATOR_MODEL,
    '--tools', EVALUATOR_TOOLS,
    '--allowedTools', EVALUATOR_TOOLS,
    '--permission-mode', 'dontAsk',
    '--max-turns', String(EVALUATOR_MAX_TURNS),
    '--strict-mcp-config',
    '--no-session-persistence',
  ];
  return { file: options.exe, args, env: { ...cleanEnv(options.baseEnv ?? process.env), ...LEAN_ENV }, cwd: options.cwd };
}

/** The `result` text and cost of `--output-format json` stdout (one object, or an array of events with the result last). */
export function parseCliResult(stdout: string): { text: string; costUsd: number; isError: boolean } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    return null;
  }
  const events = Array.isArray(parsed) ? parsed : [parsed];
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i] as Record<string, unknown> | null;
    if (e && typeof e === 'object' && e.type === 'result') {
      return {
        text: typeof e.result === 'string' ? e.result : '',
        costUsd: typeof e.total_cost_usd === 'number' ? e.total_cost_usd : 0,
        isError: e.is_error === true,
      };
    }
  }
  return null;
}

/** Runs the evaluator process with `prompt` on stdin. Never rejects: a timeout, a crash or an unparsable answer is an outcome that accepts the finish. */
export function runEvaluator(prompt: string, options: EvaluatorRunOptions, now: () => number = Date.now): Promise<EvaluatorOutcome> {
  const timeoutMs = options.timeoutMs ?? EVALUATOR_TIMEOUT_MS;
  const t0 = now();
  const outcome = (status: EvaluatorOutcome['status'], extra: Partial<EvaluatorOutcome> = {}): EvaluatorOutcome => ({ verdict: 'unknown', misses: [], costUsd: 0, durationMs: now() - t0, status, ...extra });
  return new Promise((resolve) => {
    const launch = buildEvaluatorLaunch(options);
    let stdout = '';
    let settled = false;
    let timedOut = false;
    const finish = (o: EvaluatorOutcome): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(o);
    };
    let child;
    try {
      child = spawn(launch.file, launch.args, { cwd: launch.cwd, env: launch.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch {
      resolve(outcome('error'));
      return;
    }
    // On a timeout the outcome is reported only once the killed process has exited ('exit' below), so it no longer runs in (and locks) the
    // work folder: taskkill is asynchronous and takes well over 500 ms on a busy machine. The fallback only covers a kill that never lands.
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
      setTimeout(() => finish(outcome('timeout')), EVALUATOR_KILL_FALLBACK_MS).unref();
    }, timeoutMs);
    child.on('exit', () => {
      if (timedOut) finish(outcome('timeout'));
    });
    child.stdout?.on('data', (c: Buffer) => {
      if (stdout.length < 2_000_000) stdout += c.toString('utf8');
    });
    child.stderr?.on('data', () => undefined);
    child.on('error', () => finish(outcome('error')));
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(prompt);
    child.on('close', (code) => {
      if (timedOut) return finish(outcome('timeout'));
      const result = parseCliResult(stdout);
      if (!result) return finish(outcome(code === 0 ? 'parse' : 'error'));
      if (result.isError) return finish(outcome('error', { costUsd: result.costUsd }));
      const verdict = parseEvaluatorVerdict(result.text);
      if (!verdict) return finish(outcome('parse', { costUsd: result.costUsd }));
      finish(outcome('ok', { ...verdict, costUsd: result.costUsd }));
    });
  });
}
