import type { WorkerCap } from '@console/shared';
import type { GateResult } from './gate.js';

/**
 * Cycle 4 spawn discipline and gate hygiene (docs/cycle4-plan.md S2, G1): the pure parts. The service wires them to `spawn` and to
 * worker reports; everything here is a function of its arguments.
 */

/** Setting workerCap: the reply when the orchestrator already has `cap` live workers (null: the spawn may go on). 0 is off. */
export function workerCapRefusal(cap: WorkerCap | number, live: number): string | null {
  if (cap <= 0 || live < cap) return null;
  return `error: worker cap reached (${cap}): finish or retire a worker first; this call started nobody`;
}

export type StartCheck = 'vacuous' | 'broken' | 'red';

/** The shell's own "could not run it" signs: not found (127), not executable (126), or the text of sh and cmd.exe. */
const NOT_RUNNABLE = /command not found|: not found\b|is not recognized as an internal or external command|permission denied|could not start/i;

/**
 * Setting redFirstCheck: what running the brief's check before any work says. Exit 0 is 'vacuous' (it passes with nothing done); a
 * run that could not happen (no exit code, exit 126 or 127, or the shell saying the command does not exist) is 'broken'; any other
 * non-zero exit is 'red', the good case (a missing file or a failing assertion is what a check should say before the work).
 */
export function classifyStartCheck(res: GateResult): StartCheck {
  if (res.timedOut || res.exitCode === null) return 'broken';
  if (res.exitCode === 0) return 'vacuous';
  if (res.exitCode === 126 || res.exitCode === 127) return 'broken';
  if (res.exitCode === 1 && res.shell === 'cmd' && NOT_RUNNABLE.test(res.tail)) return 'broken';
  return 'red';
}

/** The first line of a failed check's output that says why, at most 160 characters; "no output" when there is none. */
export function firstErrorLine(res: GateResult): string {
  if (res.timedOut) return 'timed out';
  const lines = res.tail.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '');
  const line = lines.find((l) => /error|not found|not recognized|could not|denied/i.test(l)) ?? lines[0] ?? `exit ${res.exitCode ?? 'n/a'}, no output`;
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}

/** The one line the orchestrator gets for a vacuous or broken check; null for a red one (the good case says nothing). */
export function startCheckNote(worker: string, cmd: string, res: GateResult): string | null {
  const verdict = classifyStartCheck(res);
  if (verdict === 'vacuous') return `[console] vacuous check for ${worker}: it passes before any work was done (${cmd}); give the worker a check that fails now and passes when done`;
  if (verdict === 'broken') return `[console] broken check for ${worker}: ${firstErrorLine(res)}`;
  return null;
}

/** Setting doneEvidence: the bounce to a worker whose report shows no evidence for these Done-when bullets (1-based numbers). */
export function evidenceBounce(missing: readonly number[], bullets: readonly string[]): string {
  const list = missing.map((n) => `${n} "${(bullets[n - 1] ?? '').slice(0, 80)}"`).join('; ');
  return `[console] your report has no evidence for Done-when bullet ${list}: add an Evidence: block with one line per bullet (the bullet or its number, then what you ran or looked at and what you saw) and report again`;
}
