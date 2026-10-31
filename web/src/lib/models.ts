import type { AgentMode, PermissionMode } from '@console/shared';
import spriteList from '../../../assets/sprites.json';

// Models, efforts and roles live in @console/shared (one list for server and UI).
export { CURRENT_MODELS, EFFORT_OPTIONS, MODELS, OLDER_MODELS, PICKER_ROLES, ROLE_INFO, effortLabel, findModel, modelLabel, roleName, supportsFastMode } from '@console/shared';
export type { ModelInfo } from '@console/shared';

/** Model and sprite a new agent of each role starts with. Mirrors server/src/agent/roles.ts. */
export const ROLE_DEFAULTS: Record<'orchestrator' | 'worker' | 'reviewer' | 'none', { model: string; sprite: string }> = {
  orchestrator: { model: 'claude-sonnet-5-5', sprite: 'wizard' },
  worker: { model: 'claude-sonnet-5-5', sprite: 'knight' },
  reviewer: { model: 'claude-sonnet-5-5', sprite: 'sage' },
  none: { model: 'claude-sonnet-5-5', sprite: 'knight' },
};

export const TOKEN_MODES: ReadonlyArray<{ id: AgentMode; label: string; tag: string | null; text: string }> = [
  {
    id: 'off',
    label: 'Off',
    tag: null,
    text: 'Full Claude Code: all tools, your skills and MCP servers. ~26k tokens of setup on every step.',
  },
  {
    id: 'lean',
    label: 'Lean',
    tag: 'recommended',
    text: "Claude's normal coding instructions with 6 core tools. ~6k tokens of setup per step. Can't browse the web, use your skills or other MCP servers.",
  },
  {
    id: 'ultra',
    label: 'Ultra-lean',
    tag: 'experimental',
    text: "Lean with a short 5-sentence instruction instead of Claude's full one. ~5k per step. May be weaker on hard tasks.",
  },
];

export const PERMISSION_OPTIONS: ReadonlyArray<{ mode: PermissionMode; label: string }> = [
  { mode: 'bypassPermissions', label: 'Bypass' },
  { mode: 'manual', label: 'Default' },
  { mode: 'acceptEdits', label: 'Accept edits' },
  { mode: 'plan', label: 'Plan' },
];

export interface SpriteInfo {
  id: string;
  file: string;
  label: string;
  tags: string[];
}

export const SPRITES: readonly SpriteInfo[] = spriteList;

export function spriteUrl(id: string): string {
  const s = SPRITES.find((x) => x.id === id);
  return `/${s?.file ?? `sprites/${id}.png`}`;
}

export const HANDOFF_MIN = 50_000;
export const HANDOFF_MAX = 300_000;
export const HANDOFF_DEFAULT = 100_000;

/** Plain one-line explanations for the composer's token-mode menu (the Settings tab has the long form). */
export const MODE_SHORT: Record<AgentMode, string> = {
  off: 'Full Claude Code: all tools, your skills and MCP servers. ~26k tokens of setup per step.',
  lean: "Claude's normal instructions with 6 core tools. ~6k tokens per step. No web, skills or other MCP servers.",
  ultra: 'Lean with a short instruction instead of the full one. ~5k per step. Experimental.',
};

export const MODE_LABEL: Record<AgentMode, string> = { off: 'full', lean: 'lean', ultra: 'ultra-lean' };

/** Context window as "1M" / "200k". */
export function formatWindow(tokens: number): string {
  return tokens >= 1_000_000 ? `${tokens / 1_000_000}M` : `${Math.round(tokens / 1000)}k`;
}

/** Longest hint shown when a model change will re-read the conversation once at full price. */
export const MODEL_SWITCH_NOTE = 'switching model re-reads the conversation once';

/** Reasons the CLI gives for fast mode being off, in plain words. */
export function fastModeReasonText(reason: string | null): string {
  switch (reason) {
    case 'extra_usage_disabled':
      return 'Usage credits are off on your account (claude.ai Settings > Usage). Fast mode is billed from them.';
    case null:
      return 'The CLI reports fast mode is off.';
    default:
      return `The CLI reports fast mode is off (${reason}).`;
  }
}
