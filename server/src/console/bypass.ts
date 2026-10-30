import type { InboxItem, PermissionMode } from '@console/shared';

/** Shown on a permission card that the Bypass switch approved while it was waiting (the card's `comment`). */
export const AUTO_APPROVED_COMMENT = 'Auto-approved: Bypass permissions was switched on.';

/** True when the global switch means "nothing asks the user". */
export function isBypass(mode: PermissionMode | string): boolean {
  return mode === 'bypassPermissions';
}

/**
 * The items that switching to Bypass approves: permission prompts (blocking approvals) still waiting for an answer.
 * Questions, suggestions and `request` approvals are the agent asking the user something, so they stay.
 */
export function pendingPermissionPrompts(items: readonly InboxItem[]): InboxItem[] {
  return items.filter((i) => i.kind === 'approval' && i.blocking && i.status === 'pending');
}
