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

export interface PermissionOption {
  mode: PermissionMode;
  label: string;
  /** One plain line for the menu and tooltip. */
  hint: string;
}

/**
 * Every permission mode the server accepts, labelled one-to-one with its stored value. The first four are the
 * mockup's switch; Don't ask and Auto are reachable in Settings (and shown in the switch while one of them is set).
 */
export const PERMISSION_OPTIONS: ReadonlyArray<PermissionOption> = [
  { mode: 'bypassPermissions', label: 'Bypass', hint: 'Agents run everything without asking. Fastest, but nothing stops a mistake.' },
  { mode: 'manual', label: 'Default', hint: 'Agents ask you before running commands or editing files.' },
  { mode: 'acceptEdits', label: 'Accept edits', hint: 'File edits go through on their own. Commands and other actions still ask you.' },
  { mode: 'plan', label: 'Plan', hint: 'Agents only plan until you approve; spawned workers run in Default.' },
  { mode: 'dontAsk', label: "Don't ask", hint: 'Anything not already allowed is refused instead of asked about.' },
  { mode: 'auto', label: 'Auto', hint: 'A safety check approves routine actions; risky ones still ask you.' },
];

/** The modes the top-bar switch always offers (the mockup's four). */
const SWITCH_MODES: ReadonlySet<string> = new Set(['bypassPermissions', 'manual', 'acceptEdits', 'plan']);

export interface PermissionChoice {
  /** The stored value; a plain string because an unknown value must still be representable. */
  mode: string;
  label: string;
  hint: string;
}

/** The option for a stored value, or null when the value is not one we know. */
export function findPermission(mode: string | null | undefined): PermissionOption | null {
  return PERMISSION_OPTIONS.find((o) => o.mode === mode) ?? null;
}

/** What to call a stored mode. An unknown value shows its raw name, never another mode's label. */
export function permissionLabel(mode: string): string {
  return findPermission(mode)?.label ?? mode;
}

export function permissionHint(mode: string): string {
  return findPermission(mode)?.hint ?? 'Unrecognised mode, passed to Claude Code as it is.';
}

/** Options for the top-bar switch: the four fixed ones, plus the current mode when it is not among them (including an unknown raw value). */
export function switchPermissionOptions(current: string | null | undefined): PermissionChoice[] {
  const base: PermissionChoice[] = PERMISSION_OPTIONS.filter((o) => SWITCH_MODES.has(o.mode));
  if (!current || SWITCH_MODES.has(current)) return base;
  return [...base, { mode: current, label: permissionLabel(current), hint: permissionHint(current) }];
}

/** Options for the Settings list: every known mode, plus the current one when it is unknown. */
export function allPermissionOptions(current: string | null | undefined): PermissionChoice[] {
  const all: PermissionChoice[] = [...PERMISSION_OPTIONS];
  if (!current || findPermission(current)) return all;
  return [...all, { mode: current, label: permissionLabel(current), hint: permissionHint(current) }];
}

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
