import type { EvalArgs } from './args.js';
import type { Job } from './run.js';
import { scenarioById } from './scenarios.js';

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
