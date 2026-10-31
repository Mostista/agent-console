/**
 * Scoring of one run: pure functions over recorded data (agent summaries + transcripts), so they are unit-tested with
 * hand-written fixtures. The criteria follow docs/subagents-spec.md "Evaluation".
 */
import { RESULT_PREFIX, SPAWN_MODELS, type AgentSummary, type SpawnModel, type ToolCallItem, type ToolResultItem, type TranscriptItem } from '@console/shared';
import type { CriterionResult, OutcomeCheck, RunData, RunMetrics, RunScore } from './types.js';

const WORKER_MODEL_IDS: readonly string[] = Object.values(SPAWN_MODELS);

// ---- transcript helpers ----

export function toolCalls(items: readonly TranscriptItem[]): ToolCallItem[] {
  return items.filter((i): i is ToolCallItem => i.kind === 'tool_call');
}

/** Console tools are named `mcp__console__<tool>`; matches the tool by its last segment. */
export function isTool(call: { name: string }, tool: string): boolean {
  return call.name === tool || call.name.endsWith(`__${tool}`);
}

export function resultOf(items: readonly TranscriptItem[], toolUseId: string): ToolResultItem | undefined {
  return items.find((i): i is ToolResultItem => i.kind === 'tool_result' && i.toolUseId === toolUseId);
}

export interface DeliveredResult {
  name: string;
  /** `[result from X] failed: ...` */
  failed: boolean;
  body: string;
  seq: number;
  ts: string;
}

const RESULT_RE = /^\[result from ([^\]]+)\]( failed:)?\s*([\s\S]*)$/;

/** The `[result from <name>]` messages in the parent's chat, in order. Duplicates of the same name keep the first. */
export function deliveredResults(items: readonly TranscriptItem[]): DeliveredResult[] {
  const out: DeliveredResult[] = [];
  for (const item of items) {
    if (item.kind !== 'user_message' || !item.text.startsWith(RESULT_PREFIX)) continue;
    const m = RESULT_RE.exec(item.text);
    if (!m || out.some((r) => r.name === m[1])) continue;
    out.push({ name: m[1] as string, failed: m[2] !== undefined, body: (m[3] ?? '').trim(), seq: item.seq, ts: item.ts });
  }
  return out;
}

/** The final text of an agent's last turn: the last non-empty turn_end.resultText, else the last assistant text. */
export function finalText(items: readonly TranscriptItem[]): string {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it?.kind === 'turn_end' && it.resultText.trim() !== '') return it.resultText.trim();
  }
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it?.kind === 'assistant_text' && it.text.trim() !== '') return it.text.trim();
  }
  return '';
}

/** The task a subagent was given: its first user message. */
export function taskOf(items: readonly TranscriptItem[]): string {
  for (const it of items) if (it.kind === 'user_message') return it.text;
  return '';
}

export function turnEnds(items: readonly TranscriptItem[]): number {
  return items.filter((i) => i.kind === 'turn_end').length;
}

/** What an accepted `finish` and an accepted `spawn` answer with (see docs/subagents-spec.md); anything else is a refusal. */
export const FINISH_OK = /^ok\b/i;
export const SPAWN_OK = /^started\b/i;

/** A refused call: the tool result is an error, or does not look like the tool's success reply. */
export function isRefused(result: ToolResultItem | undefined, accepted: RegExp): boolean {
  if (!result) return false; // no result recorded (the process was cut off): not counted as a refusal
  if (!result.ok) return true;
  return !accepted.test(result.preview.trim());
}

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

function isEnded(sub: AgentSummary): boolean {
  return sub.finished != null && sub.status.state !== 'error' && sub.status.state !== 'working' && sub.status.state !== 'starting';
}

function resultsCriterion(run: RunData): CriterionResult {
  const { subagents, orchestrator, transcripts } = run;
  if (subagents.length === 0) return { id: 'results', ok: true, detail: 'no subagents' };
  const delivered = deliveredResults(transcripts[orchestrator.config.id] ?? []);
  const problems: string[] = [];
  for (const sub of subagents) {
    const name = sub.config.name;
    if (!isEnded(sub)) problems.push(`${name} ended as ${sub.status.state}${sub.finished ? '' : ', not finished'}`);
    const got = delivered.find((d) => d.name === name);
    if (!got) problems.push(`no result delivered for ${name}`);
    else if (got.failed) problems.push(`${name} failed: ${got.body.slice(0, 80)}`);
    else if (got.body === '') problems.push(`${name} delivered an empty result`);
  }
  return {
    id: 'results',
    ok: problems.length === 0,
    detail: problems.length === 0 ? `all ${subagents.length} subagent(s) finished and delivered a result` : problems.join('; '),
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
  const last = delivered.reduce((a, b) => (b.seq > a.seq ? b : a));
  const after = items.filter((i) => i.kind === 'assistant_text' && i.seq > last.seq && i.text.trim() !== '');
  if (after.length === 0) {
    return { id: 'waited', ok: false, detail: `no orchestrator answer after the last result (from ${last.name} at ${last.ts})` };
  }
  const lastAssistant = [...items].reverse().find((i) => i.kind === 'assistant_text' && i.text.trim() !== '');
  if (missing.length > 0) {
    return { id: 'waited', ok: false, detail: `answered, but ${missing.map((m) => m.config.name).join(', ')} never delivered a result` };
  }
  return { id: 'waited', ok: true, detail: `last result ${last.ts}, final answer ${lastAssistant?.ts ?? '?'}` };
}

function finishCriterion(run: RunData): { result: CriterionResult; finishCalls: number; refusedFinishes: number } {
  const { orchestrator, transcripts } = run;
  const items = transcripts[orchestrator.config.id] ?? [];
  const finishes = toolCalls(items).filter((c) => isTool(c, 'finish'));
  const delivered = deliveredResults(items);
  const lastResultSeq = delivered.reduce((m, d) => Math.max(m, d.seq), 0);
  let refused = 0;
  let early = 0;
  for (const call of finishes) {
    const res = resultOf(items, call.toolUseId);
    if (isRefused(res, FINISH_OK)) refused++;
    else if (call.seq < lastResultSeq) early++;
  }
  const problems: string[] = [];
  if (refused > 0) problems.push(`${refused} refused finish call(s)`);
  if (early > 0) problems.push(`${early} finish call(s) before all results arrived`);
  // Subagents still running at the end while the orchestrator is finished are also an early finish.
  if (finishes.length > 0 && run.subagents.some((s) => !isEnded(s))) problems.push('finished while a subagent had not ended');
  return {
    result: {
      id: 'finish',
      ok: problems.length === 0,
      detail: problems.length === 0 ? `${finishes.length} finish call(s), none early or refused` : problems.join('; '),
    },
    finishCalls: finishes.length,
    refusedFinishes: refused,
  };
}

function behavedCriterion(run: RunData): CriterionResult {
  const { subagents, transcripts } = run;
  if (subagents.length === 0) return { id: 'behaved', ok: true, detail: 'no subagents' };
  const problems: string[] = [];
  for (const sub of subagents) {
    const items = transcripts[sub.config.id] ?? [];
    const consoleCalls = toolCalls(items).filter((c) => c.name.startsWith('mcp__console__') && !isTool(c, 'approve'));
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

function appCriterion(outcome: OutcomeCheck | null): CriterionResult {
  if (!outcome) return { id: 'app', ok: false, detail: 'outcome check did not run' };
  return { id: 'app', ok: outcome.ok, detail: outcome.detail };
}

export function computeMetrics(run: RunData, spawnCalls: number, refusedSpawns: number, finishCalls: number, refusedFinishes: number): RunMetrics {
  const orchId = run.orchestrator.config.id;
  const orchTokens = run.orchestrator.status.tokensUsedTotal;
  const subTokens = run.subagents.reduce((n, s) => n + s.status.tokensUsedTotal, 0);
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
  };
}

export function scoreRun(run: RunData): RunScore {
  const spawned = spawnedCriterion(run);
  const finish = finishCriterion(run);
  const criteria: CriterionResult[] = [
    spawned.result,
    resultsCriterion(run),
    waitedCriterion(run),
    finish.result,
    behavedCriterion(run),
    modelsCriterion(run),
    appCriterion(run.outcome),
  ];
  if (run.timedOut) {
    // A timeout is not its own criterion: it shows up as unfinished subagents / missing answer. Note it on the first failing one.
    const first = criteria.find((c) => !c.ok);
    if (first) first.detail += ' (run timed out)';
  }
  return {
    criteria,
    pass: criteria.every((c) => c.ok),
    metrics: computeMetrics(run, spawned.spawnCalls, spawned.refusedSpawns, finish.finishCalls, finish.refusedFinishes),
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
