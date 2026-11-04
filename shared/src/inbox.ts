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
  /** Permission prompts: the agent's own `description` of what it is doing. Shown apart from the real input, labelled "agent says:". */
  agentSays: string | null;
  /** Permission prompts: the input was longer than the card shows (`detail` has the head and the tail with the middle cut). */
  longInput: boolean;
  /** The user accepted or vetoed, but handing the answer to the agent failed. The card offers a retry. */
  deliveryFailed: boolean;
  /** Questions: the choices the agent offers (2 to MAX_REQUEST_OPTIONS). The user picks one or writes their own answer. Null or missing: free text only. */
  options?: string[] | null;
  /** Questions: the user's answer (one of `options`, or their own text). Null until answered. */
  answer?: string | null;
  /**
   * 'chat': the console made this question card from an agent's plain chat message (its turn ended asking the user something),
   * not from the `request` tool. Answering it sends the answer as a plain user message; the user typing in the agent's chat resolves
   * it (answer "(replied in chat)"). Null or missing: a normal request or permission prompt.
   */
  source?: 'chat' | null;
}

/** The answer recorded on a chat-made question card when the user replied in the agent's chat instead of on the card. */
export const REPLIED_IN_CHAT = '(replied in chat)';

/** Most choices a question may offer. */
export const MAX_REQUEST_OPTIONS = 6;

/** Longest input a permission card shows in full. Longer input shows the start and the end, with the size of the cut in between. */
export const APPROVAL_DISPLAY_LIMIT = 1600;
/** Characters kept at each end of a long input. */
export const APPROVAL_DISPLAY_EDGE = 700;

/** What a permission card shows for `input`: all of it when short, else the head and the tail around "… N chars hidden …". */
export function displayLongInput(input: string): { text: string; long: boolean } {
  if (input.length <= APPROVAL_DISPLAY_LIMIT) return { text: input, long: false };
  const hidden = input.length - 2 * APPROVAL_DISPLAY_EDGE;
  return { text: `${input.slice(0, APPROVAL_DISPLAY_EDGE)}\n… ${hidden} chars hidden …\n${input.slice(-APPROVAL_DISPLAY_EDGE)}`, long: true };
}

export interface ResolveInboxRequest {
  decision: InboxDecision;
  comment?: string;
  /**
   * Questions: the user's answer, sent with decision 'accept' (one of the item's options, or the user's own text).
   * The agent receives: `[console] Your question "<title>" was answered: <answer>` (plus `Comment: …` when given).
   * 'veto' on a question means "don't ask, decide yourself": `[console] The user skipped your question "<title>"; decide yourself.`
   */
  answer?: string;
}

export interface ResolveInboxResponse {
  item: InboxItem;
}

/**
 * The board (docs/looping-plan.md 3.1): the agent's work items, owned by the server and changed only through the `board` tool
 * (`milestones` is kept as an alias). Items are added at any time, so the total can grow; dropped items stay in the list (history)
 * but count for nothing. Drives the segmented bar on the graph node and the Board tab of the panel.
 */
export type BoardStatus = 'todo' | 'doing' | 'done' | 'blocked' | 'dropped';

export const BOARD_STATUSES: readonly BoardStatus[] = ['todo', 'doing', 'done', 'blocked', 'dropped'];

export interface BoardItem {
  /** Server-assigned, never reused: "b1", "b2", ... */
  id: string;
  title: string;
  status: BoardStatus;
  /** The agent (by name) working on it: the agent itself, or one of its workers. */
  owner?: string;
  /** One line: why it is blocked, what was found. */
  note?: string;
  /** `finish` closed it because the agent never marked it done. */
  closedAtFinish?: boolean;
}

export interface Board {
  items: BoardItem[];
  /** The number the next item id is made from. */
  next: number;
}

/** The alias `milestones` `set` still takes 3 to 7 labels (the pinned protocol note says 3-5). */
export const MIN_MILESTONES = 3;
export const MAX_MILESTONES = 7;
/** Most items a board holds, dropped ones included. */
export const MAX_BOARD_ITEMS = 100;

/** The items that count: everything not dropped, in board order. */
export function activeItems(board: Board | null | undefined): BoardItem[] {
  return board ? board.items.filter((i) => i.status !== 'dropped') : [];
}

/** True for an item that is still to be done (todo, doing or blocked). */
export const isOpenItem = (item: BoardItem): boolean => item.status === 'todo' || item.status === 'doing' || item.status === 'blocked';

/** The bar's and the replies' numbers: done over the total of active items, plus how many are blocked or being worked on. */
export function boardCounts(board: Board | null | undefined): { done: number; total: number; blocked: number; doing: number; open: number } {
  const items = activeItems(board);
  const count = (s: BoardStatus) => items.filter((i) => i.status === s).length;
  const done = count('done');
  return { done, total: items.length, blocked: count('blocked'), doing: count('doing'), open: items.length - done };
}

/** Every request whose answer the user has not given yet and that the user can act on. */
export function isPendingForUser(item: InboxItem): boolean {
  return item.status === 'pending';
}
