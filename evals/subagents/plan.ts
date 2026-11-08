import type { PermissionMode, SpawnModel } from '@console/shared';
import type { EvalArgs } from './args.js';
import { scenarioById } from './registry.js';
import type { Job } from './run.js';
import type { Scenario } from './scenarios.js';

/** The sentence --worker-model adds to the brief. */
export const workerModelSentence = (m: SpawnModel): string => `Spawn workers with model ${m}.`;

/**
 * --worker-model: a spawn scenario (one that expects workers) asks for workers of this model: `modelRule.all` replaces the scenario's own
 * rule (the `models` criterion then checks it) and the brief gets one more sentence. Scenarios that must not spawn are left alone.
 */
export function withWorkerModel(scenario: Scenario, model: SpawnModel): Scenario {
  if (!(scenario.expectSpawn === true || scenario.minSubagents > 0)) return scenario;
  const sentence = workerModelSentence(model);
  return { ...scenario, modelRule: { all: model }, prompt: scenario.prompt.includes(sentence) ? scenario.prompt : `${scenario.prompt} ${sentence}` };
}

/** Interleaved so an interrupted eval still has balanced cells: run 1 of everything, then run 2 of everything... */
export function planJobs(args: Pick<EvalArgs, 'runs' | 'scenarios' | 'orchestrators'> & { workerModel?: SpawnModel | null }): Job[] {
  const jobs: Job[] = [];
  for (let run = 1; run <= args.runs; run++) {
    for (const id of args.scenarios) {
      const base = scenarioById(id);
      if (!base) throw new Error(`unknown scenario ${id}`);
      const scenario = args.workerModel ? withWorkerModel(base, args.workerModel) : base;
      const workerModel = scenario !== base ? args.workerModel ?? undefined : undefined;
      for (const orchestrator of args.orchestrators) jobs.push({ scenario, orchestrator, run, ...(workerModel ? { workerModel } : {}) });
    }
  }
  return jobs;
}

const DEFAULT_MODE: PermissionMode = 'bypassPermissions';

/**
 * The permission mode is one global server setting, so jobs are split into phases by mode: Bypass first (almost everything),
 * then the other modes in the order they first appear. Job order inside a phase is kept.
 */
export function groupByMode(jobs: readonly Job[]): { mode: PermissionMode; jobs: Job[] }[] {
  const modeOf = (j: Job): PermissionMode => j.scenario.permissionMode ?? DEFAULT_MODE;
  const modes = [...new Set(jobs.map(modeOf))].sort((a, b) => Number(b === DEFAULT_MODE) - Number(a === DEFAULT_MODE));
  return modes.map((mode) => ({ mode, jobs: jobs.filter((j) => modeOf(j) === mode) }));
}
