/**
 * The orchestrator's milestone state, read from the SERVER (`agent.status.board` as it changed over the run; the board replaced the
 * milestones list in T8, docs/looping-plan.md, and a snapshot is its active items with the done ones as indexes), not from the
 * agent's tool calls: the agent may set them with `milestones` (`done: N`, `done: [i, j]` in any order, or `completed: n`) or with Claude's TodoWrite, and the
 * criteria must not care which. When a run has no recorded server history (old fixtures, tests), the agent's own calls are
 * replayed instead, understanding all three spellings.
 */
import { activeItems, type AgentSummary, type Board, type TranscriptItem } from '@console/shared';

/** The inverse, for fixtures: a board from titles, done indexes and the current one. */
export function boardFromSnapshot(m: { items: string[]; done: number[]; current: number | null }): Board {
  return { items: m.items.map((title, i) => ({ id: `b${i + 1}`, title, status: m.done.includes(i) ? 'done' : m.current === i ? 'doing' : 'todo' })), next: m.items.length + 1 };
}

/** A board as the older snapshot shape the criteria score: active titles in order, done ones as indexes. */
export function snapshotOf(board: Board): { items: string[]; done: number[] } {
  const items = activeItems(board);
  return { items: items.map((i) => i.title), done: items.map((i, idx) => (i.status === 'done' ? idx : -1)).filter((i) => i >= 0) };
}
import { isTool, resultOf, toolCalls } from './tx.js';
import type { MilestoneSnapshot, RunData } from './types.js';

/** Snapshots from a stream of recorded websocket messages (`{ t, type: 'agent.updated', agent }` lines of ws-events.jsonl): one per change of the agent's milestones. */
export function historyFromEvents(events: Iterable<{ t?: string; type?: string; agent?: Pick<AgentSummary, 'config' | 'status'> }>, agentId: string): MilestoneSnapshot[] {
  const out: MilestoneSnapshot[] = [];
  let last = 'null';
  for (const ev of events) {
    if (ev.type !== 'agent.updated' || ev.agent?.config.id !== agentId || !ev.t) continue;
    const m = ev.agent.status.board;
    const key = JSON.stringify(m ?? null);
    if (key === last) continue;
    last = key;
    if (m) out.push({ at: ev.t, ...snapshotOf(m) });
  }
  return out;
}

/** The agent's `milestones` / TodoWrite calls replayed with the server's rules, as snapshots (time = the call's). */
export function replayMilestones(items: readonly TranscriptItem[]): MilestoneSnapshot[] {
  const out: MilestoneSnapshot[] = [];
  let cur: { items: string[]; done: Set<number> } | null = null;
  const push = (at: string): void => {
    if (!cur) return;
    const snap: MilestoneSnapshot = { at, items: [...cur.items], done: [...cur.done].sort((a, b) => a - b) };
    // One snapshot per distinct state (like the server's history): a call that changes nothing (the same ticks again) is no tick.
    const last = out.at(-1);
    if (last && last.items.join('\n') === snap.items.join('\n') && last.done.join(',') === snap.done.join(',')) return;
    out.push(snap);
  };
  for (const call of toolCalls(items)) {
    const res = resultOf(items, call.toolUseId);
    if (res && (!res.ok || /^error/i.test(res.preview.trim()))) continue;
    if (call.name === 'TodoWrite') {
      const todos = Array.isArray(call.input.todos) ? (call.input.todos as unknown[]) : [];
      const list = todos.filter((t): t is { content?: unknown; status?: unknown } => typeof t === 'object' && t !== null);
      const labels = list.map((t) => (typeof t.content === 'string' ? t.content : '')).filter((s) => s.trim() !== '');
      if (labels.length < 3) continue;
      cur = { items: labels.slice(0, 7), done: new Set() };
      list.forEach((t, i) => {
        if (t.status === 'completed' && i < (cur as { items: string[] }).items.length) (cur as { done: Set<number> }).done.add(i);
      });
      push(call.ts);
      continue;
    }
    if (!isTool(call, 'milestones')) continue;
    const input = call.input;
    if (Array.isArray(input.set)) {
      const list = input.set.filter((s): s is string => typeof s === 'string' && s.trim() !== '');
      if (list.length < 3 || list.length > 7) continue;
      cur = { items: list, done: new Set() };
    }
    if (!cur) continue;
    const count = cur.items.length;
    // `done: N` is the older argument: cumulative, marks 0..N. `completed: n` is the newer one: the first n are finished.
    // `done: [i, j]` ticks exactly those milestones, in any order (parallel work finishes out of order); what is done stays done.
    if (Array.isArray(input.done)) for (const i of input.done) if (typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < count) cur.done.add(i);
    if (typeof input.done === 'number' && Number.isInteger(input.done) && input.done >= 0) for (let i = 0; i <= Math.min(input.done, count - 1); i++) cur.done.add(i);
    if (typeof input.completed === 'number' && Number.isInteger(input.completed) && input.completed >= 0) for (let i = 0; i < Math.min(input.completed, count); i++) cur.done.add(i);
    push(call.ts);
  }
  return out;
}

/** The milestone history of a run: the server's when recorded, else the replay of the orchestrator's calls. */
export function milestoneHistory(run: RunData): MilestoneSnapshot[] {
  if (run.milestoneHistory && run.milestoneHistory.length > 0) return run.milestoneHistory;
  return replayMilestones(run.transcripts[run.orchestrator.config.id] ?? []);
}

/** The last snapshot at or before `at` (plus `slackMs` for clock skew between the websocket and the transcript). */
export function stateAt(history: readonly MilestoneSnapshot[], at: string, slackMs = 1000): MilestoneSnapshot | undefined {
  const limit = Date.parse(at) + slackMs;
  let found: MilestoneSnapshot | undefined;
  for (const s of history) if (Date.parse(s.at) <= limit) found = s;
  return found;
}

/** The state at the end of the run: the server's final status wins over the history. */
export function finalMilestones(run: RunData): { total: number; done: number } | null {
  const status = run.orchestrator.status.board;
  if (status) {
    const snap = snapshotOf(status);
    return { total: snap.items.length, done: snap.done.length };
  }
  const last = milestoneHistory(run).at(-1);
  return last ? { total: last.items.length, done: last.done.length } : null;
}
