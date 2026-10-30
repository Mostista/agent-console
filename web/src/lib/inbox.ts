/** Pure inbox helpers: ordering, counts, wording and relative times. No React, no I/O. */
import type { InboxDecision, InboxItem, InboxStatus } from '@console/shared';

/** Newest first. Ties (same millisecond) keep a stable order by id. */
export function sortNewestFirst(items: Iterable<InboxItem>): InboxItem[] {
  return [...items].sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1));
}

export const isPending = (i: InboxItem): boolean => i.status === 'pending';

/** Still needs the user: unanswered, or answered but the answer never reached the agent (the card offers a retry). */
export const needsUser = (i: InboxItem): boolean => i.status === 'pending' || i.deliveryFailed;

/** What still needs the user: pending items, newest first. */
export function pendingItems(items: Iterable<InboxItem>): InboxItem[] {
  return sortNewestFirst(items).filter(needsUser);
}

/** Handled items (answered, expired, system notes), most recently handled first. */
export function handledItems(items: Iterable<InboxItem>): InboxItem[] {
  return [...items]
    .filter((i) => !needsUser(i))
    .sort((a, b) => {
      const ta = a.resolvedAt ?? a.createdAt;
      const tb = b.resolvedAt ?? b.createdAt;
      return ta === tb ? (a.id < b.id ? 1 : -1) : ta < tb ? 1 : -1;
    });
}

/** Pending items per agent. */
export function pendingCounts(items: Iterable<InboxItem>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const i of items) if (needsUser(i)) out[i.agentId] = (out[i.agentId] ?? 0) + 1;
  return out;
}

/** True when the agent has a permission prompt open: its tool call is waiting on the user. */
export function hasBlockingPending(items: Iterable<InboxItem>, agentId: string): boolean {
  for (const i of items) if (i.agentId === agentId && i.blocking && isPending(i)) return true;
  return false;
}

/** The verb on a card head: "<agent> requests / asks / suggests / needs approval". */
export function kindVerb(item: Pick<InboxItem, 'kind' | 'blocking'>): string {
  if (item.blocking) return 'needs approval';
  switch (item.kind) {
    case 'suggestion':
      return 'suggests';
    case 'question':
      return 'asks';
    case 'system':
      return 'noted';
    default:
      return 'requests';
  }
}

/** The label on a card in the agent's Requests tab (the agent is already known there). */
export function kindNoun(item: Pick<InboxItem, 'kind' | 'blocking'>): string {
  if (item.blocking) return 'Approval';
  switch (item.kind) {
    case 'suggestion':
      return 'Suggestion';
    case 'question':
      return 'Question';
    case 'system':
      return 'Note';
    default:
      return 'Request';
  }
}

/** The two buttons: [primary, secondary]. Permission prompts say Approve / Deny, everything else Accept / Veto. */
export function decisionButtons(item: Pick<InboxItem, 'blocking'>): [{ decision: InboxDecision; label: string }, { decision: InboxDecision; label: string }] {
  return item.blocking
    ? [
        { decision: 'approve', label: 'Approve' },
        { decision: 'deny', label: 'Deny' },
      ]
    : [
        { decision: 'accept', label: 'Accept' },
        { decision: 'veto', label: 'Veto' },
      ];
}

const STATUS_LABEL: Record<InboxStatus, string> = {
  pending: 'Pending',
  accepted: 'Accepted',
  vetoed: 'Vetoed',
  approved: 'Approved',
  denied: 'Denied',
  expired: 'Expired',
};

const ANSWER_STATUS: Record<InboxDecision, InboxStatus> = { accept: 'accepted', veto: 'vetoed', approve: 'approved', deny: 'denied' };

/** The status an answer will have once the server confirms it. Lets a card show the answer before the server replies. */
export function answeredStatus(decision: InboxDecision): InboxStatus {
  return ANSWER_STATUS[decision];
}

/** Tag on a handled item. System notes read "Note" (they are stored as expired because nothing can be answered). */
export function statusTag(item: Pick<InboxItem, 'status' | 'kind'> & { deliveryFailed?: boolean }): { label: string; tone: 'ok' | 'no' | 'muted' } {
  if (item.kind === 'system') return { label: 'Note', tone: 'muted' };
  if (item.deliveryFailed) return { label: 'Delivery failed', tone: 'no' };
  const tone = item.status === 'vetoed' || item.status === 'denied' ? 'no' : item.status === 'expired' ? 'muted' : 'ok';
  return { label: STATUS_LABEL[item.status], tone };
}

/** "just now", "5m ago", "3h ago", "2d ago". Future or unparsable times read "just now" / empty. */
export function relativeTime(iso: string | null | undefined, now: number): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
