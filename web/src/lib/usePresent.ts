import type { AgentSummary } from '@console/shared';
import { useStore } from '../state/store';
import { owingWorkers, present, type AgentPresentation } from './agentView';

/**
 * `present()` with what it reads from the store: the name of the agent it reports to (for "asked <name>"), the usage limit
 * in force (for "resumes HH:MM"), how many of its workers still owe it a result (for "Waiting · for 2 workers") and the rounds an
 * orchestrator may take on its own (for "round 2 of 3"). Null while the agent is missing, so it can be called before a component's early return.
 */
export function usePresent(agent: AgentSummary | undefined, activity: string | undefined, waiting = false, opts: { reports?: boolean } = {}): AgentPresentation | null {
  const parentId = agent?.config.reportsTo ?? agent?.config.spawnedBy ?? null;
  const parentName = useStore((s) => (parentId ? s.agents[parentId]?.config.name : undefined));
  const limit = useStore((s) => s.usage?.limit ?? null);
  const id = agent?.config.id;
  const waitingFor = useStore((s) => (id ? owingWorkers(Object.values(s.agents), id) : 0));
  const autoRounds = useStore((s) => s.settings?.autoRounds);
  if (!agent) return null;
  return present(agent, activity, waiting, { parentName, limit, waitingFor, reports: opts.reports, autoRounds });
}
