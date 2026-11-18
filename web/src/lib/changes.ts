/** Pure helpers for the Files tab and the finish card's "Files changed" and "Checked by the console" sections. */
import type { AgentSummary, ChangedFile, DiffPart, PageCheck } from '@console/shared';

const MINUS = '−';

/** "+12 −3", "+12", "−3"; "" when both are 0. Uses the real minus sign U+2212. */
export function lineCounts(added: number, removed: number): string {
  const parts: string[] = [];
  if (added > 0) parts.push(`+${added}`);
  if (removed > 0) parts.push(`${MINUS}${removed}`);
  return parts.join(' ');
}

/** Distinct agent names of a file's edits, in first-seen order. */
export function changedBy(file: ChangedFile): string[] {
  const out: string[] = [];
  for (const e of file.edits) if (!out.includes(e.agentName)) out.push(e.agentName);
  return out;
}

/** "3 files changed" / "1 file changed". */
export function filesHeadline(count: number): string {
  return `${count} ${count === 1 ? 'file' : 'files'} changed`;
}

/** One line for a page check. */
export function checkLine(check: PageCheck): string {
  if (check.ok) {
    return check.mode === 'syntax-only' ? 'scripts parse; not opened, no headless browser is installed (npm run setup)' : 'loads with no errors';
  }
  if (check.mode === 'none') return `could not be checked${check.errors[0] ? `: ${check.errors[0]}` : ''}`;
  const n = check.found;
  return `${n} ${n === 1 ? 'error' : 'errors'}`;
}

/** A page check needs the user's eye: it found errors (mode other than 'none'). */
export function checkNeedsUser(check: PageCheck): boolean {
  return !check.ok && check.mode !== 'none';
}

/** Which agents' activity should refresh the list: the agent and every agent whose config.spawnedBy is it. */
export function scopeIds(agents: Record<string, AgentSummary>, id: string): string[] {
  const ids = [id];
  for (const a of Object.values(agents)) if (a.config.spawnedBy === id && a.config.id !== id) ids.push(a.config.id);
  return ids;
}

/**
 * A string that changes whenever anyone in scope did something: per agent its work state, its tokens (they move at a turn end)
 * and what it is doing right now (`activity` from the store, which moves with every tool call inside a turn).
 */
export function scopeStamp(agents: Record<string, AgentSummary>, ids: readonly string[], activity: Record<string, string> = {}): string {
  return ids
    .map((id) => {
      const a = agents[id];
      return a ? `${id}:${a.status.work}:${a.status.tokensUsedTotal}:${activity[id] ?? ''}` : `${id}:-`;
    })
    .join(' ');
}

/** The part header: "builder · Edit" / "builder · Write (new file)" / "builder · Write (replaced the file)". */
export function partTitle(part: Pick<DiffPart, 'agentName' | 'tool' | 'created'>): string {
  const tool = part.tool === 'Write' ? `Write (${part.created ? 'new file' : 'replaced the file'})` : part.tool;
  return `${part.agentName} · ${tool}`;
}
