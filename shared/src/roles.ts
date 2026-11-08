import type { AgentConfig, AgentRole, EffortLevel } from './agent.js';

/** Roles offered in pickers, in order. 'governor' exists in the type only (phase 5) and is never offered. */
export const PICKER_ROLES = ['orchestrator', 'worker', 'reviewer', 'none'] as const satisfies readonly AgentRole[];
export type PickerRole = (typeof PICKER_ROLES)[number];

export const ROLE_INFO: Record<AgentRole, { label: string; description: string }> = {
  orchestrator: { label: 'Orchestrator', description: 'Creates and manages other agents' },
  worker: { label: 'Worker', description: 'Reports to an orchestrator' },
  reviewer: { label: 'Reviewer', description: "Reviews everyone's work" },
  none: { label: 'None', description: 'No role' },
  governor: { label: 'Governor', description: 'Reviews the team periodically (internal)' },
};

export const MAX_CUSTOM_ROLE = 40;

/** Name shown for an agent's role: the custom name for role "none" (falls back to "No role"). */
export function roleName(config: Pick<AgentConfig, 'role' | 'customRole'>): string {
  if (config.role === 'none') return config.customRole?.trim() || 'No role';
  return ROLE_INFO[config.role].label;
}

export interface EffortOption {
  id: EffortLevel;
  label: string;
  /** Muted hint, only on the two highest levels. */
  hint: string | null;
}

const HIGH_HINT = 'much more thinking; for hard problems';

export const EFFORT_OPTIONS: readonly EffortOption[] = [
  { id: 'low', label: 'low', hint: null },
  { id: 'medium', label: 'medium', hint: null },
  { id: 'high', label: 'high', hint: null },
  { id: 'xhigh', label: 'extra high', hint: HIGH_HINT },
  { id: 'max', label: 'max', hint: HIGH_HINT },
];

export function effortLabel(level: EffortLevel | null): string {
  if (level === null) return 'default (medium)';
  return EFFORT_OPTIONS.find((o) => o.id === level)?.label ?? level;
}
