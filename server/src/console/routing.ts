import type { AgentRole, MessagePolicy } from '@console/shared';

/** The slice of an agent the routing rules look at. */
export interface RoutingAgent {
  id: string;
  name: string;
  role: AgentRole;
  reportsTo: string | null;
  /** The agent that spawned it (a worker, docs/workers-spec.md); null or absent for every top-level agent. */
  spawnedBy?: string | null;
}

/**
 * A parent and its own worker, either way round: `b` was spawned by or reports to `a`, or the reverse. Messages inside a
 * family are never rate-limited or loop-blocked (docs/autonomy-plan.md, T1): that is how a lead runs its team.
 */
export function isFamily(a: RoutingAgent, b: RoutingAgent): boolean {
  if (a.id === b.id) return false;
  const childOf = (child: RoutingAgent, parent: RoutingAgent) => child.spawnedBy === parent.id || child.reportsTo === parent.id;
  return childOf(a, b) || childOf(b, a);
}

export type RequestRoute = { to: 'user' } | { to: 'orchestrator'; orchestrator: RoutingAgent } | { to: 'parent'; parent: RoutingAgent };

/**
 * Where a `request` goes. Workers talk to whoever is above them and the orchestrator talks to the user:
 * - a spawned worker whose parent still exists: delivered to that parent as a message, whatever the parent's role (docs/autonomy-plan.md T3)
 * - a worker that reports to an existing orchestrator: delivered to that orchestrator as a message
 * - everyone else (orchestrator, reviewer, "none", governor, a worker without an orchestrator, a spawned worker whose parent is gone): the user's inbox
 * `agents` holds the agents that can still take a message (the caller leaves finished ones out).
 */
export function routeRequest(sender: RoutingAgent, agents: readonly RoutingAgent[]): RequestRoute {
  if (sender.spawnedBy) {
    const parent = agents.find((a) => a.id === sender.spawnedBy);
    if (parent && parent.id !== sender.id) return { to: 'parent', parent };
  }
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

const LINK_HINT = 'error: not allowed, you report to no orchestrator; ask the user to set your "Reports to"';

/**
 * Who may message whom. Returns null when allowed, else the short reason that goes back to the sender.
 * Nobody messages themselves. Then, by the global policy:
 * - anyone: any other agent
 * - team: an agent and the orchestrator it reports to (both ways), agents that report to the same orchestrator,
 *   orchestrators among themselves (team leads coordinating); a reviewer may message anyone and anyone may message a reviewer
 * - orchestrator: an agent may message only the orchestrator it reports to, and that orchestrator its own workers
 * `agents` resolves "the orchestrator it reports to": a dangling reportsTo (agent retired) counts as no orchestrator.
 */
export function messageDenial(sender: RoutingAgent, recipient: RoutingAgent, policy: MessagePolicy, agents: readonly RoutingAgent[]): string | null {
  if (sender.id === recipient.id) return 'error: cannot message yourself';
  if (policy === 'anyone') return null;
  if (policy === 'team' && (sender.role === 'reviewer' || recipient.role === 'reviewer')) return null;
  if (policy === 'team' && sender.role === 'orchestrator' && recipient.role === 'orchestrator') return null;

  const boss = sender.reportsTo === null ? undefined : agents.find((a) => a.id === sender.reportsTo);
  const toBoss = boss !== undefined && boss.id === recipient.id;
  const toMine = recipient.reportsTo === sender.id;
  if (toBoss || toMine) return null;
  if (policy === 'team' && boss !== undefined && recipient.reportsTo === boss.id) return null;

  if (sender.role === 'orchestrator') return policy === 'team' ? 'error: not allowed, message only your team, other orchestrators or reviewers' : 'error: not allowed, message only your own workers';
  if (boss === undefined) return LINK_HINT;
  return policy === 'team' ? 'error: not allowed, message only your team, orchestrators or reviewers' : 'error: not allowed, message only your orchestrator';
}
