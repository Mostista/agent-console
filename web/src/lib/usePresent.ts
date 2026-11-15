import type { AgentSummary } from '@console/shared';
import { useStore } from '../state/store';
import { present, type AgentPresentation } from './agentView';

/**
 * `present()` with what it reads from the store: the name of the agent it reports to (for "asked <name>") and the usage limit
 * in force (for "resumes HH:MM"). Null while the agent is missing, so it can be called before a component's early return.
 */
export function usePresent(agent: AgentSummary | undefined, activity: string | undefined, waiting = false, opts: { reports?: boolean } = {}): AgentPresentation | null {
  const parentId = agent?.config.reportsTo ?? agent?.config.spawnedBy ?? null;
  const parentName = useStore((s) => (parentId ? s.agents[parentId]?.config.name : undefined));
  const limit = useStore((s) => s.usage?.limit ?? null);
  if (!agent) return null;
  return present(agent, activity, waiting, { parentName, limit, reports: opts.reports });
}
