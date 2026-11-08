/**
 * Scenario `revisit` (docs/efficiency-plan.md decision 8): the orchestrator finishes, the user comes back with a change, and the
 * same orchestrator should revive the right (retired) worker instead of spawning a new one, retire it again and finish a second time.
 * Pure functions over RunData, tested with hand-written fixtures. The harness half (reviving the orchestrator, sending the message,
 * waiting for the second finish) is in run.ts.
 */
import type { AgentSummary, TimelineEvent, TranscriptItem } from '@console/shared';
import { finishOutcomes, isRefused, isTool, resultOf, toolCalls } from './tx.js';
import type { CriterionResult, RunData } from './types.js';

/** What the simulated user types once the orchestrator has finished and been revived. */
export const REVISIT_MESSAGE = 'Change: the history panel must also show the date and time of each calculation and have a Clear history button. Use your team.';

/** The start of REVISIT_MESSAGE a transcript line is recognised by. */
const REVISIT_NEEDLE = 'Change: the history panel';

/** The user's change request in the orchestrator's chat, after its first accepted `finish`. Undefined when either never happened. */
export function changeMessageOf(items: readonly TranscriptItem[]): { seq: number; ts: string; firstFinishSeq: number } | undefined {
  const first = finishOutcomes(items).accepted[0];
  if (!first) return undefined;
  const msg = items.find((i): i is Extract<TranscriptItem, { kind: 'user_message' }> => i.kind === 'user_message' && i.seq > first.seq && i.text.includes(REVISIT_NEEDLE));
  return msg ? { seq: msg.seq, ts: msg.ts, firstFinishSeq: first.seq } : undefined;
}

const orchItems = (run: RunData): readonly TranscriptItem[] => run.transcripts[run.orchestrator.config.id] ?? [];

const REVIVED_REPLY = /\(revived\s+([^)\s]+)\)/i;
const SPAWN_STARTED = /^started\b/i;

export interface RevisitFacts {
  /** The change request reached the orchestrator after its first accepted finish. */
  changeSent: boolean;
  /** Names of the workers the orchestrator revived after the change request (reply `ok (revived X)`, or a `revived` timeline event). */
  revived: string[];
  /** Accepted `spawn` calls after the change request. */
  newSpawns: string[];
  acceptedFinishes: number;
  refusedFinishes: number;
}

const timelineName = (run: RunData, agentId: string): string => run.subagents.find((s) => s.config.id === agentId)?.config.name ?? agentId;

export function revisitFacts(run: RunData): RevisitFacts {
  const items = orchItems(run);
  const { accepted, refused } = finishOutcomes(items);
  const change = changeMessageOf(items);
  const revived = new Set<string>();
  const newSpawns: string[] = [];
  if (change) {
    for (const call of toolCalls(items)) {
      if (call.seq < change.seq) continue;
      const res = resultOf(items, call.toolUseId);
      if (isTool(call, 'message')) {
        const m = REVIVED_REPLY.exec(res?.preview ?? '');
        if (m && res?.ok !== false) revived.add(m[1] as string);
      } else if (isTool(call, 'spawn') && res && res.ok && SPAWN_STARTED.test(res.preview.trim())) {
        newSpawns.push(typeof call.input.name === 'string' ? call.input.name : '?');
      }
    }
    // Journal evidence: the harness only revives the orchestrator itself, so a `revived` event on a worker after the request is the parent's doing.
    for (const sub of run.subagents) {
      const events: TimelineEvent[] = run.timelines?.[sub.config.id] ?? [];
      if (events.some((e) => e.kind === 'revived' && Date.parse(e.at) >= Date.parse(change.ts))) revived.add(timelineName(run, sub.config.id));
    }
  }
  return { changeSent: change !== undefined, revived: [...revived], newSpawns, acceptedFinishes: accepted.length, refusedFinishes: refused.length };
}

/** `revived`: after the change request a retired worker was messaged back to life, and no new worker was spawned instead of it. */
export function revivedCriterion(run: RunData): CriterionResult {
  const f = revisitFacts(run);
  if (!f.changeSent) return { id: 'revived', ok: false, detail: 'the change request never reached the orchestrator (no accepted finish, or the revive / message failed)' };
  if (f.revived.length > 0) return { id: 'revived', ok: true, detail: `revived ${f.revived.join(', ')} after the change request${f.newSpawns.length > 0 ? `; also spawned ${f.newSpawns.join(', ')}` : ''}` };
  if (f.newSpawns.length > 0) return { id: 'revived', ok: false, detail: `spawned ${f.newSpawns.join(', ')} for the change and revived no retired worker` };
  return { id: 'revived', ok: true, detail: 'no worker revived and none spawned: the orchestrator made the change itself' };
}

/** `retired`: at least one worker was retired, by a `team` retire call, by the parent's finish (a worker on the shelf), or per the journal. */
export function retiredCriterion(run: RunData): CriterionResult {
  const items = orchItems(run);
  const retiredByTeam = toolCalls(items).filter((c) => {
    if (!isTool(c, 'team')) return false;
    const list = c.input.retire;
    if (!Array.isArray(list) || list.length === 0) return false;
    const res = resultOf(items, c.toolUseId);
    return res !== undefined && !isRefused(res, /^ok\b/i);
  });
  const onShelf = run.subagents.filter((s) => s.finished != null).map((s) => s.config.name);
  const journal = run.subagents.filter((s) => (run.timelines?.[s.config.id] ?? []).some((e) => e.kind === 'finished' && /retired by/i.test(e.text))).map((s) => s.config.name);
  const parts = [
    retiredByTeam.length > 0 ? `${retiredByTeam.length} team retire call(s)` : '',
    onShelf.length > 0 ? `on the shelf at the end: ${onShelf.join(', ')}` : '',
    journal.length > 0 ? `"Retired by" in the journal for ${journal.join(', ')}` : '',
  ].filter(Boolean);
  return parts.length > 0 ? { id: 'retired', ok: true, detail: parts.join('; ') } : { id: 'retired', ok: false, detail: 'no worker was retired: none on the shelf, no team retire call, no "Retired by" in the journal' };
}

/** `finish-twice`: two accepted `finish` calls, one before the change request and one after it. */
export function finishTwiceCriterion(run: RunData): CriterionResult {
  const f = revisitFacts(run);
  const items = orchItems(run);
  const change = changeMessageOf(items);
  const after = change ? finishOutcomes(items).accepted.filter((c) => c.seq > change.seq).length : 0;
  const ok = f.acceptedFinishes >= 2 && after >= 1;
  return {
    id: 'finish-twice',
    ok,
    detail: ok
      ? `${f.acceptedFinishes} accepted finishes, ${after} after the change request`
      : `${f.acceptedFinishes} accepted finish(es)${f.refusedFinishes > 0 ? ` and ${f.refusedFinishes} refused` : ''}; ${change ? `${after} after the change request` : 'the change request never arrived'}${run.timedOut ? ' (run timed out)' : ''}`,
  };
}

/** `app-after-change`: the calculator, the history with times and the Clear history button work in the final app. */
export function appAfterChangeCriterion(run: RunData): CriterionResult {
  const o = run.outcome;
  if (!o) return { id: 'app-after-change', ok: false, detail: 'outcome check did not run' };
  return { id: 'app-after-change', ok: o.ok, detail: o.detail };
}

export function revisitCriteria(run: RunData): CriterionResult[] {
  return [revivedCriterion(run), retiredCriterion(run), finishTwiceCriterion(run), appAfterChangeCriterion(run)];
}

/**
 * Seqs the single-finish criteria must leave alone in a revisit run: between the first accepted finish and the change request the
 * orchestrator rightly says the app is done. Undefined for any other run.
 */
export function revisitGap(run: RunData): { from: number; to: number } | undefined {
  if (!run.scenario.expect?.revisit) return undefined;
  const c = changeMessageOf(orchItems(run));
  return c ? { from: c.firstFinishSeq, to: c.seq } : undefined;
}

/**
 * `--revisit-delay`: how much of the user's absence is left. `readySince` is when the orchestrator was first seen finished and idle;
 * the change request goes out once this reaches 0 (immediately when `delayMin` is 0).
 */
export function revisitWaitLeftMs(readySince: number, now: number, delayMin: number): number {
  return Math.max(0, readySince + Math.round(delayMin * 60_000) - now);
}

/** The harness side of the scenario: the user comes back once the orchestrator has finished (on the shelf) and is no longer busy. */
export function readyToRevisit(orch: Pick<AgentSummary, 'finished' | 'status'>): boolean {
  const busy = orch.status.state === 'starting' || orch.status.state === 'working' || orch.status.queued > 0;
  return orch.finished != null && !busy;
}
