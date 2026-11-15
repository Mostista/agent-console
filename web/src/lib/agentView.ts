import type { AgentState, AgentSummary } from '@console/shared';

type Tone = 'work' | 'idle' | 'error' | 'paused';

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

/**
 * First run: the agent whose panel opens by itself once the first snapshot is in, so a new user sees the chat box at once.
 * Only when the URL names no agent, the Graph tab is active, and the one agent that is not finished has never been started.
 */
export function firstRunPanel(agents: Iterable<AgentSummary>, opts: { urlNamesAgent: boolean; graphActive: boolean }): string | null {
  if (opts.urlNamesAgent || !opts.graphActive) return null;
  const open = [...agents].filter((a) => !a.finished);
  return open.length === 1 && open[0]!.status.state === 'idle' ? open[0]!.config.id : null;
}

/** The usage bar's team button: "Resume all" while any agent that is not finished is paused, otherwise "Pause all". */
export function teamPauseAction(agents: Iterable<AgentSummary>): 'pause' | 'resume' {
  for (const a of agents) if (!a.finished && a.status.paused) return 'resume';
  return 'pause';
}

/** "1 report" / "3 reports" for a worker that has delivered results; empty when it has none. */
export function reportsLabel(agent: AgentSummary): string {
  const n = agent.reports ?? 0;
  return n > 0 ? `${n} ${n === 1 ? 'report' : 'reports'}` : '';
}

/** Longest activity phrase on a graph node; longer ones are cut with "…" (the node's title has the full phrase). */
export const ACTIVITY_MAX = 40;

/** Cuts a phrase to ACTIVITY_MAX characters, the last one an ellipsis. */
export function clipActivity(phrase: string): string {
  return phrase.length > ACTIVITY_MAX ? `${phrase.slice(0, ACTIVITY_MAX - 1).trimEnd()}…` : phrase;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** The last part of a path, with / or \ separators. */
function baseName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** What an agent is doing while a tool call runs, in a few words ("editing App.tsx", "messaging tester"). Not clipped. */
export function toolPhrase(name: string, input: Record<string, unknown> = {}): string {
  const file = baseName(str(input.file_path) || str(input.notebook_path));
  switch (name) {
    case 'Write':
      return file ? `writing ${file}` : 'writing a file';
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return file ? `editing ${file}` : 'editing a file';
    case 'Read':
      return file ? `reading ${file}` : 'reading a file';
    case 'Bash': {
      const d = str(input.description);
      if (d) return d.charAt(0).toLowerCase() + d.slice(1);
      const first = str(input.command).split(/\r?\n/, 1)[0]?.trim() ?? '';
      return first ? `running ${first}` : 'running a command';
    }
    case 'Grep':
    case 'Glob':
      return 'searching the files';
    case 'WebSearch':
      return 'searching the web';
    case 'WebFetch': {
      const url = str(input.url);
      return url ? `reading ${hostOf(url)}` : 'reading a web page';
    }
    case 'mcp__console__spawn':
      return str(input.name) ? `starting ${str(input.name)}` : 'starting a worker';
    case 'mcp__console__message':
      return str(input.to) ? `messaging ${str(input.to)}` : 'sending a message';
    case 'mcp__console__board':
      return 'updating the board';
    case 'mcp__console__request':
      return 'asking a question';
    case 'mcp__console__team':
      return 'checking the team';
    case 'mcp__console__finish':
      return 'finishing';
    case 'mcp__console__handoff_note':
      return 'writing a handoff note';
    default:
      return `running ${name.replace(/^mcp__.+?__/, '')}`;
  }
}

/**
 * Live "what is it doing" label for a transcript item: a string to set, null to clear, undefined for no change.
 * A tool call names what it does (toolPhrase); its result changes nothing, so the label does not flicker between calls.
 */
export function activityFor(kind: string, toolName?: string, input?: Record<string, unknown>): string | null | undefined {
  switch (kind) {
    case 'tool_call':
      return toolName ? toolPhrase(toolName, input) : 'running a tool';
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
