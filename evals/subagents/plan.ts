import type { PermissionMode } from '@console/shared';
import type { EvalArgs } from './args.js';
import { scenarioById } from './registry.js';
import type { Job } from './run.js';

/** Interleaved so an interrupted eval still has balanced cells: run 1 of everything, then run 2 of everything... */
export function planJobs(args: Pick<EvalArgs, 'runs' | 'scenarios' | 'orchestrators'>): Job[] {
  const jobs: Job[] = [];
  for (let run = 1; run <= args.runs; run++) {
    for (const id of args.scenarios) {
      const scenario = scenarioById(id);
      if (!scenario) throw new Error(`unknown scenario ${id}`);
      for (const orchestrator of args.orchestrators) jobs.push({ scenario, orchestrator, run });
    }
  }
  return jobs;
}

export const DEFAULT_MODE: PermissionMode = 'bypassPermissions';

/**
 * The permission mode is one global server setting, so jobs are split into phases by mode: Bypass first (almost everything),
 * then the other modes in the order they first appear. Job order inside a phase is kept.
 */
export function groupByMode(jobs: readonly Job[]): { mode: PermissionMode; jobs: Job[] }[] {
  const modeOf = (j: Job): PermissionMode => j.scenario.permissionMode ?? DEFAULT_MODE;
  const modes = [...new Set(jobs.map(modeOf))].sort((a, b) => Number(b === DEFAULT_MODE) - Number(a === DEFAULT_MODE));
  return modes.map((mode) => ({ mode, jobs: jobs.filter((j) => modeOf(j) === mode) }));
}
