/**
 * The "arm" of a round (docs/efficiency-plan.md M2): the label, the server settings and the worker model that distinguish one A/B arm
 * from another. Written to results.json as `arm`, printed in summary.md and the scoreboard. The settings travel as opaque JSON: the
 * harness does not know which keys the server has, a non-2xx answer to the PATCH is the server's way of saying so.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { SpawnModel } from '@console/shared';
import type { EvalArgs } from './args.js';

export interface ArmInfo {
  label: string | null;
  /** PATCHed to /api/settings before the first run. */
  settings: Record<string, unknown> | null;
  workerModel: SpawnModel | null;
}

export const armOf = (args: Pick<EvalArgs, 'arm' | 'settings' | 'workerModel'>): ArmInfo => ({ label: args.arm, settings: args.settings, workerModel: args.workerModel });

/** The minimal client the PATCH needs (a ConsoleClient, or a fake in the tests). */
export interface SettingsApi {
  api<T>(method: string, urlPath: string, body?: unknown): Promise<T>;
}

/**
 * PATCHes the arm's settings to the isolated server and returns notes for the log. A rejected PATCH throws a clear error, which stops the
 * round before any agent starts. Keys the server accepted but does not echo back in GET /api/settings are noted (it may have ignored them).
 */
export async function applyArmSettings(client: SettingsApi, settings: Record<string, unknown>): Promise<string[]> {
  try {
    await client.api('PATCH', '/api/settings', settings);
  } catch (err) {
    throw new Error(`the server rejected --settings ${JSON.stringify(settings)}: ${err instanceof Error ? err.message : String(err)}. The round was stopped before any run.`);
  }
  const notes: string[] = [];
  try {
    const now = await client.api<Record<string, unknown>>('GET', '/api/settings');
    const missing = Object.keys(settings).filter((k) => !(k in now));
    if (missing.length > 0) notes.push(`WARNING: the server answered 2xx but GET /api/settings has no ${missing.join(', ')}: the setting may have been ignored`);
    else notes.push(`settings applied: ${Object.keys(settings).map((k) => `${k}=${JSON.stringify(now[k])}`).join(', ')}`);
  } catch {
    /* the read-back is a courtesy */
  }
  return notes;
}

/** One line for headers: `label | settings {json} | workers sonnet`; "baseline (no settings)" for an arm without any. */
export function armLine(arm: ArmInfo | null): string {
  if (!arm || (arm.label === null && arm.settings === null && arm.workerModel === null)) return '(none)';
  return [arm.label ?? '(no label)', arm.settings ? `settings ${JSON.stringify(arm.settings)}` : 'no settings', arm.workerModel ? `workers ${arm.workerModel}` : ''].filter(Boolean).join(' | ');
}

/** The arm stored in a round folder's results.json (top level `arm`, else `meta.arm`); null for older folders. */
export function readArm(batchDir: string): ArmInfo | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(batchDir, 'results.json'), 'utf8')) as { arm?: ArmInfo; meta?: { arm?: ArmInfo } };
    return parsed.arm ?? parsed.meta?.arm ?? null;
  } catch {
    return null;
  }
}
