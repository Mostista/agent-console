import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The repo digest (setting repoDigest = 'outline'; docs/cycle4-plan.md D1): scripts/outline.mjs prints a one-screen outline of the
 * work folder, and the spawn brief carries it so a worker does not read the tree first. Our own script, no third-party code.
 */

export const OUTLINE_TTL_MS = 30_000;
export const OUTLINE_TIMEOUT_MS = 8_000;
/** scripts/outline.mjs at the repo root (server/src/console and server/dist/console are both three levels below it). */
export const OUTLINE_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'scripts', 'outline.mjs');

/** Runs the script on `dir`; resolves with its output, or '' when the folder has no files or the script failed. Never rejects. */
export function runOutline(dir: string, script: string = OUTLINE_SCRIPT, timeoutMs: number = OUTLINE_TIMEOUT_MS): Promise<string> {
  return new Promise((resolve) => {
    try {
      execFile(process.execPath, [script, dir], { timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024 }, (err, stdout) => {
        resolve(err ? '' : stdout.trim());
      });
    } catch {
      resolve('');
    }
  });
}

/** One outline per folder per 30 seconds, so three spawns in a burst run the script once (a call in flight is shared). */
export class OutlineCache {
  private readonly entries = new Map<string, { at: number; text: Promise<string> }>();

  constructor(
    private readonly run: (dir: string) => Promise<string> = (dir) => runOutline(dir),
    private readonly now: () => number = Date.now,
    private readonly ttlMs: number = OUTLINE_TTL_MS,
  ) {}

  get(dir: string): Promise<string> {
    const key = path.resolve(dir);
    const hit = this.entries.get(key);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.text;
    const text = this.run(key).catch(() => '');
    this.entries.set(key, { at: this.now(), text });
    return text;
  }
}

/** The brief with the outline appended as a "Repo outline" block; the brief unchanged when the outline is empty. */
export function withOutline(brief: string, outline: string): string {
  const o = outline.trim();
  return o === '' ? brief : `${brief}\n\nRepo outline (the files already in your work folder):\n${o}`;
}
