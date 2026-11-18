import type { AgentState, InterruptCause, WorkState } from '@console/shared';
import type { TeamEntry } from './worker.js';

/**
 * The one work state the UI and the `team` tool show (AgentStatus.work), derived from everything the manager knows about an agent.
 * Pure, so the whole table of cases is tested without a process.
 */
export interface WorkInput {
  finished: boolean;
  state: AgentState;
  /** Paused by the user on its own. */
  paused: boolean;
  /** The whole team is paused (Pause all). */
  teamPaused: boolean;
  /** A usage limit is in force. */
  limited: boolean;
  interrupted: InterruptCause | null;
  /** Stored messages the agent has not been given yet (not written to its process). */
  waiting: number;
  /** It has a parent (a worker). */
  worker: boolean;
  /** A worker that owes its parent a result. */
  owes: boolean;
  /** Results delivered so far. */
  reports: number;
  /** A worker waiting for its parent's answer to its question. */
  askedParent: boolean;
  /** The user's own Stop ended its work and holds (until the user writes to it, resumes or revives it). */
  stoppedByUser: boolean;
  /** It has had at least one process (it talked before). */
  talked: boolean;
  /** A top-level agent that has delivered and has taken up no message since (its next round has not started). */
  delivered: boolean;
}

export function workState(i: WorkInput): WorkState {
  if (i.finished) return 'finished';
  if (i.state === 'error') return 'error';
  if (i.paused || i.teamPaused) return 'paused';
  if (i.limited && (i.interrupted !== null || i.waiting > 0)) return 'limit';
  if (i.interrupted !== null) return 'interrupted';
  // A turn that is running stays "working" while a message waits for it to end (a config-change restart, a handoff).
  if (i.state === 'starting') return 'starting';
  if (i.state === 'working') return 'working';
  // The user's Stop holds: what waits for it (status.queued) is delivered only once the user writes to it.
  if (i.stoppedByUser) return 'stopped';
  if (i.waiting > 0) return 'queued';
  if (i.worker && i.askedParent && i.owes) return 'asking';
  if (i.worker && i.reports > 0 && !i.owes) return 'reported';
  if (i.talked && (i.state === 'waiting' || i.state === 'stopped')) return !i.worker && i.delivered ? 'delivered' : 'ready';
  return 'idle';
}

/**
 * The `team` tool's state of a member, from its work state. A member that owes its parent nothing is `reported` (it reported at least
 * once) or `idle`, whatever its process is doing (it may be answering the user): only a member that owes a result is shown at work.
 */
export function teamState(work: WorkState, i: Pick<WorkInput, 'owes' | 'reports' | 'interrupted'>): TeamEntry['state'] {
  if (work === 'finished') return 'retired';
  if (work === 'error') return 'failed';
  if (!i.owes) return i.reports > 0 ? 'reported' : 'idle';
  switch (work) {
    case 'paused':
      return 'paused';
    case 'limit':
      return i.interrupted !== null ? 'interrupted' : 'queued';
    case 'interrupted':
      return 'interrupted';
    case 'queued':
      return 'queued';
    case 'starting':
    case 'working':
      return 'working';
    case 'asking':
      return 'asking';
    case 'reported':
      return 'reported';
    case 'stopped':
      return 'failed';
    case 'ready':
    case 'delivered': // a top-level agent's state: never a member's, answered like ready
      // Between turns while owing: its result is on the way (a held or bounced report).
      return 'working';
    case 'idle':
      return 'queued';
  }
}

/** The member states of a worker that owes its parent a result (what the roster calls at work). */
export const RUNNING_TEAM_STATES: ReadonlySet<TeamEntry['state']> = new Set(['working', 'queued', 'paused', 'interrupted', 'asking']);
