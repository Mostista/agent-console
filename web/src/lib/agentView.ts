import type { AgentConfig, AgentState, AgentSummary, InterruptCause, UsageLimit, WorkState } from '@console/shared';
import { resumeClock } from './cutoff';

type Tone = 'work' | 'idle' | 'error' | 'paused';

export interface AgentPresentation {
  tone: Tone;
  /** "Working", "Idle", "Waiting for you" ... */
  label: string;
  /** Short qualifier after the label, may be empty. */
  detail: string;
  /** A blocking approval is pending: the dot is amber and the label reads "Waiting for you". */
  waiting: boolean;
  /** Second part of the line: an orchestrator on its own rounds ("on its own · round 2 of 3"). Missing otherwise. */
  own?: string;
  /** Hover text for the line, when the state needs explaining. Missing otherwise. */
  title?: string;
}

/** What a status line needs besides the agent itself. */
export interface PresentContext {
  /** Name of the agent it reports to, for "asked <name>". */
  parentName?: string;
  /** What keeps Claude from being used (UsageSummary.limit): "resumes HH:MM", or a sign-out or lost connection. */
  limit?: UsageLimit | null;
  /** How many of its own workers still owe it a result: an agent between turns is then waiting for them, not idle. */
  waitingFor?: number;
  /** The line has room for "N reports" after "Reported" (the panel header, not the graph node). */
  reports?: boolean;
  /** Settings.autoRounds, for "round 2 of 3" while an orchestrator goes on by itself. */
  autoRounds?: number;
  now?: number;
}

export function isBusy(state: AgentState): boolean {
  return state === 'working' || state === 'starting';
}

/** True for an agent created by an orchestrator's `spawn`; an agent the user put under an orchestrator is not. */
export function isSpawned(config: AgentConfig): boolean {
  return config.spawned === true;
}

function toneOf(work: WorkState): Tone {
  if (work === 'working' || work === 'starting') return 'work';
  if (work === 'error') return 'error';
  if (work === 'paused') return 'paused';
  return 'idle';
}

/**
 * Label, dot colour and qualifier for an agent's status line, from the server's `status.work`. `activity` is what the agent is
 * doing right now. `waiting`: the agent has a blocking approval pending; the label then reads "Waiting for you" and the caller
 * colours only the dot.
 */
export function present(agent: AgentSummary, activity: string | undefined, waiting = false, ctx: PresentContext = {}): AgentPresentation {
  const { work, queued, interrupted, error } = agent.status;
  let label: string;
  let detail = '';
  let title: string | undefined;
  switch (work) {
    case 'idle':
      label = 'Idle';
      detail = 'not started';
      break;
    case 'queued':
      label = 'Queued';
      // Only a worker waits for a worker slot; a top-level agent waits for the end of a turn.
      detail = agent.config.spawnedBy ? 'waiting for a worker slot' : 'waiting for its turn';
      break;
    case 'starting':
      label = 'Starting';
      detail = 'launching claude';
      break;
    case 'working':
      label = 'Working';
      detail = activity ?? '';
      break;
    case 'ready': {
      const n = ctx.waitingFor ?? 0;
      label = n > 0 ? 'Waiting' : 'Idle';
      detail = n > 0 ? `for ${n} ${n === 1 ? 'worker' : 'workers'}` : 'ready';
      break;
    }
    case 'reported':
      label = 'Reported';
      detail = ctx.reports ? reportsLabel(agent) : '';
      break;
    case 'delivered':
      label = 'Delivered';
      title = 'Handed in its report and waits for you.';
      break;
    case 'asking':
      label = 'Waiting';
      detail = `asked ${ctx.parentName ?? 'its parent'}`;
      break;
    case 'paused':
      label = 'Paused';
      detail = interrupted === 'pause' ? 'continues its turn on resume' : queued > 0 ? `${queued} held` : '';
      break;
    case 'interrupted':
      label = 'Interrupted';
      detail = interrupted === 'outage' ? (outageDetail(ctx.limit) ?? interruptLabel('outage')) : interruptLabel(interrupted);
      break;
    case 'limit': {
      label = 'Waiting';
      const outage = outageDetail(ctx.limit);
      if (outage !== null) {
        detail = outage;
        break;
      }
      const when = resumeClock(ctx.limit?.resetsAt, ctx.now);
      detail = when ? `usage limit, resumes ${when}` : 'usage limit';
      break;
    }
    case 'stopped':
      label = 'Stopped';
      break;
    case 'error':
      label = 'Error';
      detail = (error ?? '').split(/\r?\n/, 1)[0]?.slice(0, 60) ?? '';
      break;
    case 'finished':
      label = 'Finished';
      break;
  }
  if (waiting) {
    label = 'Waiting for you';
    detail = '';
  }
  // A working agent's count only once its turn shows activity: before that the "queued" message is the one it is starting on.
  if (queued > 0 && (work === 'ready' || (work === 'working' && (waiting || detail !== '')))) detail = detail ? `${detail} · ${queued} queued` : `${queued} queued`;
  const out: AgentPresentation = { tone: toneOf(work), label, detail, waiting };
  // An orchestrator in a round it started by itself says so until that round is delivered: also between its turns, while it waits for
  // a worker. It names how many rounds it may take before it waits for the user.
  const round = agent.selfRound ?? 0;
  if (round > 0 && !waiting && work !== 'delivered' && work !== 'finished') {
    const of = ctx.autoRounds ?? round;
    out.own = `on its own · round ${round} of ${of}`;
    title = `It is going on with its own next step. After round ${of} it waits for you; write to it any time to redirect it.`;
  }
  if (title !== undefined && !waiting) out.title = title;
  return out;
}

/** The status detail while an outage is in force: "Claude is signed out" / "no connection to Claude". Null for no outage. */
export function outageDetail(limit: UsageLimit | null | undefined): string | null {
  if (limit?.kind === 'signed_out') return 'Claude is signed out';
  if (limit?.kind === 'offline') return 'no connection to Claude';
  return null;
}

/** The status detail of an interrupted turn, by why it was cut. Empty when there is nothing to add. */
export function interruptLabel(cause: InterruptCause | null): string {
  switch (cause) {
    case 'restart':
      return 'resuming';
    case 'stall':
      return 'restarting';
    case 'error':
      return 'retrying in a minute';
    case 'outage':
      return 'Claude could not be reached';
    case 'pause':
    case 'limit':
    case null:
      return '';
  }
}

/** The status line as one string: "Working · editing App.tsx · on its own · round 2 of 3". */
export function statusLine(p: AgentPresentation): string {
  return [p.label, p.detail, p.own].filter(Boolean).join(' · ');
}

/**
 * How many workers of `parentId` it is waiting for: unfinished, owing it a result (the server's `owes`), and not asking it a
 * question (an asking worker waits for the parent, not the other way round).
 */
export function owingWorkers(agents: Iterable<AgentSummary | undefined>, parentId: string): number {
  let n = 0;
  for (const a of agents) if (a && !a.finished && a.config.spawnedBy === parentId && a.owes === true && a.status.work !== 'asking') n++;
  return n;
}

/** The graph header's counts. working + waiting + idle + failed + done = total. */
export interface WorkCounts {
  total: number;
  working: number;
  waiting: number;
  idle: number;
  failed: number;
  done: number;
}

export function countWork(agents: Iterable<AgentSummary | undefined>): WorkCounts {
  const c: WorkCounts = { total: 0, working: 0, waiting: 0, idle: 0, failed: 0, done: 0 };
  for (const a of agents) {
    if (!a) continue;
    c.total++;
    switch (a.status.work) {
      case 'starting':
      case 'working':
        c.working++;
        break;
      case 'queued':
      case 'paused':
      case 'interrupted':
      case 'limit':
      case 'asking':
        c.waiting++;
        break;
      case 'error':
        c.failed++;
        break;
      case 'finished':
        c.done++;
        break;
      default:
        c.idle++;
    }
  }
  return c;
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
    case 'mcp__console__deliver':
      return 'delivering';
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
