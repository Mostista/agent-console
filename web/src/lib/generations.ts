/** Pure helpers for the gen pill's "Handoff chain" popover (mockup: renderGenPop). */
import type { AgentStatus, GenerationInfo } from '@console/shared';
import { formatClock, formatTokens } from './format';

export interface GenRow {
  gen: number;
  /** "11:40 → 12:55" or "since 14:02". */
  main: string;
  /** "handed off at 201k ctx", "memory cleared", "current · 42.1k ctx now". */
  sub: string;
  current: boolean;
}

/** One popover row per generation, oldest first, as the mockup words them. The last one is the current generation. */
export function genRows(list: readonly GenerationInfo[]): GenRow[] {
  return list.map((g) => {
    const start = formatClock(g.startedAt) || '?';
    if (g.endedAt !== null) {
      const end = formatClock(g.endedAt) || '?';
      const sub = g.reason === 'handoff' ? `handed off at ${formatTokens(g.contextTokens)} ctx` : 'memory cleared';
      return { gen: g.gen, main: `${start} → ${end}`, sub, current: false };
    }
    return { gen: g.gen, main: `since ${start}`, sub: `current · ${formatTokens(g.contextTokens)} ctx now`, current: true };
  });
}

/** The fetched chain with the current generation's live numbers from the agent's status, so the row does not go stale while open. */
export function withLiveCurrent(list: readonly GenerationInfo[], status: Pick<AgentStatus, 'generation' | 'contextTokens' | 'tokensThisGen'>): GenerationInfo[] {
  return list.map((g) => (g.endedAt === null && g.gen === status.generation ? { ...g, contextTokens: status.contextTokens, tokensUsed: status.tokensThisGen } : g));
}
