import type { AgentState, AgentSummary } from '@console/shared';

export type Tone = 'work' | 'idle' | 'error' | 'paused';

export interface AgentPresentation {
  tone: Tone;
  /** "Working", "Idle", "Waiting for you" ... */
  label: string;
  /** Short qualifier after the label, may be empty. */
  detail: string;
  /** A blocking approval is pending: the dot is amber and the label reads "Waiting for you". */
  waiting: boolean;
}

const LABELS: Record<AgentState, string> = {
  idle: 'Idle',
  starting: 'Starting',
  working: 'Working',
  waiting: 'Idle',
  stopped: 'Stopped',
  error: 'Error',
};

export function isBusy(state: AgentState): boolean {
  return state === 'working' || state === 'starting';
}

/**
 * Label, dot colour and qualifier for an agent's status line. `activity` is what the agent is doing right now.
 * `waiting`: the agent has a blocking approval pending. The status text then reads "Waiting for you" and the caller colours only the dot.
 */
export function present(agent: AgentSummary, activity: string | undefined, waiting = false): AgentPresentation {
  const { state, queued, error } = agent.status;
  if (agent.finished) return { tone: 'idle', label: 'Finished', detail: '', waiting: false };
  if (agent.status.paused) {
    // Pause lets the current turn finish, then holds incoming messages until Resume.
    const detail = state === 'working' || state === 'starting' ? 'finishing turn' : '';
    return { tone: 'paused', label: 'Paused', detail: queued > 0 ? `${detail ? detail + ' · ' : ''}${queued} held` : detail, waiting: false };
  }
  // An external agent has no process: it stays "idle" for good and is driven over HTTP (docs/external-agent.md).
  if (agent.config.external && state === 'idle') return { tone: 'idle', label: 'External', detail: queued > 0 ? `${queued} queued` : '', waiting: false };
  // A persistent worker that delivered its report and sits idle under its parent, awaiting follow-ups.
  if (agent.reported === true && (state === 'idle' || state === 'waiting') && !waiting) {
    return { tone: 'idle', label: 'Reported', detail: queued > 0 ? `${queued} queued` : '', waiting: false };
  }
  const tone: Tone = isBusy(state) ? 'work' : state === 'error' ? 'error' : 'idle';
  let label = LABELS[state];
  let detail = '';
  if (waiting) label = 'Waiting for you';
  else if (state === 'working') detail = activity ?? '';
  else if (state === 'starting') detail = 'launching claude';
  else if (state === 'idle') detail = 'not started';
  else if (state === 'waiting') detail = 'ready';
  else if (state === 'error') detail = (error ?? '').split('\n', 1)[0]?.slice(0, 60) ?? '';
  if (queued > 0) detail = detail ? `${detail} · ${queued} queued` : `${queued} queued`;
  return { tone, label, detail, waiting };
}

/** "1 report" / "3 reports" for a worker that has delivered results; empty when it has none. */
export function reportsLabel(agent: AgentSummary): string {
  const n = agent.reports ?? 0;
  return n > 0 ? `${n} ${n === 1 ? 'report' : 'reports'}` : '';
}

/** Live "what is it doing" label for a transcript item kind: a string to set, null to clear, undefined for no change. */
export function activityFor(kind: string, toolName?: string): string | null | undefined {
  switch (kind) {
    case 'tool_call':
      return toolName ? `running ${toolName}` : 'running a tool';
    case 'tool_result':
      return 'reading result';
    case 'thinking':
      return 'thinking';
    case 'assistant_text':
      return 'writing';
    case 'turn_end':
      return null;
    default:
      return undefined;
  }
}
