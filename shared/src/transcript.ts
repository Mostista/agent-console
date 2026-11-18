/** Normalized transcript items the server derives from raw stream-json events, for the chat UI. */
import type { UserImageBlock } from './attachments.js';
import type { FinishedInfo } from './graph.js';

export interface TurnUsage {
  input: number;
  cacheCreation: number;
  cacheRead: number;
  output: number;
}

interface ItemBase {
  /** Set by the store: monotonically increasing per agent, across generations. */
  seq: number;
  /** ISO timestamp. */
  ts: string;
  /** Set for events produced inside a subagent (Task tool). */
  parentToolUseId?: string;
}

/**
 * Who wrote a message an agent received. The server knows it (every message is stored with its sender before it is written to the
 * agent) and stamps it on the item; the text is never asked.
 * - user: the user typed it
 * - parent: the agent's parent (a task or a follow-up); `agentId` and `name` say who
 * - agent: another agent's message or request; `agentId` and `name` say who
 * - console: the console itself (a note, a nudge, a worker's result: then `agentId` and `name` are the worker's)
 */
export interface MessageSource {
  origin: 'user' | 'parent' | 'agent' | 'console';
  agentId?: string;
  /** The sender's name when the message was taken up. */
  name?: string;
}

export interface UserMessageItem extends ItemBase {
  kind: 'user_message';
  /** Who wrote it. Missing on items stored before senders were recorded: the reader falls back to the text's prefix. */
  from?: MessageSource;
  /** May be empty when the message is only images. */
  text: string;
  /** Images sent with the message (see UserImageBlock for how they are stored). */
  images?: UserImageBlock[];
}

export interface AssistantTextItem extends ItemBase {
  kind: 'assistant_text';
  messageId: string;
  /** Index of the content block within the API message; matches `TranscriptDelta.blockIndex`. */
  blockIndex: number;
  text: string;
}

export interface ThinkingItem extends ItemBase {
  kind: 'thinking';
  messageId: string;
  blockIndex: number;
  /** May be empty (some models return redacted/empty thinking). */
  text: string;
  /** Only derivable when partial messages are on; null otherwise. */
  durationMs: number | null;
}

export interface ToolCallItem extends ItemBase {
  kind: 'tool_call';
  toolUseId: string;
  name: string;
  input: Record<string, unknown>;
  /** ISO timestamp. */
  startedAt: string;
}

export interface ToolResultItem extends ItemBase {
  kind: 'tool_result';
  toolUseId: string;
  ok: boolean;
  /** Truncated preview of the result text. */
  preview: string;
  /** Length in characters of the full result text. */
  fullLength: number;
  durationMs: number | null;
}

export interface TurnEndItem extends ItemBase {
  kind: 'turn_end';
  usage: TurnUsage;
  durationMs: number | null;
  isError: boolean;
  /** "success" | "error_max_turns" | ... */
  subtype: string;
  /** Final text of the turn (empty for local commands). */
  resultText: string;
  /** Estimated cost of this turn (delta of the cumulative figure). */
  costUsd: number;
  /** Set to "compact" for the result of a /compact command. */
  localCommand?: string;
}

/** Process lifecycle and CLI status: started, resumed, stopped, compacting, compacted. */
export interface StatusItem extends ItemBase {
  kind: 'status';
  status: string;
  detail?: string;
}

export interface CompactionItem extends ItemBase {
  kind: 'compaction';
  trigger: string;
  preTokens: number;
  postTokens: number;
  durationMs: number | null;
}

export interface ErrorItem extends ItemBase {
  kind: 'error';
  message: string;
}

/**
 * An accepted `deliver`: the report of the round that just ended, stored where it happened so the chat shows it there.
 * `continues` is set when the console sent the agent on with its own next step: `round` of `of` rounds on its own, and the step.
 */
export interface DeliveryItem extends ItemBase {
  kind: 'delivery';
  info: FinishedInfo;
  continues?: { round: number; of: number; step: string };
}

export type TranscriptItem =
  | UserMessageItem
  | DeliveryItem
  | AssistantTextItem
  | ThinkingItem
  | ToolCallItem
  | ToolResultItem
  | TurnEndItem
  | StatusItem
  | CompactionItem
  | ErrorItem;

/** A transcript item before the store assigns `seq`. */
export type NewTranscriptItem = TranscriptItem extends infer T ? (T extends TranscriptItem ? Omit<T, 'seq'> : never) : never;

/** One streaming chunk (only with --include-partial-messages). The final `assistant_text`/`thinking` item replaces the streamed buffer. */
export interface TranscriptDelta {
  messageId: string;
  blockIndex: number;
  kind: 'text' | 'thinking';
  text: string;
}
