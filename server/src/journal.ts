import crypto from 'node:crypto';
import type { AgentMessageRecord, ServerMessage, TimelineEvent, TimelineKind } from '@console/shared';
import type { Store } from './store.js';

/** Longest message text kept in the log. */
export const MAX_LOGGED_MESSAGE = 2000;
/** Longest timeline line. */
export const MAX_TIMELINE_TEXT = 160;

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();
const newId = (): string => crypto.randomUUID().replace(/-/g, '').slice(0, 12);

/**
 * Stores and broadcasts the two logs the graph and the Timeline tab read: delivered agent-to-agent messages
 * (`agent.message`) and per-agent timeline events (`timeline.appended`). Stateless apart from the store, so the manager
 * and the console service each hold their own instance.
 */
export class Journal {
  constructor(
    private readonly store: Store,
    private readonly broadcast: (m: ServerMessage) => void,
    private readonly now: () => number = Date.now,
  ) {}

  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  /** Logs one delivered message (text capped at 2000 characters) and tells the UI. */
  message(from: string, to: string, text: string): AgentMessageRecord {
    const message: AgentMessageRecord = { id: newId(), from, to, at: this.iso(), text: clip(text, MAX_LOGGED_MESSAGE) };
    this.store.insertAgentMessage(message);
    this.broadcast({ type: 'agent.message', message });
    return message;
  }

  /** Adds one plain line to an agent's timeline and tells the UI. */
  event(agentId: string, kind: TimelineKind, text: string, otherAgentId?: string): TimelineEvent {
    const event: TimelineEvent = {
      id: newId(),
      agentId,
      at: this.iso(),
      kind,
      text: clip(oneLine(text), MAX_TIMELINE_TEXT),
      ...(otherAgentId ? { otherAgentId } : {}),
    };
    this.store.insertTimelineEvent(event);
    this.broadcast({ type: 'timeline.appended', event });
    return event;
  }
}
