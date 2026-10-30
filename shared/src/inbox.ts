/** Inbox: requests, suggestions and approvals that agents put in front of the user (BUILD-PLAN 2.2). */

/**
 * - approval: the agent wants a yes/no. A permission prompt (`blocking`, answered with approve/deny) or a `request` of kind "approval" (accept/veto)
 * - question: the agent asks something
 * - suggestion: the agent proposes something
 * - system: a quiet note from the console itself (for example a rate-limited message); never needs an answer
 */
export type InboxKind = 'approval' | 'question' | 'suggestion' | 'system';

/** "expired": a blocking approval whose agent stopped before it was answered. System notes are stored as "expired" too (nothing to answer). */
export type InboxStatus = 'pending' | 'accepted' | 'vetoed' | 'approved' | 'denied' | 'expired';

/** accept/veto answer a non-blocking request; approve/deny answer a blocking permission prompt. */
export type InboxDecision = 'accept' | 'veto' | 'approve' | 'deny';

export interface InboxItem {
  id: string;
  /** The agent that asked. */
  agentId: string;
  kind: InboxKind;
  title: string;
  detail: string | null;
  /** For permission prompts: the tool the agent wants to use (for example "Bash"). */
  tool: string | null;
  status: InboxStatus;
  /** The user's comment, sent with the decision. */
  comment: string | null;
  createdAt: string;
  resolvedAt: string | null;
  /** True for a permission prompt: the agent's tool call waits for the answer. Everything else never blocks. */
  blocking: boolean;
}

export interface ResolveInboxRequest {
  decision: InboxDecision;
  comment?: string;
}

export interface ResolveInboxResponse {
  item: InboxItem;
}

/** Progress markers an agent sets for itself (the `milestones` tool). Drives the segmented bar on its graph node. */
export interface Milestones {
  /** 3 to 7 short labels. */
  items: string[];
  /** Indexes into `items` that are finished. */
  done: number[];
  /** Index being worked on now, or null when everything is done. */
  current: number | null;
}

export const MIN_MILESTONES = 3;
export const MAX_MILESTONES = 7;

/** Every request whose answer the user has not given yet and that the user can act on. */
export function isPendingForUser(item: InboxItem): boolean {
  return item.status === 'pending';
}
