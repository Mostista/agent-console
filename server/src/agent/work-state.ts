import type { AgentState, InterruptCause, WorkState } from '@console/shared';
import type { TeamEntry } from './subagent.js';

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
  /** The user's own Stop ended its work (and nothing has started it since). */
  stoppedByUser: boolean;
  /** It has had at least one process (it talked before). */
  talked: boolean;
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
  if (i.waiting > 0) return 'queued';
  if (i.worker && i.askedParent && i.owes) return 'asking';
  if (i.worker && i.reports > 0 && !i.owes) return 'reported';
  if (i.stoppedByUser) return 'stopped';
  if (i.talked && (i.state === 'waiting' || i.state === 'stopped')) return 'ready';
  return 'idle';
}

/** The `team` tool's state of a member, from its work state. */
export function teamState(work: WorkState, i: Pick<WorkInput, 'owes' | 'reports' | 'interrupted'>): TeamEntry['state'] {
  switch (work) {
    case 'finished':
      return 'retired';
    case 'error':
      return 'failed';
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
      return i.reports > 0 && !i.owes ? 'reported' : 'failed';
    case 'ready':
      // Between turns: still owing means its result is on the way (a held or bounced report), else it is free for more work.
      return i.owes ? 'working' : i.reports > 0 ? 'reported' : 'idle';
    case 'idle':
      return i.owes ? 'queued' : 'idle';
  }
}

/** The member states that keep a parent from finishing (runningSubagents). */
export const RUNNING_TEAM_STATES: ReadonlySet<TeamEntry['state']> = new Set(['working', 'queued', 'paused', 'interrupted', 'asking']);
