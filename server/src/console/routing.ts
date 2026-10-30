import type { AgentRole } from '@console/shared';

/** The slice of an agent the routing rules look at. */
export interface RoutingAgent {
  id: string;
  name: string;
  role: AgentRole;
  reportsTo: string | null;
}

export type RequestRoute = { to: 'user' } | { to: 'orchestrator'; orchestrator: RoutingAgent };

/**
 * Where a `request` goes. Workers talk to their orchestrator and the orchestrator talks to the user:
 * - a worker that reports to an existing orchestrator: delivered to that orchestrator as a message
 * - everyone else (orchestrator, reviewer, "none", governor, or a worker without an orchestrator): the user's inbox
 */
export function routeRequest(sender: RoutingAgent, agents: readonly RoutingAgent[]): RequestRoute {
  if (sender.role === 'worker' && sender.reportsTo) {
    const boss = agents.find((a) => a.id === sender.reportsTo);
    if (boss && boss.role === 'orchestrator' && boss.id !== sender.id) return { to: 'orchestrator', orchestrator: boss };
  }
  return { to: 'user' };
}

/** Finds the agent a `message` names: an exact id, else a unique case-insensitive name. */
export function findRecipient(ref: string, agents: readonly RoutingAgent[]): RoutingAgent | string {
  const key = ref.trim();
  if (key === '') return 'error: "to" is empty';
  const byId = agents.find((a) => a.id === key);
  if (byId) return byId;
  const named = agents.filter((a) => a.name.toLowerCase() === key.toLowerCase());
  if (named.length === 1) return named[0]!;
  if (named.length > 1) return `error: several agents are named "${key}", use an id`;
  return `error: no agent "${key}"`;
}

/**
 * Who may message whom. Returns null when allowed, else the reason (which goes back to the sender):
 * - anyone to their own orchestrator (the one they report to)
 * - an orchestrator to anyone
 * - a reviewer to anyone
 * - a worker to another worker only when both report to the same orchestrator
 */
export function messageDenial(sender: RoutingAgent, recipient: RoutingAgent): string | null {
  if (sender.id === recipient.id) return 'error: cannot message yourself';
  if (sender.role === 'orchestrator' || sender.role === 'reviewer') return null;
  if (sender.reportsTo !== null && sender.reportsTo === recipient.id) return null;
  if (sender.role === 'worker' && recipient.role === 'worker' && sender.reportsTo !== null && sender.reportsTo === recipient.reportsTo) return null;
  return sender.reportsTo === null
    ? 'error: not allowed, you have no orchestrator to message'
    : 'error: not allowed, message your orchestrator or workers under the same one';
}
