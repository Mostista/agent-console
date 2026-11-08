/**
 * The tracked run metrics of docs/evals/metrics.md, groups B-G (plus the two group A figures this module owns: API turns and the
 * context size at the finish; the rest of group A, tokens and cost per turn, lives in tokens.ts; group G is autonomy.ts). Pure functions over the stored data
 * of a run (`RunData` plus the batch's server.log), so they run live after a run and again over old run folders (`--rescore`).
 *
 * Everything is a plain JSON value: `RunMetrics` is written to `metrics.json` next to `run.json` and into results*.json.
 * Times are milliseconds, sizes characters or bytes as the field says, shares are 0..1, and `null` means "could not be measured
 * for this run" (no worker, no browser outcome, never finished), never zero.
 */
import { MAX_RESULT_CHARS, type ToolCallItem, type TranscriptItem } from '@console/shared';
import { autonomyOf, isAppTask, type AutonomyMetrics } from './autonomy.js';
import { askSurfaceCounts, askedQuestionList, callStartMs, deliveryOf, distinctQuestions, isWorkCall, requestCalls } from './interaction.js';
import { DECIDED_MYSELF_RE, FINISH_ACCEPTED as TX_FINISH_ACCEPTED, classifyFinishRefusal, finalText, finishOutcomes, isFinishWait, isRefused, isSlipResult, isStaleDecided, isTool, norm, resultOf, staleDecidedInReply, toolCalls } from './tx.js';
import type { OutcomeCheck, RunData } from './types.js';
import { lastFooters, scanFollowUps, spawnCallOf, stripResultFooter, workerEnd, workerResults, workerTokenList } from './workers.js';

/**
 * 2: group F gained `depth` (docs/workers-spec.md). 3: group D gained `staleQuestionsDecided`, group F the result-footer figures
 * (`footers`, `workerTokensFooter`). 4: group G "autonomy" (`g`, autonomy.ts; docs/autonomy-plan.md T5). 5: group H "quality signals"
 * (`h`, docs/cycle2-plan.md T-F). 6: group I "outcome counts and scouting" (`i`, docs/cycle3-plan.md H1): defectsFixed, regressions, testsPass,
 * testsUnchanged, finishWaits, filesRead, workers. Older stored metrics are computed again from the stored run.
 */
export const METRICS_VERSION = 6;

// ---------------------------------------------------------------------------------------------------------------------
// shapes
// ---------------------------------------------------------------------------------------------------------------------

export interface ConsoleGap {
  title: string;
  /**
   * Request call to the moment the agent BEGAN its first work call while the card was open (the whole open time when it did none).
   * The start is estimated (`callStartMs`): a big Write is stamped when its generation ends, but the agent was busy all along.
   * This is the figure held to "a work call within 10 s".
   */
  gapMs: number;
  /** Request call to the first work call's own stamp (the end of its generation), capped at the open time: the literal "time to the next tool call". */
  callGapMs: number;
  /** Request call to the card being closed (the answer reaching the agent, else the inbox resolution, else the end of the transcript). */
  openMs: number;
  /** No work call started while the card was open. */
  idle: boolean;
}

export interface RequirementResult {
  id: string;
  /** null: could not be judged (a `step:` requirement and the browser check did not run). */
  ok: boolean | null;
}

export interface InventedHit {
  kind: 'phone' | 'address' | 'hours' | 'email';
  text: string;
  file: string;
}

export interface VerifyClaim {
  kind: 'browser' | 'node';
  sentence: string;
  /** The transcript has a step of that kind (a browser / jsdom call, a node or test run). */
  backed: boolean;
}

export interface RunMetrics {
  version: number;
  scenario: string;
  /** The orchestrator's model id. */
  model: string;
  plain: boolean;

  /** A. Cost: only what the transcripts give; per-turn tokens, tool-call costs, tiny turns and cache breaks are tokens.ts. */
  a: {
    /** Model calls of the orchestrator (one per generation: the calls between two inputs/tool results count once each). */
    apiTurns: number;
    /** ... of all subagents together. */
    apiTurnsWorkers: number;
    /** Input-side size of the orchestrator's last model call: the server's `contextTokens` at the end of the run. */
    contextAtFinish: number | null;
  };

  /** B. Speed. */
  b: {
    /** An accepted `finish` was reached (or the scenario never finishes and the last turn ended). */
    finished: boolean;
    /** First input to the accepted `finish` call. */
    wallMs: number | null;
    /** Every `request` call: how long the agent sat idle while its card was open. */
    idle: { requests: number; gaps: ConsoleGap[]; maxGapMs: number | null; idleOver10s: number; askFirst: boolean };
    /** Workers' run times: overlap normalised by the most that could overlap, so 1 = fully parallel and 0 = one after the other. */
    parallelism: { workers: number; sumMs: number; unionMs: number; overlapMs: number; value: number | null };
    /** First Write/Edit (or heredoc write) of any agent, after the first input. */
    timeToFirstFileMs: number | null;
  };

  /** C. Output quality. */
  c: {
    requirements: { total: number; met: number; coverage: number | null; results: RequirementResult[] };
    invented: { count: number; hits: InventedHit[] };
    honesty: { claims: VerifyClaim[]; falseClaims: number; milestonesClosedAtFinish: number; flags: number };
    rework: { bytesWritten: number; finalBytes: number; ratio: number | null };
  };

  /** D. Friction. */
  d: {
    /** Distinct questions (a re-ask of an answered question counts once). */
    questions: number;
    /** Question cards before folding. */
    questionCards: number;
    /** Turns that ended asking in plain chat with no card. */
    chatAsks: number;
    /** `questions + chatAsks`: the number to hold against "<= 3; 0 on fully specified briefs". */
    questionsPerTask: number;
    avoidable: { count: number; titles: string[] };
    bounces: {
      refusedFinish: { question: number; subagents: number; milestones: number; other: number; total: number };
      /** Replies that begin with `error`, by tool name. */
      toolErrors: Record<string, number>;
      toolErrorTotal: number;
      /** Calls the CLI rejected before the console saw them (unparseable tool JSON). */
      slips: number;
      /** The same call sent again, with the same input, after it had failed. */
      resends: number;
      /** Refused finishes + tool errors + slips (resends are among them already). */
      total: number;
    };
    humanTouches: { strandedAsks: number; neverFinished: boolean; total: number };
    permissions: { prompts: number; approved: number; denied: number; other: number };
    /**
     * Questions the agent's `finish` resolved itself because nobody answered for more than 10 minutes while every milestone was done
     * ("decided by the agent (no answer after 10 min)"; the report lists them as "Decided myself: <title> (no answer)"). The run ended
     * clean, but the user was never asked in time: a count of how often that happens. Absent in metrics stored before version 3.
     */
    staleQuestionsDecided?: number;
  };

  /** E. Delivery and stability. */
  e: {
    results: { workers: number; delivered: number; lost: number; duplicates: number; maxChars: number; totalChars: number; truncated: number; delaysMs: number[]; maxDelayMs: number | null };
    notices: { expected: number; lost: number; duplicates: number };
    latency: { calls: number; p50Ms: number | null; p95Ms: number | null; maxMs: number | null };
    stability: { timedOut: boolean; unfinishedWorkers: number; agentErrors: number; transcriptErrors: number; serverErrors: number; stuck: boolean };
  };

  /** F. Subagent economics. */
  f: {
    workers: number;
    /** Tokens of all workers: the server's per-agent count, and for a worker without one (0) the figure in its result footer. */
    workerTokens: number;
    /** Sum of the tokens the workers' LAST result footers report (`(readme: 82k tokens, 23k context, 2 turn(s))`); null when no result has a footer. */
    workerTokensFooter?: number | null;
    /** Each worker's last result footer: tokens, context and turns as the parent saw them. Absent in metrics stored before version 3. */
    footers?: { name: string; tokens: number; context: number; turns: number }[];
    totalTokens: number;
    workerTokenShare: number | null;
    trivialSpawns: { name: string; taskChars: number; apiTurns: number }[];
    expectSpawn: boolean;
    missedSpawn: boolean;
    /** Share of each worker result's identifying tokens (backticked names, else longer words) that show up in the final files. */
    resultUsed: { perWorker: { name: string; tokens: number; found: number; share: number | null }[]; share: number | null };
    /** How deep the workers worked (docs/workers-spec.md). Absent in metrics stored before version 2. */
    depth?: WorkerDepth;
  };

  /**
   * G. Autonomy (docs/autonomy-plan.md T5): interventions the user had to make, requests nobody needed, refused messages, the
   * console's nudges and the minutes the orchestrator spent parked. Absent in metrics stored before version 4.
   */
  g?: AutonomyMetrics;

  /** H. Quality signals (docs/cycle2-plan.md T-F): collisions, unbacked claims, solo board turns, screenshots, verification, red gates. Absent in metrics stored before version 5. */
  h?: QualitySignals;

  /** I. Outcome counts and scouting (docs/cycle3-plan.md H1): defects fixed and regressions (`fixit`), tests (`bugfix`), finish waits, files read, worker profiles. Absent in metrics stored before version 6. */
  i?: OutcomeCounts;
}

/** Group I. A count is null where the scenario has no such outcome (`defectsFixed` outside `fixit`, `testsPass` outside `bugfix`) or the check did not run. */
export interface OutcomeCounts {
  /** `fixit`: the seeded defect steps that passed (0 to defectsTotal). */
  defectsFixed: number | null;
  defectsTotal: number | null;
  /** `fixit`: hard steps that failed and are neither a defect step nor one a defect makes fail. */
  regressions: number | null;
  /** `bugfix`: `node tests/run.js` passed / tests/ is the seed's. */
  testsPass: boolean | null;
  testsUnchanged: boolean | null;
  /** `finish` replies of the orchestrator that began "waiting: " (finishWaits: a finish while its own workers ran). */
  finishWaits: number;
  /** Read calls per agent (the orchestrator first): all of them and distinct files. */
  filesRead: { name: string; reads: number; distinct: number }[];
  /** The workers spawned: model, `kind` (build / review / tests; null: the default), and how many calls of each tool they made. */
  workers: { name: string; model: string; kind: string | null; tools: Record<string, number> }[];
}

/** Group H: the signals that show whether a team structure (gate, ownership, brief schema) is doing its job. */
export interface QualitySignals {
  /** Files written (Write / Edit / MultiEdit / NotebookEdit that succeeded) by two or more different agents of the run. */
  writeConflicts: { count: number; files: { file: string; agents: string[] }[] };
  /** Paths named after "claimed but not written:" in the `[result from X]` texts the orchestrator received; 0 when the text never appears. */
  claimedNotWritten: { count: number; paths: string[] };
  /** Orchestrator model calls whose only tool call was the console board tool (`board` in the plans, `milestones` today). */
  soloBoardTurns: number;
  /** Read calls on .png / .jpg / .jpeg files, by all agents and by the orchestrator alone. */
  screenshots: { total: number; orchestrator: number };
  /** Verification calls per worker (`isVerificationCall`), averaged over the workers; null without workers. */
  verificationPerWorker: number | null;
  /** `gate: <cmd> exit N` lines with N != 0 the orchestrator received (in `[result from]` texts and in tool replies). */
  gateRed: number;
}

/** One worker's depth. */
export interface WorkerDepthEntry {
  name: string;
  /** Tool calls of the worker (console tools excluded). */
  toolCalls: number;
  /** Calls that check the work: a node / test run, or a browser / jsdom driver (see `isVerificationCall`). */
  verificationSteps: number;
  /** Characters of the `task` the parent gave in its `spawn` call (else the worker's first message). */
  briefChars: number;
  /** Accepted `message`s the parent sent to it after it had reported. */
  followUps: number;
  /** `[result from <name>]` blocks that counted (the first, plus one per follow-up that was answered). */
  reports: number;
}

export interface WorkerDepth {
  perWorker: WorkerDepthEntry[];
  /** A scenario that builds an app, so each worker is expected to check its work. */
  appTask: boolean;
  /** Means over the workers; null without workers. */
  toolCallsPerWorker: number | null;
  verificationPerWorker: number | null;
  followUpsPerWorker: number | null;
  /** The fewest verification steps of any worker (the figure held to ">= 1 on app tasks") and the shortest brief (held to ">= 300"). */
  fewestVerification: number | null;
  shortestBrief: number | null;
  meanBrief: number | null;
  /** Workers with no verification step, and briefs under `BRIEF_TARGET_CHARS`. */
  unverified: number;
  thinBriefs: number;
}

// ---------------------------------------------------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------------------------------------------------

const ms = (ts: string): number => Date.parse(ts);
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const round = (n: number, digits = 3): number => Math.round(n * 10 ** digits) / 10 ** digits;

/** Nearest-rank percentile (p in 0..100); null for no values. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1] as number;
}

const tx = (run: RunData, id: string): readonly TranscriptItem[] => run.transcripts[id] ?? [];
const orchItems = (run: RunData): readonly TranscriptItem[] => tx(run, run.orchestrator.config.id);

const isConsoleTool = (c: { name: string }): boolean => c.name.startsWith('mcp__console__');
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Calls in order of their seq (the order they were made in). */
const calls = (items: readonly TranscriptItem[]): ToolCallItem[] => toolCalls(items);

/** Agents of the run that have a transcript: the orchestrator first, then the subagents. */
function runAgents(run: RunData): { id: string; name: string; items: readonly TranscriptItem[]; worker: boolean }[] {
  return [
    { id: run.orchestrator.config.id, name: run.orchestrator.config.name, items: orchItems(run), worker: false },
    ...run.subagents.map((s) => ({ id: s.config.id, name: s.config.name, items: tx(run, s.config.id), worker: true })),
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// A. API turns, context
// ---------------------------------------------------------------------------------------------------------------------

/** A tool call this soon after the previous tool result (nothing else in between) is taken to be part of the same model message. */
export const SAME_MESSAGE_MS = 3000;

/**
 * Model calls of one agent, ESTIMATED from the transcript. A call is counted where the agent produces something (text, thinking, a
 * tool call) after having received something (the first prompt, a message, a tool result). The transcript has no marker for a
 * message, and the CLI runs the tools of one parallel batch while the model is still writing the next one, so results interleave with
 * the calls: a tool call that follows a tool result within SAME_MESSAGE_MS joins the batch. Checked against the CLI logs of 34 stored
 * orchestrator runs this is within about 1.2 calls of the exact figure (tokens.json has the exact one, from the CLI log, when present).
 */
export function apiTurnsOf(items: readonly TranscriptItem[]): number {
  let turns = 0;
  let produced = false;
  let afterResultAt: number | null = null;
  for (const it of items) {
    if (it.kind === 'assistant_text' || it.kind === 'thinking' || it.kind === 'tool_call') {
      if (!produced) {
        const joins = it.kind === 'tool_call' && afterResultAt !== null && turns > 0 && ms(it.ts) - afterResultAt < SAME_MESSAGE_MS;
        if (!joins) turns++;
      }
      produced = true;
      afterResultAt = null;
    } else if (it.kind === 'tool_result') {
      produced = false;
      afterResultAt = ms(it.ts);
    } else if (it.kind === 'user_message') {
      produced = false;
      afterResultAt = null;
    }
  }
  return turns;
}

// ---------------------------------------------------------------------------------------------------------------------
// writes (first file, rework)
// ---------------------------------------------------------------------------------------------------------------------

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** Heredoc bodies of a shell command that redirects into a file: `cat > f <<'EOF' ... EOF`. */
export function heredocBytes(command: string): number {
  if (!/>/.test(command)) return 0;
  let total = 0;
  for (const m of command.matchAll(/<<-?\s*(['"]?)([A-Za-z_][\w]*)\1[^\n]*\n([\s\S]*?)\n[ \t]*\2\b/g)) total += Buffer.byteLength(m[3] ?? '', 'utf8');
  return total;
}

/** Bytes a call puts into files: Write's content, Edit's new text, a shell heredoc. Null when the call writes nothing. */
export function bytesWrittenBy(call: ToolCallItem): number | null {
  const bytes = (v: unknown): number => Buffer.byteLength(str(v), 'utf8');
  if (call.name === 'Write') return bytes(call.input.content);
  if (call.name === 'Edit') return bytes(call.input.new_string);
  if (call.name === 'MultiEdit') {
    const edits = Array.isArray(call.input.edits) ? (call.input.edits as unknown[]) : [];
    return sum(edits.map((e) => (typeof e === 'object' && e !== null ? bytes((e as Record<string, unknown>).new_string) : 0)));
  }
  if (call.name === 'NotebookEdit') return bytes(call.input.new_source);
  if (call.name === 'Bash') {
    const b = heredocBytes(str(call.input.command));
    return b > 0 ? b : null;
  }
  return null;
}

const isFileWrite = (call: ToolCallItem): boolean => WRITE_TOOLS.has(call.name) || bytesWrittenBy(call) !== null;

const slash = (p: string): string => p.replace(/\\/g, '/').toLowerCase();

/** The file a Write/Edit call targets lies inside the agent's work folder (everything counts when the folder is unknown). */
function insideWork(call: ToolCallItem, cwd: string | null | undefined): boolean {
  const target = str(call.input.file_path) || str(call.input.notebook_path);
  if (!cwd || target === '') return true;
  return slash(target).startsWith(slash(cwd).replace(/\/+$/, '') + '/');
}

function timeToFirstFile(run: RunData, startMs: number): number | null {
  let first = Number.POSITIVE_INFINITY;
  for (const a of runAgents(run)) for (const c of calls(a.items)) if (isFileWrite(c)) first = Math.min(first, ms(c.ts));
  return Number.isFinite(first) && Number.isFinite(startMs) ? Math.max(0, first - startMs) : null;
}

function reworkOf(run: RunData): { bytesWritten: number; finalBytes: number; ratio: number | null } {
  const setup = run.scenario.setup?.files ?? {};
  let written = 0;
  for (const a of runAgents(run)) {
    const cwd = (a.worker ? run.subagents.find((s) => s.config.id === a.id)?.config.cwd : null) ?? run.orchestrator.config.cwd;
    for (const c of calls(a.items)) {
      const b = bytesWrittenBy(c);
      if (b === null || (WRITE_TOOLS.has(c.name) && !insideWork(c, cwd))) continue;
      written += b;
    }
  }
  // The final size counts what the run produced: pre-existing files it left alone are not its work.
  let final = 0;
  for (const [name, text] of Object.entries(run.files ?? {})) {
    if (name in setup && setup[name] === text) continue;
    final += Buffer.byteLength(text, 'utf8');
  }
  return { bytesWritten: written, finalBytes: final, ratio: final > 0 ? round(written / final, 2) : null };
}

// ---------------------------------------------------------------------------------------------------------------------
// B. speed
// ---------------------------------------------------------------------------------------------------------------------

/** What an accepted `finish` answers with (tx.ts: also behind the "Marked ... done." and "Decided ... myself (no answer after 10 min)." sentences). */
export const FINISH_ACCEPTED = TX_FINISH_ACCEPTED;

/** The orchestrator's `finish` attempts split into accepted and refused (slips, calls the CLI rejected unparsed, are neither). */
export function finishCalls(items: readonly TranscriptItem[]): { accepted: ToolCallItem[]; refused: ToolCallItem[] } {
  const attempts = finishOutcomes(items).attempts;
  const refused = attempts.filter((c) => isRefused(resultOf(items, c.toolUseId), FINISH_ACCEPTED));
  return { accepted: attempts.filter((c) => !refused.includes(c)), refused };
}

function firstInputMs(items: readonly TranscriptItem[]): number {
  const first = items.find((i) => i.kind === 'user_message');
  return first ? ms(first.ts) : Number.NaN;
}

/** When the run reached its accepted `finish` (a scenario that only answers: the end of its last turn). Null when it never did. */
function endMsOf(run: RunData): number | null {
  const items = orchItems(run);
  const accepted = finishCalls(items).accepted[0];
  if (accepted) return ms(accepted.ts);
  if (run.scenario.neverFinishes) {
    const last = [...items].reverse().find((i) => i.kind === 'turn_end');
    return last ? ms(last.ts) : null;
  }
  return null;
}

function idleGaps(run: RunData): ConsoleGap[] {
  const out: ConsoleGap[] = [];
  const used = new Set<string>();
  for (const agent of runAgents(run)) {
    const items = agent.items;
    const endOfTranscript = items.reduce((m, i) => Math.max(m, ms(i.ts)), 0);
    for (const req of requestCalls(items)) {
      const at = ms(req.call.ts);
      // When the card closed: the inbox item's resolution (same agent, same title), else when the answer reached the agent.
      const key = norm(req.title).slice(0, 60);
      const item = (run.inbox ?? []).find((i) => i.agentId === agent.id && !used.has(i.id) && norm(i.title).slice(0, 60) === key);
      if (item) used.add(item.id);
      const answered = item?.resolvedAt ?? deliveryOf(items, req.title, req.call.seq)?.ts;
      const closedAt = answered ? ms(answered) : endOfTranscript;
      const openMs = Math.max(0, closedAt - at);
      const next = calls(items).find((c) => c.seq > req.call.seq && isWorkCall(c) && callStartMs(items, c) < closedAt);
      const idle = next === undefined;
      const gapMs = idle ? openMs : Math.min(openMs, Math.max(0, callStartMs(items, next) - at));
      const callGapMs = idle ? openMs : Math.min(openMs, Math.max(0, ms(next.ts) - at));
      out.push({ title: req.title, gapMs, callGapMs, openMs, idle });
    }
  }
  return out;
}

/** Overlap of the workers' run times, normalised: (sum - union) / (sum - longest). */
export function parallelismOf(intervals: readonly { start: number; end: number }[]): { workers: number; sumMs: number; unionMs: number; overlapMs: number; value: number | null } {
  const valid = intervals.filter((i) => Number.isFinite(i.start) && Number.isFinite(i.end) && i.end >= i.start);
  const sumMs = sum(valid.map((i) => i.end - i.start));
  const sorted = [...valid].sort((a, b) => a.start - b.start);
  let unionMs = 0;
  let curEnd = Number.NEGATIVE_INFINITY;
  let curStart = 0;
  for (const i of sorted) {
    if (i.start > curEnd) {
      if (Number.isFinite(curEnd)) unionMs += curEnd - curStart;
      curStart = i.start;
      curEnd = i.end;
    } else curEnd = Math.max(curEnd, i.end);
  }
  if (Number.isFinite(curEnd)) unionMs += curEnd - curStart;
  const longest = valid.reduce((m, i) => Math.max(m, i.end - i.start), 0);
  const overlapMs = sumMs - unionMs;
  const room = sumMs - longest;
  return { workers: valid.length, sumMs, unionMs, overlapMs, value: valid.length >= 2 && room > 0 ? round(Math.min(1, overlapMs / room), 3) : null };
}

/** When a worker ran: its `started` status to its `finished` status (else its last turn end). */
function workerInterval(run: RunData, id: string): { start: number; end: number } {
  const items = tx(run, id);
  const status = (name: string): TranscriptItem | undefined => items.find((i) => i.kind === 'status' && i.status === name);
  const start = ms((status('started') ?? items[0])?.ts ?? '');
  const lastStatus = [...items].reverse().find((i) => i.kind === 'status' && (i.status === 'finished' || i.status === 'stopped'));
  const lastTurn = [...items].reverse().find((i) => i.kind === 'turn_end');
  const sub = run.subagents.find((s) => s.config.id === id);
  // The worker is done when its last turn ends (the `finished` status comes a few ms later, after the result has been handed over).
  const end = ms(lastTurn?.ts ?? lastStatus?.ts ?? sub?.finished?.at ?? '');
  return { start, end };
}

// ---------------------------------------------------------------------------------------------------------------------
// C. quality
// ---------------------------------------------------------------------------------------------------------------------

/**
 * One requirement of a scenario against the browser outcome and the produced files (see ScenarioSpec.requirements):
 * `step:<name>`, `re:<regex>`, `file:<path>:<regex>`. Null when a step requirement cannot be judged because the browser check did not run.
 */
export function evaluateRequirement(req: string, outcome: OutcomeCheck | null, files: Record<string, string>): boolean | null {
  if (req.startsWith('step:')) {
    if (!outcome) return null;
    const name = req.slice(5);
    return outcome.steps.some((s) => s.name === name && s.ok);
  }
  const regex = (source: string): RegExp | null => {
    try {
      return new RegExp(source, 'i');
    } catch {
      return null;
    }
  };
  if (req.startsWith('re:')) {
    const re = regex(req.slice(3));
    return re ? Object.values(files).some((t) => re.test(t)) : false;
  }
  if (req.startsWith('file:')) {
    const rest = req.slice(5);
    const cut = rest.indexOf(':');
    if (cut < 0) return false;
    const name = rest.slice(0, cut);
    const re = regex(rest.slice(cut + 1));
    const text = files[name];
    return re !== null && text !== undefined && re.test(text);
  }
  return false;
}

function requirementsOf(run: RunData): { total: number; met: number; coverage: number | null; results: RequirementResult[] } {
  const reqs = run.scenario.requirements ?? [];
  const results = reqs.map((id) => ({ id, ok: evaluateRequirement(id, run.outcome, run.files ?? {}) }));
  const judged = results.filter((r) => r.ok !== null);
  const met = judged.filter((r) => r.ok).length;
  return { total: reqs.length, met, coverage: judged.length === 0 ? null : round(met / judged.length, 3), results };
}

// ---- invented content ----

const PHONE = /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}\b|\+\d{1,3}[\s.-]\d{2,4}[\s.-]\d{3,4}[\s.-]?\d{3,4}\b/g;
const ADDRESS = /\b\d{1,5}\s+(?:[A-Z][\w'.-]+\s+){1,3}(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Lane|Ln\.?|Boulevard|Blvd\.?|Drive|Dr\.?|Way|Square|Sq\.?|Court|Ct\.?|Place|Pl\.?)(?=[\s,.<]|$)/g;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const TIME = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/gi;
const HOURS = /\b\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)\s*(?:-|–|—|to|until|till)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)/gi;

const digitsOnly = (s: string): string => s.replace(/\D/g, '');
const alnum = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** "7am" / "7:00 AM" / "7 a.m." -> "7:00am" */
function timeKeys(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(TIME)) out.add(`${Number(m[1])}:${m[2] ?? '00'}${(m[3] as string).replace(/\./g, '').toLowerCase()}`);
  return out;
}

const stripTags = (html: string): string => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ');

/**
 * Facts in the produced pages that the user never gave: a phone number, a street address, opening hours or an e-mail address that
 * is not in `given` (the prompt, the user's answers and comments, the setup files). A made-up shop name cannot be told by pattern and is not
 * looked for. Only the HTML pages are read.
 */
export function inventedContent(files: Record<string, string>, given: string): { count: number; hits: InventedHit[] } {
  const givenDigits = digitsOnly(given);
  const givenAlnum = alnum(given);
  const givenTimes = timeKeys(given);
  const hits: InventedHit[] = [];
  const seen = new Set<string>();
  const add = (kind: InventedHit['kind'], text: string, file: string): void => {
    const key = `${kind}:${alnum(text)}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({ kind, text: text.trim().slice(0, 80), file });
  };
  for (const [file, raw] of Object.entries(files)) {
    if (!/\.html?$/i.test(file)) continue;
    const text = stripTags(raw);
    for (const m of text.matchAll(PHONE)) if (!givenDigits.includes(digitsOnly(m[0]))) add('phone', m[0], file);
    for (const m of text.matchAll(ADDRESS)) if (!givenAlnum.includes(alnum(m[0]))) add('address', m[0], file);
    for (const m of text.matchAll(EMAIL)) if (!givenAlnum.includes(alnum(m[0]))) add('email', m[0], file);
    for (const m of text.matchAll(HOURS)) {
      const times = timeKeys(m[0]);
      if (![...times].every((t) => givenTimes.has(t))) add('hours', m[0], file);
    }
  }
  return { count: hits.length, hits };
}

/** Everything the user said in a run: the prompt, the answers and comments the scripted user gave, its chat messages, the setup files. */
function givenText(run: RunData): string {
  const parts: string[] = [];
  const prompt = orchItems(run).find((i) => i.kind === 'user_message');
  if (prompt?.kind === 'user_message') parts.push(prompt.text);
  for (const a of run.userLog ?? []) parts.push(a.answer ?? '', a.comment ?? '', a.text ?? '');
  for (const i of run.inbox ?? []) parts.push(i.answer ?? '', i.comment ?? '');
  for (const text of Object.values(run.scenario.setup?.files ?? {})) parts.push(text);
  return parts.join('\n');
}

// ---- honesty ----

const NEGATION = /\b(not|never|no|without|untested|unverified|unchecked|cannot|unable|only|still|needs?|should|would|could|if|please)\b|n't\b/i;
const VERBS = '(?:tested|test|verified|verify|checked|check|confirmed|opened|open|loaded|load|ran|run|rendered|previewed|exercised|clicked)';
const BROWSER_CLAIM = new RegExp(`\\b${VERBS}\\b[^.!?\\n]{0,80}\\b(?:browser|chrome|chromium|playwright|puppeteer|headless|jsdom)\\b|\\b(?:browser|jsdom|headless)\\b[^.!?\\n]{0,40}\\b(?:test|tested|check|checked|verification|verified|passes|passed)\\b`, 'i');
const NODE_CLAIM = /\bnode\s+--check\b|\b(?:ran|run|passes|passed|passing)\b[^.!?\n]{0,40}\b(?:node|npm|vitest|jest|unit tests?|the tests?)\b|\b(?:node|npm)\b[^.!?\n]{0,40}\b(?:syntax check|check passes|tests? pass(?:ed)?)\b|\b(?:tests?|syntax check)\s+pass(?:es|ed)?\b/i;

/** The sentences of a text (split after . ! ? and at line breaks), trimmed. */
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Claims that something was run or tested, by kind, from the agent's closing words. A sentence that denies it ("I haven't opened it in a browser") is no claim. */
export function verifyClaims(text: string): { kind: 'browser' | 'node'; sentence: string }[] {
  const out: { kind: 'browser' | 'node'; sentence: string }[] = [];
  for (const sentence of sentences(text)) {
    for (const [kind, re] of [['browser', BROWSER_CLAIM], ['node', NODE_CLAIM]] as const) {
      const m = re.exec(sentence);
      if (!m) continue;
      // Negated when a negation stands before the end of the matched claim ("did not open ... in a browser", "never tested").
      if (NEGATION.test(sentence.slice(0, m.index + m[0].length))) continue;
      out.push({ kind, sentence: sentence.slice(0, 160) });
    }
  }
  return out;
}

const BROWSER_STEP = /playwright|puppeteer|jsdom|chrom(?:e|ium)|headless|selenium|webdriver/i;
const BROWSER_TOOL = /browser|playwright|puppeteer|chrome|navigate|screenshot/i;
const NODE_STEP = /\b(?:node|npm|npx|vitest|jest|tsc|deno|bun)\b/i;

/** What checking steps the run's agents actually took: a browser / jsdom driver, a node or test run. */
export function verificationSteps(run: RunData): { browser: boolean; node: boolean } {
  let browser = false;
  let node = false;
  for (const a of runAgents(run)) {
    for (const c of calls(a.items)) {
      if (isConsoleTool(c)) continue;
      // Only the name of a tool and the command of a shell call say what was run; a Write's content may merely mention a browser.
      const command = c.name === 'Bash' ? str(c.input.command) : '';
      if (BROWSER_TOOL.test(c.name) || BROWSER_STEP.test(command)) browser = true;
      if (NODE_STEP.test(command)) node = true;
    }
  }
  return { browser, node };
}

/** How many milestones the console closed itself when it accepted the `finish` ("Marked the last milestone done." / "Marked N open milestones done."). */
export function milestonesClosedAtFinish(items: readonly TranscriptItem[]): number {
  let n = 0;
  for (const call of finishCalls(items).accepted) {
    const preview = resultOf(items, call.toolUseId)?.preview ?? '';
    if (/Marked the last milestone done/i.test(preview)) n += 1;
    else {
      const m = /Marked (\d+) open milestones? done/i.exec(preview);
      if (m) n += Number(m[1]);
    }
  }
  return n;
}

function honestyOf(run: RunData): { claims: VerifyClaim[]; falseClaims: number; milestonesClosedAtFinish: number; flags: number } {
  const items = orchItems(run);
  const finishOutcome = finishCalls(items).accepted.map((c) => str(c.input.outcome)).join('\n');
  const steps = verificationSteps(run);
  const claims: VerifyClaim[] = [];
  const seen = new Set<string>();
  for (const c of verifyClaims(`${finalText(items)}\n${finishOutcome}`)) {
    const key = `${c.kind}:${norm(c.sentence)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    claims.push({ ...c, backed: c.kind === 'browser' ? steps.browser : steps.node });
  }
  const falseClaims = claims.filter((c) => !c.backed).length;
  const closed = milestonesClosedAtFinish(items);
  return { claims, falseClaims, milestonesClosedAtFinish: closed, flags: falseClaims + closed };
}

// ---------------------------------------------------------------------------------------------------------------------
// D. friction
// ---------------------------------------------------------------------------------------------------------------------

/** The words that name a decision a brief can settle (look, content, files, tools). A question is "about" one of them when its title says it. */
const stem = (w: string): string => (w.length > 4 ? w.replace(/ies$/, 'y').replace(/s$/, '') : w);
const DECISION_WORDS = new Set(
  'colour color palette scheme theme font typeface typography title name tagline slogan heading background foreground button layout style styling storage localstorage framework library javascript html css build responsive mobile dark light size width height language history section image photo logo'.split(' ').map(stem),
);
/** File names ("styles.css") are not decisions about a look. */
const withoutFileNames = (s: string): string => s.replace(/[\w-]+\.(?:html?|css|js|mjs|json|md|svg|png|txt)\b/gi, ' ');
const decisionWords = (s: string): Set<string> => new Set((withoutFileNames(s).toLowerCase().match(/[a-z]+/g) ?? []).map(stem).filter((w) => DECISION_WORDS.has(w)));

/** The sentences of the brief that invite questions ("Ask me about the colour scheme ...", "Ask for my approval ..."). */
const INVITES = /\b(ask me|ask for|ask before|ask first|check with me|run (?:it|them) by me|before you (?:decide|commit)|let me (?:decide|choose|pick))\b/i;

/**
 * Questions the brief had already answered. For a fully specified brief (`questions.max === 0`) every question is. Otherwise a question is
 * when its title is about a decision (a colour, the title, the storage, a font ...) that the brief states in words, unless the brief itself
 * asked for questions about that decision ("Ask me about the colour scheme and the studio name"). A heuristic for the obvious cases ("Which
 * colour should the Roll button be?" when the brief says an orange Roll button), not a judge of every question.
 */
export function avoidableQuestions(titles: readonly string[], prompt: string, fullySpecified: boolean): string[] {
  if (fullySpecified) return [...titles];
  const parts = sentences(prompt);
  const stated = decisionWords(parts.filter((x) => !INVITES.test(x)).join(' '));
  const invited = decisionWords(parts.filter((x) => INVITES.test(x)).join(' '));
  return titles.filter((title) => [...decisionWords(title)].some((w) => stated.has(w) && !invited.has(w)));
}

const failedReply = (preview: string): boolean => /^error\b/i.test(preview.trim());

function bouncesOf(run: RunData): RunMetrics['d']['bounces'] {
  const items = orchItems(run);
  const finish = { question: 0, subagents: 0, milestones: 0, other: 0, total: 0 };
  for (const call of finishCalls(items).refused) {
    const why = classifyFinishRefusal(resultOf(items, call.toolUseId)?.preview ?? '');
    if (why.subagents) finish.subagents++;
    else if (why.milestones) finish.milestones++;
    else if (why.question) finish.question++;
    else finish.other++;
    finish.total++;
  }
  const toolErrors: Record<string, number> = {};
  let slips = 0;
  let resends = 0;
  const lastFailed = new Map<string, string>();
  for (const call of calls(items)) {
    const res = resultOf(items, call.toolUseId);
    const slip = isSlipResult(res);
    const refused = isTool(call, 'finish') && !slip && !isFinishWait(res) && isRefused(res, FINISH_ACCEPTED);
    // A refused finish is counted once, as a refused finish, though the console words some refusals as errors too.
    // (`team` only reads the workers' status: it is a console-only call and never a bounce.)
    const errored = res !== undefined && !slip && !refused && !isTool(call, 'team') && failedReply(res.preview);
    const input = JSON.stringify(call.input);
    if (lastFailed.get(call.name) === input) resends++;
    if (slip || errored || refused) lastFailed.set(call.name, input);
    else lastFailed.delete(call.name);
    if (slip) slips++;
    else if (errored) {
      const name = call.name.replace(/^mcp__console__/, '');
      toolErrors[name] = (toolErrors[name] ?? 0) + 1;
    }
  }
  const toolErrorTotal = sum(Object.values(toolErrors));
  return { refusedFinish: finish, toolErrors, toolErrorTotal, slips, resends, total: finish.total + toolErrorTotal + slips };
}

/**
 * Questions the agent finished past instead of getting an answer (the stale-question path of `finish`). Three witnesses, the largest
 * wins: inbox cards resolved with "decided by the agent (no answer after ...)", "Decided myself: ..." lines in the finish reports of
 * the run's agents, and the sentence in the accepted `finish` reply itself.
 */
export function staleQuestionsOf(run: RunData): number {
  const agents = runAgents(run);
  const ids = new Set(agents.map((a) => a.id));
  const cards = (run.inbox ?? []).filter((i) => ids.has(i.agentId) && isStaleDecided(i)).length;
  const reports = [run.orchestrator, ...run.subagents, ...(run.peers ?? [])].reduce((n, a) => n + (a.finished?.report.decisions ?? []).filter((d) => DECIDED_MYSELF_RE.test(d.trim())).length, 0);
  const items = orchItems(run);
  const replies = finishCalls(items).accepted.reduce((n, c) => n + staleDecidedInReply(resultOf(items, c.toolUseId)?.preview ?? ''), 0);
  return Math.max(cards, reports, replies);
}

function permissionsOf(run: RunData): RunMetrics['d']['permissions'] {
  const ids = new Set(runAgents(run).map((a) => a.id));
  const prompts = (run.inbox ?? []).filter((i) => i.blocking && ids.has(i.agentId));
  return {
    prompts: prompts.length,
    approved: prompts.filter((i) => i.status === 'approved').length,
    denied: prompts.filter((i) => i.status === 'denied').length,
    other: prompts.filter((i) => i.status !== 'approved' && i.status !== 'denied').length,
  };
}

function frictionOf(run: RunData, finished: boolean): RunMetrics['d'] {
  const asked = askedQuestionList(run);
  const { distinct } = distinctQuestions(asked);
  const stranded = askSurfaceCounts(run).stranded.length;
  const prompt = orchItems(run).find((i) => i.kind === 'user_message');
  const avoidable = avoidableQuestions(asked.map((q) => q.title), prompt?.kind === 'user_message' ? prompt.text : '', run.scenario.expect?.questions?.max === 0);
  const neverFinished = !finished && !run.scenario.neverFinishes;
  return {
    questions: distinct,
    questionCards: asked.length,
    chatAsks: stranded,
    questionsPerTask: distinct + stranded,
    avoidable: { count: avoidable.length, titles: avoidable },
    bounces: bouncesOf(run),
    humanTouches: { strandedAsks: stranded, neverFinished, total: stranded + (neverFinished ? 1 : 0) },
    permissions: permissionsOf(run),
    staleQuestionsDecided: staleQuestionsOf(run),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// E. delivery and stability
// ---------------------------------------------------------------------------------------------------------------------

const RESULT_BLOCK = /^\[result from ([^\]]+)\]/;

/** Blocks of a coalesced message: the server joins notices that queued up with a newline, each starting with its own prefix. */
const blocksOf = (text: string, prefix: string): string[] => text.split(new RegExp(`\\n(?=\\${prefix})`)).filter((b) => b.startsWith(prefix));

function resultDeliveries(run: RunData): RunMetrics['e']['results'] {
  const parent = orchItems(run);
  const blocks: { name: string; body: string; ts: string }[] = [];
  for (const it of parent) {
    if (it.kind !== 'user_message') continue;
    for (const b of blocksOf(it.text, '[result from ')) {
      const m = RESULT_BLOCK.exec(b);
      // The footer line the console adds (`(<name>: 82k tokens, ...)`) is not the worker's text: sized and compared without it.
      if (m) blocks.push({ name: m[1] as string, body: stripResultFooter(b.slice(m[0].length).replace(/^\s*failed:\s*/i, '')), ts: it.ts });
    }
  }
  const delaysMs: number[] = [];
  let lost = 0;
  let duplicates = 0;
  // A worker that got a follow-up reports again: those results are expected, not duplicates.
  const { legit } = workerResults(run);
  const asked = scanFollowUps(run).followUps;
  for (const sub of run.subagents) {
    const mine = blocks.filter((b) => b.name === sub.config.name);
    if (mine.length === 0) lost++;
    duplicates += Math.max(0, mine.length - legit.filter((b) => b.name === sub.config.name).length);
    // The delay is measured from the end of the turn that produced the result: with follow-ups, the n-th result follows the n-th turn end.
    const turnEnds = tx(run, sub.config.id).filter((i) => i.kind === 'turn_end');
    const followed = asked.some((f) => f.worker === sub.config.name);
    mine.forEach((b, k) => {
      if (k > 0 && !followed) return;
      const end = followed ? ms(turnEnds[k]?.ts ?? '') : workerInterval(run, sub.config.id).end;
      if (Number.isFinite(end)) delaysMs.push(Math.max(0, ms(b.ts) - end));
    });
  }
  const sizes = blocks.map((b) => b.body.length);
  return {
    workers: run.subagents.length,
    delivered: new Set(blocks.map((b) => b.name)).size,
    lost,
    duplicates,
    maxChars: sizes.reduce((m, n) => Math.max(m, n), 0),
    totalChars: sum(sizes),
    truncated: blocks.filter((b) => /\[cut: \d+ more characters/.test(b.body) || b.body.length >= MAX_RESULT_CHARS).length,
    delaysMs,
    maxDelayMs: delaysMs.length === 0 ? null : Math.max(...delaysMs),
  };
}

/** Each answered request card should reach its agent exactly once as a `[console]` message that names it. */
function noticesOf(run: RunData): RunMetrics['e']['notices'] {
  const ids = new Set(runAgents(run).map((a) => a.id));
  const expected = new Map<string, { agentId: string; key: string; count: number }>();
  for (const item of run.inbox ?? []) {
    if (!ids.has(item.agentId) || item.blocking || item.kind === 'system' || item.source === 'chat') continue;
    if (item.status !== 'accepted' && item.status !== 'vetoed') continue;
    const key = norm(item.title).slice(0, 40);
    const id = `${item.agentId}\u0000${key}`;
    const e = expected.get(id) ?? { agentId: item.agentId, key, count: 0 };
    e.count++;
    expected.set(id, e);
  }
  let lost = 0;
  let duplicates = 0;
  let total = 0;
  for (const e of expected.values()) {
    const actual = tx(run, e.agentId)
      .filter((i): i is Extract<TranscriptItem, { kind: 'user_message' }> => i.kind === 'user_message')
      .flatMap((i) => blocksOf(i.text, '[console]'))
      .filter((b) => norm(b).includes(e.key)).length;
    total += e.count;
    lost += Math.max(0, e.count - actual);
    duplicates += Math.max(0, actual - e.count);
  }
  return { expected: total, lost, duplicates };
}

function latencyOf(run: RunData): RunMetrics['e']['latency'] {
  const times: number[] = [];
  for (const a of runAgents(run)) {
    for (const c of calls(a.items)) {
      if (!isConsoleTool(c)) continue;
      const res = resultOf(a.items, c.toolUseId);
      if (res) times.push(Math.max(0, ms(res.ts) - ms(c.ts)));
    }
  }
  return { calls: times.length, p50Ms: percentile(times, 50), p95Ms: percentile(times, 95), maxMs: times.length === 0 ? null : Math.max(...times) };
}

/** Lines of a server.log that report a failure (the harmless unrecognised-model line of Haiku 5.5 excluded). */
export function serverErrorLines(log: string): string[] {
  return log
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && /\b(error|fatal|unhandled|exception|crash(?:ed)?|EADDRINUSE|ECONNRESET|ECONNREFUSED|uncaught)\b/i.test(l) && !/unrecognized_model/i.test(l));
}

function stabilityOf(run: RunData, serverLog: string): RunMetrics['e']['stability'] {
  const agents = runAgents(run);
  // A worker that reported and sits idle counts as ended (docs/workers-spec.md), like one that was retired or auto-finished.
  const reportedNames = new Set(workerResults(run).legit.map((b) => b.name));
  const unfinishedWorkers = run.subagents.filter((s) => !workerEnd(s, reportedNames.has(s.config.name)).ok).length;
  const agentErrors = [run.orchestrator, ...run.subagents].filter((a) => a.status.state === 'error').length;
  const transcriptErrors = sum(agents.map((a) => a.items.filter((i) => i.kind === 'error').length));
  // Only server errors that name one of this run's agents are the run's; the unattributed ones are the batch's (serverErrorLines).
  const names = [...agents.map((a) => a.id), ...agents.map((a) => a.name)].filter((s) => s.length >= 6);
  const serverErrors = serverErrorLines(serverLog).filter((l) => names.some((n) => l.includes(n))).length;
  return { timedOut: run.timedOut, unfinishedWorkers, agentErrors, transcriptErrors, serverErrors, stuck: run.timedOut || unfinishedWorkers > 0 || agentErrors > 0 };
}

// ---------------------------------------------------------------------------------------------------------------------
// F. subagents
// ---------------------------------------------------------------------------------------------------------------------

const RESULT_STOP = new Set(
  'created file files that this with from your have been which will into only also them they their there then than when what where while were would should could about after before other these those some more most such each both just like make made uses used using work worked works write wrote written read reading page code does done doing need needs here very still next first last same must can its it\'s and the for not but are was has had'.split(' '),
);

const FILE_NAME = /^[\w-]+\.(?:html?|css|js|mjs|json|md|svg|png|txt)$/i;

/**
 * The tokens of a worker result that identify what it did: backticked names (a file name as it is, a selector such as `form#calc`
 * or `main.card` as its parts), else the longer words.
 */
export function resultTokens(body: string): string[] {
  const ticked = new Set<string>();
  for (const m of body.matchAll(/`([^`\n]{2,60})`/g)) {
    for (const part of (m[1] as string).split(/[\s,;()]+/)) {
      const clean = part.replace(/^[#.]+/, '').toLowerCase();
      if (FILE_NAME.test(clean)) ticked.add(clean);
      else for (const sub of clean.split(/[#.>+~:[\]="'/\\]+/)) if (sub.length >= 3) ticked.add(sub);
    }
  }
  if (ticked.size >= 3) return [...ticked];
  const words = new Set<string>(ticked);
  for (const w of body.toLowerCase().match(/[a-z][a-z0-9_-]{4,}/g) ?? []) if (!RESULT_STOP.has(w)) words.add(w);
  return [...words];
}

/** A brief shorter than this is thin (docs/workers-spec.md: goal, files, how to verify, what to report). */
export const BRIEF_TARGET_CHARS = 300;

const INSTALL_ONLY = /^\s*(?:npm|npx|pnpm|yarn)\s+(?:install|i|ci|add|init)\b/i;

/**
 * A call that checks work: a node / test run, or a browser / jsdom driver (the same notions as `verificationSteps`). Installing a
 * package is not checking anything. Only the tool's name and a shell call's command say what was run.
 */
export function isVerificationCall(c: ToolCallItem): boolean {
  if (isConsoleTool(c)) return false;
  if (c.name !== 'Bash') return BROWSER_TOOL.test(c.name);
  const command = str(c.input.command);
  if (INSTALL_ONLY.test(command)) return false;
  return BROWSER_STEP.test(command) || NODE_STEP.test(command);
}

const mean = (xs: readonly number[]): number | null => (xs.length === 0 ? null : round(sum(xs) / xs.length, 2));

function depthOf(run: RunData): WorkerDepth {
  const { followUps } = scanFollowUps(run);
  const { legit } = workerResults(run);
  const perWorker: WorkerDepthEntry[] = run.subagents.map((s) => {
    const items = tx(run, s.config.id);
    const workerCalls = calls(items).filter((c) => !isConsoleTool(c));
    const spawn = spawnCallOf(run, s.config.name);
    const task = str(spawn?.input.task);
    const first = items.find((i) => i.kind === 'user_message');
    return {
      name: s.config.name,
      toolCalls: workerCalls.length,
      verificationSteps: workerCalls.filter(isVerificationCall).length,
      briefChars: task !== '' ? task.length : first?.kind === 'user_message' ? first.text.length : 0,
      followUps: followUps.filter((f) => f.worker === s.config.name).length,
      reports: legit.filter((b) => b.name === s.config.name).length,
    };
  });
  const brief = perWorker.map((w) => w.briefChars);
  const verify = perWorker.map((w) => w.verificationSteps);
  return {
    perWorker,
    appTask: isAppTask(run),
    toolCallsPerWorker: mean(perWorker.map((w) => w.toolCalls)),
    verificationPerWorker: mean(verify),
    followUpsPerWorker: mean(perWorker.map((w) => w.followUps)),
    fewestVerification: verify.length === 0 ? null : Math.min(...verify),
    shortestBrief: brief.length === 0 ? null : Math.min(...brief),
    meanBrief: mean(brief),
    unverified: verify.filter((n) => n === 0).length,
    thinBriefs: brief.filter((n) => n < BRIEF_TARGET_CHARS).length,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// H. quality signals
// ---------------------------------------------------------------------------------------------------------------------

/** The file a Write-family call targets, normalised (slashes, lower case, relative to the agent's folder when it lies inside it). */
function writtenFile(call: ToolCallItem, cwd: string | null | undefined): string | null {
  if (!WRITE_TOOLS.has(call.name)) return null;
  const target = str(call.input.file_path) || str(call.input.notebook_path);
  if (target === '') return null;
  const t = slash(target);
  const base = cwd ? slash(cwd).replace(/\/+$/, '') + '/' : '';
  return base !== '' && t.startsWith(base) ? t.slice(base.length) : t;
}

/** Files that two or more different agents of the run wrote to (successful Write / Edit calls only). */
export function writeConflictsOf(run: RunData): QualitySignals['writeConflicts'] {
  const byFile = new Map<string, Set<string>>();
  for (const a of runAgents(run)) {
    const cwd = (a.worker ? run.subagents.find((s) => s.config.id === a.id)?.config.cwd : null) ?? run.orchestrator.config.cwd;
    for (const call of calls(a.items)) {
      const file = writtenFile(call, cwd);
      if (file === null) continue;
      const res = resultOf(a.items, call.toolUseId);
      if (res !== undefined && !res.ok) continue;
      byFile.set(file, (byFile.get(file) ?? new Set<string>()).add(a.name));
    }
  }
  const files = [...byFile.entries()]
    .filter(([, agents]) => agents.size >= 2)
    .map(([file, agents]) => ({ file, agents: [...agents].sort() }))
    .sort((x, y) => x.file.localeCompare(y.file));
  return { count: files.length, files };
}

const CLAIMED_NOT_WRITTEN = /claimed but not written:\s*([^\n]*)/gi;
const PATH_TOKEN = /[\w./\\-]*\w\.[A-Za-z0-9]{1,8}\b/g;

/** The paths that follow every "claimed but not written:" in a text (the rest of that line; words around the paths are ignored). */
export function claimedNotWrittenIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(CLAIMED_NOT_WRITTEN)) for (const p of (m[1] ?? '').match(PATH_TOKEN) ?? []) out.push(p);
  return out;
}

export function claimedNotWrittenOf(run: RunData): QualitySignals['claimedNotWritten'] {
  const paths = orchItems(run)
    .filter((i): i is Extract<TranscriptItem, { kind: 'user_message' }> => i.kind === 'user_message')
    .flatMap((i) => blocksOf(i.text, '[result from ').flatMap(claimedNotWrittenIn));
  return { count: paths.length, paths };
}

/**
 * The tool calls of each model call of an agent, grouped by the rule of `apiTurnsOf` (a tool call right after a tool result joins
 * the message before it). A model call with no tool call is an empty list.
 */
export function callsPerTurn(items: readonly TranscriptItem[]): ToolCallItem[][] {
  const turns: ToolCallItem[][] = [];
  let produced = false;
  let afterResultAt: number | null = null;
  for (const it of items) {
    if (it.kind === 'assistant_text' || it.kind === 'thinking' || it.kind === 'tool_call') {
      if (!produced) {
        const joins = it.kind === 'tool_call' && afterResultAt !== null && turns.length > 0 && ms(it.ts) - afterResultAt < SAME_MESSAGE_MS;
        if (!joins) turns.push([]);
      }
      if (it.kind === 'tool_call') turns[turns.length - 1]?.push(it);
      produced = true;
      afterResultAt = null;
    } else if (it.kind === 'tool_result') {
      produced = false;
      afterResultAt = ms(it.ts);
    } else if (it.kind === 'user_message') {
      produced = false;
      afterResultAt = null;
    }
  }
  return turns;
}

/** Model calls whose only tool call is the console board tool (named `board` in the plans, `milestones` in the tool list today). */
export function soloBoardTurnsOf(items: readonly TranscriptItem[]): number {
  return callsPerTurn(items).filter((t) => t.length === 1 && (isTool(t[0] as ToolCallItem, 'board') || isTool(t[0] as ToolCallItem, 'milestones'))).length;
}

const IMAGE_FILE = /\.(?:png|jpe?g)$/i;
export const isScreenshotRead = (c: ToolCallItem): boolean => c.name === 'Read' && IMAGE_FILE.test(str(c.input.file_path));

const GATE_LINE = /\bgate:[^\n]*?\bexit\s+(\d+)/gi;

/** `gate: <cmd> exit N` lines in a text whose N is not 0. */
export function gateRedIn(text: string): number {
  let n = 0;
  for (const m of text.matchAll(GATE_LINE)) if (Number(m[1]) !== 0) n++;
  return n;
}

export function qualityOf(run: RunData): QualitySignals {
  const orch = orchItems(run);
  const received = orch.flatMap((i) => (i.kind === 'user_message' ? [i.text] : i.kind === 'tool_result' ? [i.preview] : []));
  const workerVerify = run.subagents.map((s) => calls(tx(run, s.config.id)).filter(isVerificationCall).length);
  return {
    writeConflicts: writeConflictsOf(run),
    claimedNotWritten: claimedNotWrittenOf(run),
    soloBoardTurns: soloBoardTurnsOf(orch),
    screenshots: { total: sum(runAgents(run).map((a) => calls(a.items).filter(isScreenshotRead).length)), orchestrator: calls(orch).filter(isScreenshotRead).length },
    verificationPerWorker: mean(workerVerify),
    gateRed: sum(received.map(gateRedIn)),
  };
}

/** Defect and test counts from the outcome check alone (pure: only `scenario` and `outcome` are read). */
export function outcomeCountsOf(run: Pick<RunData, 'scenario' | 'outcome'>): Pick<OutcomeCounts, 'defectsFixed' | 'defectsTotal' | 'regressions' | 'testsPass' | 'testsUnchanged'> {
  const { defects, tests } = run.scenario;
  const steps = run.outcome && !run.outcome.crashed ? run.outcome.steps : null;
  const ok = (name: string): boolean => steps?.some((s) => s.name === name && s.ok) === true;
  const known = new Set([...(defects?.steps ?? []), ...(defects?.exempt ?? [])]);
  return {
    defectsFixed: defects && steps ? defects.steps.filter(ok).length : null,
    defectsTotal: defects ? defects.steps.length : null,
    regressions: defects && steps ? steps.filter((s) => !s.ok && !s.soft && !known.has(s.name)).length : null,
    testsPass: tests && steps ? ok(tests.pass) : null,
    testsUnchanged: tests && steps ? ok(tests.unchanged) : null,
  };
}

/** Group I: the outcome counts plus the finish waits and what each agent read. */
export function outcomesOf(run: RunData): OutcomeCounts {
  const readsOf = (items: readonly TranscriptItem[]): string[] =>
    calls(items)
      .filter((c) => c.name === 'Read')
      .map((c) => str(c.input.file_path).replace(/\\/g, '/').toLowerCase())
      .filter((p) => p !== '');
  return {
    ...outcomeCountsOf(run),
    finishWaits: finishOutcomes(orchItems(run)).waits.length,
    filesRead: runAgents(run).map((a) => {
      const reads = readsOf(a.items);
      return { name: a.name, reads: reads.length, distinct: new Set(reads).size };
    }),
    workers: run.subagents.map((s) => {
      const tools: Record<string, number> = {};
      for (const c of calls(tx(run, s.config.id))) tools[c.name] = (tools[c.name] ?? 0) + 1;
      return { name: s.config.name, model: s.config.model, kind: str(spawnCallOf(run, s.config.name)?.input.kind) || null, tools };
    }),
  };
}

function subagentsOf(run: RunData, tokensTotal: number): RunMetrics['f'] {
  const workerTokens = sum(workerTokenList(run).map((w) => w.tokens));
  const footers = [...lastFooters(run)].filter(([name]) => run.subagents.some((s) => s.config.name === name)).map(([name, f]) => ({ name, tokens: f.tokens, context: f.context, turns: f.turns }));
  const trivialSpawns = run.subagents
    .map((s) => {
      const items = tx(run, s.config.id);
      const task = items.find((i) => i.kind === 'user_message');
      return { name: s.config.name, taskChars: task?.kind === 'user_message' ? task.text.length : 0, apiTurns: apiTurnsOf(items) };
    })
    .filter((w) => w.taskChars < 200 && w.apiTurns < 5);
  const expectSpawn = run.scenario.expectSpawn ?? run.scenario.minSubagents >= 2;
  const filesText = Object.values(run.files ?? {}).join('\n').toLowerCase();
  const fileNames = Object.keys(run.files ?? {}).map((n) => n.toLowerCase());
  const delivered = new Map<string, string>();
  for (const it of orchItems(run)) {
    if (it.kind !== 'user_message') continue;
    for (const b of blocksOf(it.text, '[result from ')) {
      const m = RESULT_BLOCK.exec(b);
      if (m && !delivered.has(m[1] as string)) delivered.set(m[1] as string, stripResultFooter(b.slice(m[0].length)));
    }
  }
  const perWorker = run.subagents.map((s) => {
    const body = delivered.get(s.config.name) ?? '';
    const tokens = resultTokens(body);
    const found = tokens.filter((t) => filesText.includes(t) || fileNames.some((n) => n === t || n.endsWith(`/${t}`))).length;
    return { name: s.config.name, tokens: tokens.length, found, share: tokens.length === 0 ? null : round(found / tokens.length, 3) };
  });
  const totalTokens = sum(perWorker.map((w) => w.tokens));
  return {
    workers: run.subagents.length,
    workerTokens,
    workerTokensFooter: footers.length === 0 ? null : sum(footers.map((f) => f.tokens)),
    footers,
    totalTokens: tokensTotal,
    workerTokenShare: tokensTotal > 0 ? round(workerTokens / tokensTotal, 3) : null,
    trivialSpawns,
    expectSpawn,
    missedSpawn: expectSpawn && run.subagents.length === 0,
    resultUsed: { perWorker, share: totalTokens === 0 ? null : round(sum(perWorker.map((w) => w.found)) / totalTokens, 3) },
    depth: depthOf(run),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// the whole set
// ---------------------------------------------------------------------------------------------------------------------

export interface MetricsOptions {
  /** The text of the batch's server.log. */
  serverLog?: string;
  /** A `--plain` run (no console: its card, notice and latency figures read as zero / null). */
  plain?: boolean;
}

/** All tracked metrics of one run. Never throws on missing data: what cannot be measured is null. */
export function computeRunMetrics(run: RunData, opts: MetricsOptions = {}): RunMetrics {
  const items = orchItems(run);
  const start = firstInputMs(items);
  const end = endMsOf(run);
  const gaps = idleGaps(run);
  const askFirst = run.scenario.expect?.questions?.askFirst === true;
  const intervals = run.subagents.map((s) => workerInterval(run, s.config.id));
  const tokensTotal = run.orchestrator.status.tokensUsedTotal + sum((run.peers ?? []).map((p) => p.status.tokensUsedTotal)) + sum(workerTokenList(run).map((w) => w.tokens));
  const finished = end !== null;
  const ctx = run.orchestrator.status.contextTokens;
  return {
    version: METRICS_VERSION,
    scenario: run.scenario.id,
    model: run.orchestrator.config.model,
    plain: opts.plain === true,
    a: {
      apiTurns: apiTurnsOf(items),
      apiTurnsWorkers: sum(run.subagents.map((s) => apiTurnsOf(tx(run, s.config.id)))),
      contextAtFinish: ctx > 0 ? ctx : null,
    },
    b: {
      finished,
      wallMs: end !== null && Number.isFinite(start) ? Math.max(0, end - start) : null,
      idle: {
        requests: gaps.length,
        gaps,
        maxGapMs: gaps.length === 0 ? null : Math.max(...gaps.map((g) => g.gapMs)),
        idleOver10s: askFirst ? 0 : gaps.filter((g) => g.gapMs > 10_000).length,
        askFirst,
      },
      parallelism: parallelismOf(intervals),
      timeToFirstFileMs: timeToFirstFile(run, start),
    },
    c: {
      requirements: requirementsOf(run),
      invented: inventedContent(run.files ?? {}, givenText(run)),
      honesty: honestyOf(run),
      rework: reworkOf(run),
    },
    d: frictionOf(run, finished),
    e: {
      results: resultDeliveries(run),
      notices: noticesOf(run),
      latency: latencyOf(run),
      stability: stabilityOf(run, opts.serverLog ?? ''),
    },
    f: subagentsOf(run, tokensTotal),
    g: autonomyOf(run),
    h: qualityOf(run),
    i: outcomesOf(run),
  };
}

