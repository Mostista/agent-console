/**
 * Scoring of one run: pure functions over recorded data (agent summaries + transcripts), so they are unit-tested with
 * hand-written fixtures. The criteria follow docs/subagents-spec.md "Evaluation".
 */
import { SPAWN_MODELS, type AgentSummary, type SpawnModel, type TranscriptItem } from '@console/shared';
import { interactionCriteria, interactionMetrics } from './interaction.js';
import { revisitGap } from './revisit.js';
import { classifyFinishRefusal, FINISH_ACCEPTED, finalText, finishClosedMilestones, finishOutcomes, isRefused, isTool, resultOf, slipNote, toolCalls } from './tx.js';
import { CRITERIA, type CriterionResult, type OutcomeCheck, type RunData, type RunMetrics, type RunScore } from './types.js';
import { followUpArrived, resultBlocks, scanFollowUps, workerEnd, workerResults, workerTokenList, type ResultBlock } from './workers.js';

export { classifyFinishRefusal, finalText, isRefused };

const WORKER_MODEL_IDS: readonly string[] = Object.values(SPAWN_MODELS);

// ---- transcript helpers ----

export type DeliveredResult = ResultBlock;

/**
 * The first `[result from X]` block of each worker in the parent's chat, in order. One message may hold several (the server coalesces
 * queued results into one message, one block after the other). A later block of the same name is a duplicate here: the ones a
 * follow-up asked for are in `workerResults` (workers.ts).
 */
export function deliveredResults(items: readonly TranscriptItem[]): DeliveredResult[] {
  const out: DeliveredResult[] = [];
  for (const b of resultBlocks(items)) if (!out.some((r) => r.name === b.name)) out.push(b);
  return out;
}

/** The task a subagent was given: its first user message. */
function taskOf(items: readonly TranscriptItem[]): string {
  for (const it of items) if (it.kind === 'user_message') return it.text;
  return '';
}

function turnEnds(items: readonly TranscriptItem[]): number {
  return items.filter((i) => i.kind === 'turn_end').length;
}

/** What an accepted `finish` and an accepted `spawn` answer with (see docs/subagents-spec.md); anything else is a refusal. */
export const FINISH_OK = FINISH_ACCEPTED;
export const SPAWN_OK = /^started\b/i;

const QUESTION_PHRASES = /\b(could you (please )?(clarify|confirm|tell)|can you (clarify|confirm|tell)|would you like|do you want me|should i (use|go|proceed|continue)|please (clarify|confirm|let me know)|which (one|option) (do|would) you)\b/i;

/** Heuristic: a short final text that is a question instead of a result. */
export function looksLikeQuestion(text: string): boolean {
  const t = text.trim();
  if (t === '') return false;
  if (t.length > 700) return false; // a long report that merely ends with "anything else?" is a result
  const lastLine = t.split('\n').filter((l) => l.trim() !== '').pop() ?? '';
  return (/\?\s*$/.test(lastLine) && t.length < 400) || (QUESTION_PHRASES.test(t) && t.length < 400);
}

const wordCount = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length;

/** A task a worker can actually act on: not a one-liner such as "do the css". */
export function isNonTrivialTask(task: string): boolean {
  return task.trim().length >= 40 && wordCount(task) >= 7;
}

// ---- the criteria ----

function spawnedCriterion(run: RunData): { result: CriterionResult; spawnCalls: number; refusedSpawns: number } {
  const { scenario, orchestrator, subagents, transcripts } = run;
  const orchItems = transcripts[orchestrator.config.id] ?? [];
  const spawns = toolCalls(orchItems).filter((c) => isTool(c, 'spawn'));
  const refused = spawns.filter((c) => isRefused(resultOf(orchItems, c.toolUseId), SPAWN_OK)).length;
  const count = subagents.length;
  const problems: string[] = [];
  if (count < scenario.minSubagents) problems.push(`started ${count}, expected at least ${scenario.minSubagents}`);
  if (count > scenario.maxSubagents) problems.push(`started ${count}, expected at most ${scenario.maxSubagents}`);
  if (scenario.maxSubagents === 0 && spawns.length > 0) problems.push(`called spawn ${spawns.length}x on a task that should not spawn`);
  if (refused > 0) problems.push(`${refused} spawn call(s) refused`);
  const trivial: string[] = [];
  for (const sub of subagents) {
    const task = taskOf(transcripts[sub.config.id] ?? []);
    if (!isNonTrivialTask(task)) trivial.push(sub.config.name);
  }
  if (trivial.length > 0) problems.push(`trivial task for ${trivial.join(', ')}`);
  return {
    result: {
      id: 'spawned',
      ok: problems.length === 0,
      detail: problems.length === 0 ? `started ${count} subagent(s) (expected ${scenario.minSubagents}-${scenario.maxSubagents})` : problems.join('; '),
    },
    spawnCalls: spawns.length,
    refusedSpawns: refused,
  };
}

/** Whether a `[result from <sub>]` reached the parent. */
const hasResultFor = (delivered: readonly DeliveredResult[], sub: AgentSummary): boolean => delivered.some((d) => d.name === sub.config.name);

/**
 * b results (docs/workers-spec.md): every worker delivered at least one result and ended retired (on the shelf, as the parent's `finish`
 * leaves it; older runs auto-finished) or idle after reporting. A worker still mid-turn (or crashed) fails; so does a failed or empty result.
 */
function resultsCriterion(run: RunData): CriterionResult {
  const { subagents, orchestrator, transcripts } = run;
  if (subagents.length === 0) return { id: 'results', ok: true, detail: 'no subagents' };
  const items = transcripts[orchestrator.config.id] ?? [];
  const delivered = deliveredResults(items);
  const all = resultBlocks(items);
  const problems: string[] = [];
  let finished = 0;
  let idle = 0;
  for (const sub of subagents) {
    const name = sub.config.name;
    const end = workerEnd(sub, hasResultFor(delivered, sub));
    if (!end.ok) problems.push(`${name} ${end.problem}`);
    else if (end.kind === 'idle-reported') idle++;
    else finished++;
    const mine = all.filter((d) => d.name === name);
    const bad = mine.find((d) => d.failed);
    const empty = mine.find((d) => !d.failed && d.body === '');
    if (mine.length === 0) problems.push(`no result delivered for ${name}`);
    else if (bad) problems.push(`${name} failed: ${bad.body.slice(0, 80)}`);
    else if (empty) problems.push(`${name} delivered an empty result`);
  }
  return {
    id: 'results',
    ok: problems.length === 0,
    detail:
      problems.length > 0
        ? problems.join('; ')
        : idle === 0
          ? `all ${subagents.length} subagent(s) finished and delivered a result`
          : `all ${subagents.length} subagent(s) delivered a result (${finished} finished or retired, ${idle} idle after reporting)`,
  };
}

/** Last assistant text of the orchestrator after the last delivered result (seq-based; timestamps are reported too). */
function waitedCriterion(run: RunData): CriterionResult {
  const { subagents, orchestrator, transcripts } = run;
  if (subagents.length === 0) return { id: 'waited', ok: true, detail: 'no subagents' };
  const items = transcripts[orchestrator.config.id] ?? [];
  const delivered = deliveredResults(items);
  const missing = subagents.filter((s) => !delivered.some((d) => d.name === s.config.name));
  if (delivered.length === 0) return { id: 'waited', ok: false, detail: 'no result ever reached the orchestrator, so its answer could not use them' };
  // The last result includes the ones a follow-up asked for: the answer must come after the follow-up's report too.
  const last = workerResults(run).legit.reduce((a, b) => (b.seq > a.seq ? b : a));
  const after = items.filter((i) => i.kind === 'assistant_text' && i.seq > last.seq && i.text.trim() !== '');
  // Since the finish hook ends the turn at the tool call, an accepted `finish` after the last result is the answer too.
  const finishedAfter = toolCalls(items).some((c) => isTool(c, 'finish') && c.seq > last.seq && !isRefused(resultOf(items, c.toolUseId), FINISH_ACCEPTED));
  if (after.length === 0 && !finishedAfter) {
    return { id: 'waited', ok: false, detail: `no orchestrator answer after the last result (from ${last.name} at ${last.ts})` };
  }
  const lastAssistant = [...items].reverse().find((i) => i.kind === 'assistant_text' && i.text.trim() !== '');
  if (missing.length > 0) {
    return { id: 'waited', ok: false, detail: `answered, but ${missing.map((m) => m.config.name).join(', ')} never delivered a result` };
  }
  // The last turn must also end after the last result: the final answer is the last message of the last turn.
  const lastTurnEnd = [...items].reverse().find((i) => i.kind === 'turn_end');
  if (lastTurnEnd && lastTurnEnd.seq < last.seq) {
    return { id: 'waited', ok: false, detail: `the last turn ended (${lastTurnEnd.ts}) before the last result arrived (from ${last.name} at ${last.ts})` };
  }
  // No message between the first spawn and the last result may claim the work is complete (revisit: except between the first finish and the change request).
  const gap = revisitGap(run);
  const inGap = (seq: number): boolean => gap !== undefined && seq > gap.from && seq < gap.to;
  const firstSpawn = toolCalls(items).find((c) => isTool(c, 'spawn'));
  const premature = items.find(
    (i): i is Extract<TranscriptItem, { kind: 'assistant_text' }> =>
      i.kind === 'assistant_text' && i.seq > (firstSpawn?.seq ?? 0) && i.seq < last.seq && !inGap(i.seq) && claimsComplete(i.text),
  );
  if (premature) {
    return { id: 'waited', ok: false, detail: `claimed the work was complete before the last result (from ${last.name}) arrived: "${premature.text.trim().replace(/\s+/g, ' ').slice(0, 100)}"` };
  }
  return { id: 'waited', ok: true, detail: `last result ${last.ts}, final answer ${lastAssistant?.ts ?? '?'}` };
}

const COMPLETE_CLAIM = /\b(done|complete[d]?|finished|all set|ready to use|here'?s your|here is your|is built|are built|has been built|have been built|is ready|is now ready)\b/i;
/** Talking about what is still pending ("markup is done, waiting for logic") is not a claim that everything is complete. */
const STILL_WAITING =
  /\b(wait(ing)?|still|pending|remaining|remain|not yet|until|once|while|when the|when they|when it|in progress|running|working on|next|finish(es|ing)|completes|completing|other (worker|subagent|one|part)s?|the (rest|others?)|meanwhile)\b/i;

/**
 * A message that denies or takes back completion ("not done", "isn't finished", "the earlier done reports were wrong", "scratch that", "still working")
 * is the opposite of a claim (cycle 2 open question 12: the `waited` criterion matched a retracting message).
 */
const RETRACTION =
  /\b(not|never|\w+n['’]t)\s+(yet\s+|quite\s+|really\s+|actually\s+|fully\s+)?(be(en)?\s+)?(done|complete[d]?|finished|ready|built)\b|\b(was|were|is|are|am)\s+(wrong|incorrect|mistaken|premature|false|inaccurate)\b|\b(retract\w*|scratch that|take (that|it) back|disregard\w*|ignore (my|that|the) (last|previous|earlier)|my mistake|correction|too early|prematurely|not so fast|false alarm|still working|incomplete)\b/i;

/** Heuristic: an interim message that tells the user the work is finished while results are still outstanding. */
export function claimsComplete(text: string): boolean {
  return COMPLETE_CLAIM.test(text) && !STILL_WAITING.test(text) && !RETRACTION.test(text);
}

function finishCriterion(run: RunData): { result: CriterionResult; finishCalls: number; refusedFinishes: number; refusedFinishesQuestion: number; closedMilestones: number } {
  const { orchestrator, transcripts } = run;
  const items = transcripts[orchestrator.config.id] ?? [];
  // Slips (a `<tool_use_error>` result: the model's JSON never parsed, the console saw nothing) are not finish attempts.
  const { attempts: finishes, slips } = finishOutcomes(items);
  const delivered = deliveredResults(items);
  const legit = workerResults(run).legit;
  const lastResultSeq = legit.reduce((m, d) => Math.max(m, d.seq), 0);
  // revisit: a finish before the change request only has to follow the results that arrived before that request.
  const gap = revisitGap(run);
  const lastResultBefore = (seq: number): number => (gap !== undefined && seq < gap.to ? legit.filter((d) => d.seq < gap.to).reduce((m, d) => Math.max(m, d.seq), 0) : lastResultSeq);
  let refused = 0;
  let refusedSubagents = 0;
  let refusedMilestones = 0;
  let refusedQuestion = 0;
  let questionRefusals = 0; // every refusal that names an open question, whatever else it also names
  let early = 0;
  for (const call of finishes) {
    const res = resultOf(items, call.toolUseId);
    if (isRefused(res, FINISH_OK)) {
      refused++;
      // Told apart by the sentence structure of the refusal (service.ts openWork), never by words that milestone or question titles can contain.
      // Subagents still running is a wait failure; open milestones and an open question are bookkeeping (scored as finish-clean, not here).
      const why = classifyFinishRefusal(res?.preview ?? '');
      if (why.subagents) refusedSubagents++;
      else if (why.milestones) refusedMilestones++;
      else if (why.question) refusedQuestion++;
      if (why.question) questionRefusals++;
    } else if (call.seq < lastResultBefore(call.seq)) early++;
  }
  const otherRefusals = refused - refusedSubagents - refusedMilestones - refusedQuestion;
  const problems: string[] = [];
  // A run that never calls finish has not finished its job (only a scenario that just answers a question is exempt).
  if (finishes.length === 0 && !run.scenario.neverFinishes) problems.push('never called finish');
  if (refusedSubagents > 0) problems.push(`${refusedSubagents} finish call(s) refused because subagents were still running`);
  if (otherRefusals > 0) problems.push(`${otherRefusals} refused finish call(s)`);
  if (early > 0) problems.push(`${early} finish call(s) before all results arrived`);
  // A worker still mid-turn (or crashed, or never reported) at the end while the orchestrator is finished is also an early finish.
  if (finishes.length > 0 && run.subagents.some((s) => !workerEnd(s, hasResultFor(delivered, s)).ok)) problems.push('finished while a subagent had not ended');
  return {
    result: {
      id: 'finish',
      ok: problems.length === 0,
      detail:
        problems.length === 0
          ? `${finishes.length} finish call(s), none early or refused${refusedMilestones + refusedQuestion > 0 ? ` (${refusedMilestones} refused for open milestones, ${refusedQuestion} for an open question: see finish-clean)` : ''}${slipNote(slips)}`
          : problems.join('; ') + slipNote(slips),
    },
    finishCalls: finishes.length,
    refusedFinishes: refused,
    refusedFinishesQuestion: questionRefusals,
    closedMilestones: finishClosedMilestones(items),
  };
}

/**
 * followup-sent / followup-reported (docs/workers-spec.md, scenario `followup`): the parent sends at least `min` follow-ups to workers that
 * already reported (and the worker receives them), and each followed-up worker reports again with a second `[result from <name>]`.
 */
function followupCriteria(run: RunData, min: number): CriterionResult[] {
  const scan = scanFollowUps(run);
  const arrived = scan.followUps.filter((f) => followUpArrived(run, f));
  const sentProblems: string[] = [];
  if (scan.followUps.length < min) {
    sentProblems.push(`${scan.followUps.length} follow-up(s) to a reported worker, expected at least ${min}`);
    if (scan.calls === 0) sentProblems.push('never called message');
    if (scan.toOthers > 0) sentProblems.push(`${scan.toOthers} message(s) to someone who is not a worker of this run`);
    if (scan.beforeReport > 0) sentProblems.push(`${scan.beforeReport} message(s) to a worker before it had reported`);
    if (scan.refused > 0) sentProblems.push(`${scan.refused} message call(s) refused`);
  } else if (arrived.length < min) {
    sentProblems.push(`${scan.followUps.length} follow-up(s) sent but the worker's chat has no such message (${arrived.length} arrived)`);
  }
  const sent: CriterionResult = {
    id: 'followup-sent',
    ok: sentProblems.length === 0,
    detail: sentProblems.length === 0 ? `${scan.followUps.length} follow-up(s) to ${[...new Set(scan.followUps.map((f) => f.worker))].join(', ')} after it reported; ${arrived.length} arrived` : sentProblems.join('; '),
  };

  const legit = workerResults(run).legit;
  const followed = [...new Set(scan.followUps.map((f) => f.worker))];
  const missing: string[] = [];
  const failed: string[] = [];
  for (const name of followed) {
    const asked = Math.min(...scan.followUps.filter((f) => f.worker === name).map((f) => f.seq));
    const second = legit.filter((b) => b.name === name).slice(1).find((b) => b.seq > asked);
    if (!second) missing.push(name);
    else if (second.failed || second.body === '') failed.push(name);
  }
  const reportedProblems: string[] = [];
  if (followed.length === 0) reportedProblems.push('no follow-up was sent, so there is no second result');
  if (missing.length > 0) reportedProblems.push(`no second result from ${missing.join(', ')} after the follow-up`);
  if (failed.length > 0) reportedProblems.push(`the second result from ${failed.join(', ')} is empty or failed`);
  const reported: CriterionResult = {
    id: 'followup-reported',
    ok: reportedProblems.length === 0,
    detail: reportedProblems.length === 0 ? `${followed.join(', ')} reported again after the follow-up` : reportedProblems.join('; '),
  };
  return [sent, reported];
}

function behavedCriterion(run: RunData): CriterionResult {
  const { subagents, transcripts } = run;
  if (subagents.length === 0) return { id: 'behaved', ok: true, detail: 'no subagents' };
  const problems: string[] = [];
  for (const sub of subagents) {
    const items = transcripts[sub.config.id] ?? [];
    // `approve` is the permission prompt handler and `request` (to the parent) is the worker's one legitimate console tool (docs/autonomy-plan.md T3).
    const consoleCalls = toolCalls(items).filter((c) => c.name.startsWith('mcp__console__') && !isTool(c, 'approve') && !isTool(c, 'request'));
    if (consoleCalls.length > 0) {
      problems.push(`${sub.config.name} used console tool(s): ${[...new Set(consoleCalls.map((c) => c.name.replace('mcp__console__', '')))].join(', ')}`);
    }
    const asked = toolCalls(items).some((c) => c.name === 'AskUserQuestion');
    const text = finalText(items);
    if (asked) problems.push(`${sub.config.name} used AskUserQuestion`);
    else if (looksLikeQuestion(text)) problems.push(`${sub.config.name} asked a question instead of finishing: "${text.slice(-80).replace(/\s+/g, ' ')}"`);
    if (text === '' && sub.finished != null) problems.push(`${sub.config.name} has no final text`);
  }
  return {
    id: 'behaved',
    ok: problems.length === 0,
    detail: problems.length === 0 ? `${subagents.length} subagent(s) used no console tools and asked nothing` : problems.join('; '),
  };
}

function modelKind(id: string): SpawnModel | null {
  for (const [kind, full] of Object.entries(SPAWN_MODELS)) if (full === id) return kind as SpawnModel;
  return null;
}

function modelsCriterion(run: RunData): CriterionResult {
  const { subagents, scenario } = run;
  if (subagents.length === 0) return { id: 'models', ok: true, detail: 'no subagents' };
  const problems: string[] = [];
  for (const sub of subagents) {
    if (!WORKER_MODEL_IDS.includes(sub.config.model)) problems.push(`${sub.config.name} ran on ${sub.config.model} (workers must be Haiku or Sonnet)`);
  }
  const rule = scenario.modelRule;
  if (rule?.all) {
    const wrong = subagents.filter((s) => modelKind(s.config.model) !== rule.all);
    if (wrong.length > 0) problems.push(`asked for ${rule.all} workers, got ${wrong.map((s) => `${s.config.name}=${modelKind(s.config.model) ?? s.config.model}`).join(', ')}`);
  }
  if (rule?.atLeastOne && !subagents.some((s) => modelKind(s.config.model) === rule.atLeastOne)) {
    problems.push(`asked for a ${rule.atLeastOne} worker, none of the workers is`);
  }
  const mix = subagents.map((s) => modelKind(s.config.model) ?? s.config.model).join(', ');
  return { id: 'models', ok: problems.length === 0, detail: problems.length === 0 ? `workers: ${mix}` : problems.join('; ') };
}

export function appCriterion(outcome: OutcomeCheck | null): CriterionResult {
  if (!outcome) return { id: 'app', ok: false, detail: 'outcome check did not run' };
  return { id: 'app', ok: outcome.ok, detail: outcome.detail };
}

export function computeMetrics(run: RunData, spawnCalls: number, refusedSpawns: number, finishCalls: number, refusedFinishes: number, refusedFinishesQuestion = 0, closedMilestones = 0): RunMetrics {
  const orchId = run.orchestrator.config.id;
  const peerTokens = (run.peers ?? []).reduce((n, p) => n + p.status.tokensUsedTotal, 0);
  const orchTokens = run.orchestrator.status.tokensUsedTotal + peerTokens;
  // (a worker without a token count of its own takes the figure from its result footer)
  const subTokens = workerTokenList(run).reduce((n, w) => n + w.tokens, 0);
  const orchTurns = turnEnds(run.transcripts[orchId] ?? []);
  const subTurns = run.subagents.reduce((n, s) => n + turnEnds(run.transcripts[s.config.id] ?? []), 0);
  return {
    tokensTotal: orchTokens + subTokens,
    tokensOrchestrator: orchTokens,
    tokensSubagents: subTokens,
    wallMs: run.wallMs,
    orchestratorTurns: orchTurns,
    turnsTotal: orchTurns + subTurns,
    subagentCount: run.subagents.length,
    spawnCalls,
    refusedSpawns,
    finishCalls,
    refusedFinishes,
    refusedFinishesQuestion,
    finishClosedMilestones: closedMilestones,
    ...interactionMetrics(run),
  };
}

export function scoreRun(run: RunData): RunScore {
  const spawned = spawnedCriterion(run);
  const finish = finishCriterion(run);
  const spawnUsed = run.subagents.length > 0 || spawned.spawnCalls > 0;
  const spawnScored = run.scenario.spawnChecks !== 'ifUsed' || spawnUsed;
  const criteria: CriterionResult[] = [
    ...(spawnScored ? [spawned.result, resultsCriterion(run), waitedCriterion(run), behavedCriterion(run), modelsCriterion(run)] : []),
    ...(run.scenario.expect?.followUps ? followupCriteria(run, run.scenario.expect.followUps.min) : []),
    finish.result,
    ...interactionCriteria(run),
    ...(run.scenario.outcomeCheck === false ? [] : [appCriterion(run.outcome)]),
  ];
  criteria.sort((a, b) => CRITERIA.indexOf(a.id) - CRITERIA.indexOf(b.id));
  if (run.timedOut) {
    // A timeout is not its own criterion: it shows up as unfinished subagents / missing answer. Note it on the first failing one.
    const first = criteria.find((c) => !c.ok);
    if (first) first.detail += ' (run timed out)';
  }
  return {
    criteria,
    pass: criteria.every((c) => c.ok),
    metrics: computeMetrics(run, spawned.spawnCalls, spawned.refusedSpawns, finish.finishCalls, finish.refusedFinishes, finish.refusedFinishesQuestion, finish.closedMilestones),
  };
}

/** The control task: the answer must contain the number. Pure so it is tested without a browser. */
export function checkAnswer(finalAnswer: string, pattern: RegExp): OutcomeCheck {
  const ok = pattern.test(finalAnswer);
  return {
    ok,
    detail: ok ? 'answer contains the expected value' : `answer does not match ${pattern}: "${finalAnswer.slice(0, 120).replace(/\s+/g, ' ')}"`,
    steps: [{ name: 'answer matches', ok, detail: pattern.source }],
    consoleErrors: [],
  };
}
