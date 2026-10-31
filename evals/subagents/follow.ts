/** Deciding when a run is over: a pure function over the agents' statuses, tested with fixtures. */
import type { AgentSummary } from '@console/shared';

export type RunPhase =
  /** Something is still working, starting or queued. */
  | 'busy'
  /** The orchestrator is idle and every subagent ended (finished, or errored). */
  | 'done'
  /** The orchestrator is idle and no subagent is working, but some are neither finished nor errored (stuck or lost). */
  | 'stuck';

const ACTIVE = new Set(['starting', 'working']);

/** True while an agent is working or has something waiting for it. */
export function isBusy(a: AgentSummary): boolean {
  return ACTIVE.has(a.status.state) || a.status.queued > 0;
}

/**
 * The phase of one run. `orchestrator` is busy until it has finished a first turn (tokens > 0 shows that) and nothing is queued.
 * A subagent counts as ended when it is on the shelf (`finished`) or in the error state.
 */
export function runPhase(orchestrator: AgentSummary, subagents: readonly AgentSummary[]): RunPhase {
  if (isBusy(orchestrator)) return 'busy';
  // No tokens yet and not dead: the message was sent but the first turn has not started (or its status has not arrived).
  const dead = orchestrator.status.state === 'error' || orchestrator.status.state === 'stopped';
  if (orchestrator.status.tokensUsedTotal === 0 && !dead) return 'busy';
  if (subagents.some(isBusy)) return 'busy';
  const unended = subagents.filter((s) => s.finished == null && s.status.state !== 'error');
  return unended.length === 0 ? 'done' : 'stuck';
}

/** Adds the simulated user and the second agents of a messaging scenario: while either still has something to do, the run is busy. */
export function combinePhase(phase: RunPhase, extra: { userBusy: boolean; peersBusy: boolean }): RunPhase {
  return extra.userBusy || extra.peersBusy ? 'busy' : phase;
}

/**
 * Debounces the phase: 'done' must hold for `settleMs` and 'stuck' for `stuckMs` before the run is called over.
 * Feed it (phase, now) on every poll; it returns 'busy' | 'done' | 'stuck' | and keeps its own timers.
 */
export class PhaseTimer {
  private since: { phase: RunPhase; at: number } | null = null;

  constructor(
    private readonly settleMs: number,
    private readonly stuckMs: number,
  ) {}

  update(phase: RunPhase, now: number): RunPhase {
    if (this.since?.phase !== phase) this.since = { phase, at: now };
    if (phase === 'done' && now - this.since.at >= this.settleMs) return 'done';
    if (phase === 'stuck' && now - this.since.at >= this.stuckMs) return 'stuck';
    return 'busy';
  }
}
