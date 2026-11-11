/** All scenarios, and which report categories each one exercises (for `--categories`). */
import { SPAWN_SCENARIOS, type Scenario } from './scenarios.js';
import { CYCLE3_SCENARIOS } from './scenarios-cycle3.js';
import { MULTI_SCENARIOS } from './multi.js';
import { CYCLE4_SCENARIOS } from './scenarios-cycle4.js';
import { INTERACTION_SCENARIOS } from './scenarios-interaction.js';
import { CATEGORIES, type Category, type ScenarioSpec } from './types.js';

export const SCENARIOS: Scenario[] = [...SPAWN_SCENARIOS, ...INTERACTION_SCENARIOS, ...CYCLE3_SCENARIOS, ...CYCLE4_SCENARIOS, ...MULTI_SCENARIOS];

export function scenarioById(id: string): Scenario | undefined {
  return SCENARIOS.find((s) => s.id === id);
}

/** The categories whose criteria a scenario is scored on. `finish` applies to every scenario, `app-works` to those with an outcome check. */
export function scenarioCategories(s: Pick<ScenarioSpec, 'spawnChecks' | 'outcomeCheck' | 'expect'>): Category[] {
  const e = s.expect;
  const has: Record<Category, boolean> = {
    spawn: s.spawnChecks !== 'ifUsed',
    requests: e?.questions !== undefined,
    approvals: e?.approval !== undefined,
    permissions: e?.permissions !== undefined,
    milestones: e?.milestones === true,
    finish: true,
    messaging: e?.messaging !== undefined,
    'user-steps-in': e?.stepIn !== undefined,
    autonomy: e?.autonomy === true,
    revisit: e?.revisit === true,
    'app-works': s.outcomeCheck !== false,
  };
  return CATEGORIES.filter((c) => has[c]);
}

/** Scenarios that exercise at least one of the categories, in registry order. */
export function scenariosInCategories(categories: readonly Category[]): Scenario[] {
  return SCENARIOS.filter((s) => scenarioCategories(s).some((c) => categories.includes(c)));
}
