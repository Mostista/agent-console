import type { AgentState, AgentSummary } from '@console/shared';

export type Tone = 'work' | 'idle' | 'error' | 'paused';

export interface AgentPresentation {
  tone: Tone;
  /** "Working", "Idle", ... */
  label: string;
  /** Short qualifier after the label, may be empty. */
  detail: string;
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

/** Label, dot colour and qualifier for an agent's status line. `activity` is what the agent is doing right now. */
export function present(agent: AgentSummary, activity: string | undefined): AgentPresentation {
  const { state, queued, error } = agent.status;
  if (agent.status.paused) {
    // Pause lets the current turn finish, then holds incoming messages until Resume.
    const detail = state === 'working' || state === 'starting' ? 'finishing turn' : '';
    return { tone: 'paused', label: 'Paused', detail: queued > 0 ? `${detail ? detail + ' · ' : ''}${queued} held` : detail };
  }
  const tone: Tone = isBusy(state) ? 'work' : state === 'error' ? 'error' : 'idle';
  let detail = '';
  if (state === 'working') detail = activity ?? '';
  else if (state === 'starting') detail = 'launching claude';
  else if (state === 'idle') detail = 'not started';
  else if (state === 'waiting') detail = 'ready';
  else if (state === 'error') detail = (error ?? '').split('\n', 1)[0]?.slice(0, 60) ?? '';
  if (queued > 0) detail = detail ? `${detail} · ${queued} queued` : `${queued} queued`;
  return { tone, label: LABELS[state], detail };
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
