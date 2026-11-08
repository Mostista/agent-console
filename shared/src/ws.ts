import type { AgentSummary } from './agent.js';
import type { Settings } from './api.js';
import type { AgentMessageRecord, TimelineEvent } from './graph.js';
import type { InboxItem } from './inbox.js';
import type { TranscriptDelta, TranscriptItem } from './transcript.js';
import type { UsageSummary } from './usage.js';

/**
 * Messages the server pushes to the browser over /ws. On connect: hello, then one snapshot (every agent, the inbox as the REST
 * snapshot returns it, settings and usage). After that the live messages below: one per change.
 */
export type ServerMessage =
  | { type: 'hello'; serverTime: string; version: string }
  /**
   * Sent once per connection after hello: the whole state the page needs to draw, so it applies it in a single store update.
   * `agents` carry the full config including systemPrompt; `order` is the agent ids in creation order; `inbox` is the pending
   * items and the last 50 handled ones.
   */
  | { type: 'snapshot'; agents: AgentSummary[]; order: string[]; inbox: InboxItem[]; settings: Settings; usage: UsageSummary }
  /**
   * Status, context, windows, thresholds, totals, gen and queued all live in `agent.status`. `config.systemPrompt` is only
   * present when the config changed (create, edit); otherwise it is omitted and the page keeps the one it has.
   */
  | { type: 'agent.updated'; agent: AgentSummary }
  /** The agent was deleted (archived): drop it from the graph, tabs and pickers. */
  | { type: 'agent.removed'; agentId: string }
  | { type: 'transcript.appended'; agentId: string; items: TranscriptItem[] }
  | { type: 'transcript.delta'; agentId: string; delta: TranscriptDelta }
  /** Streamed deltas of one agent, coalesced on a ~40 ms timer (flushed at once when a turn ends or a transcript item arrives). Same meaning as that many `transcript.delta` messages in order. */
  | { type: 'transcript.deltas'; agentId: string; deltas: TranscriptDelta[] }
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
