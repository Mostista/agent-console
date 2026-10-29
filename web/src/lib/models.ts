import type { AgentMode, EffortLevel, PermissionMode } from '@console/shared';
import spriteList from '../../../assets/sprites.json';

export const MODELS = [
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
  { id: 'claude-opus-5-5', label: 'Opus 5.5' },
  { id: 'claude-fable-5-1', label: 'Fable 5.1' },
] as const;

export function modelLabel(id: string): string {
  return MODELS.find((m) => m.id === id)?.label ?? id;
}

export const EFFORTS: readonly EffortLevel[] = ['low', 'medium', 'high'];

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
