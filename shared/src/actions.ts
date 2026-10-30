import type { UpdateAgentRequest } from './api.js';

/** Types for the right-click menu actions (server/src/routes/agent-actions.ts). */

/** Prompt sent by "Ask for a status update". */
export const STATUS_REQUEST_PROMPT = 'Reply with a one-line status update only.';

/** Instruction sent by "Talk to another agent…". */
export function formatTalkInstruction(targetName: string, topic: string): string {
  return `Talk to ${targetName} about: ${topic}. Use the message tool.`;
}

/** Instruction sent by "Message its team…" and the batch "Message all…" (the text is the user's own). */
export function formatTeamInstruction(teamNames: readonly string[], text: string): string {
  return `Use the message tool to send this to ${teamNames.join(', ')}: ${text}`;
}

export interface StatusRequestResponse {
  /** The agent's reply, one line. */
  text: string;
}

/** One row of the "Talk to another agent" picker: the routing rules' verdict for this sender and target. */
export interface TalkTarget {
  id: string;
  name: string;
  allowed: boolean;
  /** Why not, when `allowed` is false. */
  reason: string | null;
}

export interface CwdCheckRequest {
  path: string;
}

/** `ok`: usable as is. `missing`: absolute and valid, but it does not exist (the UI offers to create it). `invalid`: cannot be used. */
export interface CwdCheckResponse {
  status: 'ok' | 'missing' | 'invalid';
  /** Normalised path (set unless invalid). */
  path: string | null;
  message: string | null;
}

export interface SetCwdRequest {
  /** Absolute folder, or null to go back to the global workspace folder. */
  path: string | null;
  /** Create the folder when it does not exist. */
  create?: boolean;
}

export interface SetWorkspaceAllRequest {
  path: string;
  create?: boolean;
}

export interface SetWorkspaceAllResponse {
  /** Agents whose own folder override was cleared. */
  cleared: number;
}

export type BatchAction =
  | { action: 'pause' }
  | { action: 'resume' }
  | { action: 'stop' }
  | { action: 'delete' }
  | { action: 'update'; patch: UpdateAgentRequest }
  | { action: 'cwd'; path: string | null; create?: boolean }
  | { action: 'message'; text: string };

export type BatchActionName = BatchAction['action'];

export type BatchRequest = BatchAction & { ids: string[] };

export interface BatchResult {
  id: string;
  ok: boolean;
  error: string | null;
}

export interface BatchResponse {
  results: BatchResult[];
}
