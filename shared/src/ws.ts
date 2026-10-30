import type { AgentSummary } from './agent.js';
import type { AgentMessageRecord, TimelineEvent } from './graph.js';
import type { InboxItem } from './inbox.js';
import type { TranscriptDelta, TranscriptItem } from './transcript.js';
import type { UsageSummary } from './usage.js';

/** Messages the server pushes to the browser over /ws. On connect: hello, then one agent.updated per agent, one inbox.updated per pending inbox item and per each of the last 50 handled ones, then usage.updated. */
export type ServerMessage =
  | { type: 'hello'; serverTime: string; version: string }
  /** Status, context, windows, thresholds, totals, gen and queued all live in `agent.status`. */
  | { type: 'agent.updated'; agent: AgentSummary }
  /** The agent was deleted (archived): drop it from the graph, tabs and pickers. */
  | { type: 'agent.removed'; agentId: string }
  | { type: 'transcript.appended'; agentId: string; items: TranscriptItem[] }
  | { type: 'transcript.delta'; agentId: string; delta: TranscriptDelta }
  /** A request was created or resolved. `item` is its new state. */
  | { type: 'inbox.updated'; item: InboxItem }
  | { type: 'usage.updated'; usage: UsageSummary }
  /** One agent messaged another (phase 4): drives the talking animation on the graph. */
  | { type: 'agent.message'; message: AgentMessageRecord }
  /** A new event on an agent's timeline (phase 4). */
  | { type: 'timeline.appended'; event: TimelineEvent }
  | { type: 'error'; message: string };

export type ServerMessageType = ServerMessage['type'];

export interface HealthResponse {
  ok: true;
  version: string;
  time: string;
}
