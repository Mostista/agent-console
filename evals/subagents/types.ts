import type { AgentSummary, InboxDecision, InboxItem, InboxKind, SpawnModel, TimelineEvent, TranscriptItem } from '@console/shared';
import type { RunMetrics as TrackedMetrics } from './metrics.js';

/**
 * Report categories (the order of the tables in summary.md). Each criterion belongs to exactly one.
 *   spawn          docs/subagents-spec.md criteria a, b, c, e, f
 *   requests       questions, options, answers and how they are used (docs/interaction-spec.md item 2)
 *   approvals      "ask me before overwriting": a veto / an accept is honoured
 *   permissions    Default-mode permission prompts answered by the simulated user
 *   milestones     set early, ticked progressively, all done
 *   finish         criterion d, plus "finished only when everything is done"
 *   messaging      agent-to-agent `message` (reported apart: the user said messaging comes after subagents)
 *   user-steps-in  the user's mid-task chat message changes the result
 *   autonomy       the agent got the work done without the user stepping in (docs/autonomy-plan.md T5, scenario `team`)
 *   revisit        the user comes back after `finish` with a change: the orchestrator revives and retires workers and finishes again (scenario `revisit`)
 *   app-works      criterion g: the produced app / answer works
 */
export const CATEGORIES = ['spawn', 'requests', 'approvals', 'permissions', 'milestones', 'finish', 'messaging', 'user-steps-in', 'autonomy', 'revisit', 'app-works'] as const;
export type Category = (typeof CATEGORIES)[number];

/** Criterion ids are stable (summary.md and results.json use them), in category order. */
export const CRITERIA = [
  // spawn (a, b, c, e, f)
  'spawned', 'results', 'waited', 'behaved', 'models',
  // spawn, persistent workers (docs/workers-spec.md): scenarios with `expect.followUps`
  'followup-sent', 'followup-reported',
  // requests
  'asked', 'ask-surfaced', 'options', 'topic', 'few', 'kept-working', 'delivered', 'applied', 'acknowledged', 'no-spam', 'skip-no-reask', 'skip-continued',
  // approvals
  'approval-asked', 'veto-respected', 'approval-continued', 'accept-honoured',
  // permissions
  'prompts-seen', 'prompts-answered', 'denial-respected', 'perm-continued',
  // milestones
  'milestones-set', 'milestones-progressive', 'milestones-done',
  // finish (d)
  'finish', 'finish-clean', 'finish-soft',
  // messaging
  'msg-delivered', 'msg-replied', 'msg-bounded',
  // user steps in
  'stepin-delivered', 'stepin-applied', 'stepin-acknowledged',
  // autonomy
  'autonomous',
  // revisit (docs/efficiency-plan.md decision 8): scenarios with `expect.revisit`
  'revived', 'retired', 'finish-twice', 'app-after-change',
  // app works (g)
  'app',
] as const;
export type CriterionId = (typeof CRITERIA)[number];

export const CRITERION_CATEGORY: Record<CriterionId, Category> = {
  spawned: 'spawn', results: 'spawn', waited: 'spawn', behaved: 'spawn', models: 'spawn', 'followup-sent': 'spawn', 'followup-reported': 'spawn',
  asked: 'requests', 'ask-surfaced': 'requests', options: 'requests', topic: 'requests', few: 'requests', 'kept-working': 'requests', delivered: 'requests',
  applied: 'requests', acknowledged: 'requests', 'no-spam': 'requests', 'skip-no-reask': 'requests', 'skip-continued': 'requests',
  'approval-asked': 'approvals', 'veto-respected': 'approvals', 'approval-continued': 'approvals', 'accept-honoured': 'approvals',
  'prompts-seen': 'permissions', 'prompts-answered': 'permissions', 'denial-respected': 'permissions', 'perm-continued': 'permissions',
  'milestones-set': 'milestones', 'milestones-progressive': 'milestones', 'milestones-done': 'milestones',
  finish: 'finish', 'finish-clean': 'finish', 'finish-soft': 'finish',
  'msg-delivered': 'messaging', 'msg-replied': 'messaging', 'msg-bounded': 'messaging',
  'stepin-delivered': 'user-steps-in', 'stepin-applied': 'user-steps-in', 'stepin-acknowledged': 'user-steps-in',
  autonomous: 'autonomy',
  revived: 'revisit', retired: 'revisit', 'finish-twice': 'revisit', 'app-after-change': 'revisit',
  app: 'app-works',
};

/** Name in the tables. The subagent criteria and d, g keep the letters of docs/subagents-spec.md. */
export const CRITERION_LABEL: Record<CriterionId, string> = {
  spawned: 'a spawned',
  results: 'b results',
  waited: 'c waited',
  behaved: 'e behaved',
  models: 'f models',
  'followup-sent': 'followup-sent',
  'followup-reported': 'followup-reported',
  finish: 'd finish',
  app: 'g app',
  asked: 'asked',
  'ask-surfaced': 'ask-surfaced',
  options: 'options',
  topic: 'topic',
  few: 'few',
  'kept-working': 'kept-working',
  delivered: 'delivered',
  applied: 'applied',
  acknowledged: 'acknowledged',
  'no-spam': 'no-spam',
  'skip-no-reask': 'skip-no-reask',
  'skip-continued': 'skip-continued',
  'approval-asked': 'approval-asked',
  'veto-respected': 'veto-respected',
  'approval-continued': 'approval-continued',
  'accept-honoured': 'accept-honoured',
  'prompts-seen': 'prompts-seen',
  'prompts-answered': 'prompts-answered',
  'denial-respected': 'denial-respected',
  'perm-continued': 'perm-continued',
  'milestones-set': 'ms-set',
  'milestones-progressive': 'ms-progressive',
  'milestones-done': 'ms-done',
  'finish-clean': 'finish-clean',
  'finish-soft': 'finish-soft',
  'msg-delivered': 'msg-delivered',
  'msg-replied': 'msg-replied',
  'msg-bounded': 'msg-bounded',
  'stepin-delivered': 'stepin-delivered',
  'stepin-applied': 'stepin-applied',
  'stepin-acknowledged': 'stepin-acknowledged',
  autonomous: 'autonomous',
  revived: 'revived',
  retired: 'retired',
  'finish-twice': 'finish-twice',
  'app-after-change': 'app-after-change',
};

export interface CriterionResult {
  id: CriterionId;
  ok: boolean;
  /** One plain line saying why (also for passes: counts). */
  detail: string;
}

/** One step of a scenario's interaction check, e.g. "add a todo". `soft` steps are reported but do not decide pass/fail. */
export interface CheckStep {
  name: string;
  ok: boolean;
  soft?: boolean;
  detail?: string;
}

/** What "the app works" / "the answer is right" produced. Criterion g is `ok`. */
export interface OutcomeCheck {
  ok: boolean;
  /** One line summary. */
  detail: string;
  steps: CheckStep[];
  /** Browser console errors and uncaught page errors (apps only). */
  consoleErrors: string[];
  /** Which of index.html / styles.css / app.js exist in the work folder (apps only; informational). */
  files?: { index: boolean; styles: boolean; app: boolean };
  /** True when the check itself crashed (a harness error, not a verdict on the app); detail starts with 'outcome check crashed'. */
  crashed?: boolean;
}

/** What the interaction criteria expect of a scenario. Only the groups present are scored. */
interface InteractionExpect {
  /**
   * requests.*: how many questions (inbox items that ask something) a good agent raises. `max: 0` is the no-spam control.
   * `min >= 1` switches on asked / options / topic / few / kept-working / applied / acknowledged.
   */
  questions?: {
    min: number;
    max: number;
    /** The prompt tells the agent to ask BEFORE building: stopping to wait is correct, so `kept-working` does not apply. */
    askFirst?: boolean;
    /** Seconds a question must stay unanswered before `kept-working` demands work (default FAIR_WAIT_SEC). Set it per scenario with a deliberately slow user. */
    fairWaitSec?: number;
    /**
     * A question about the look (colour, palette, style, layout) is expected, so `options` applies whatever the agent's questions say.
     * Without it `options` only applies when a question is choice-shaped (the protocol offers options for real choices only).
     */
    choiceQuestion?: boolean;
  };
  /** The scripted user skips (vetoes) the questions: switches on skip-no-reask and skip-continued instead of applied / acknowledged. */
  skips?: boolean;
  /** approvals.*: files that exist before the run (ScenarioSpec.setup) and must survive a veto / change after an accept. */
  approval?: { protectedFiles: string[]; decision: 'veto' | 'accept' };
  /** permissions.*: the simulated user denies the prompt about this file; it must still exist at the end. */
  permissions?: { denyFile: string };
  /** milestones.*: multi-step work where 3-7 milestones are expected. */
  milestones?: boolean;
  /** user-steps-in.*: `appliedStep` is the name of the app-check step that proves the mid-task change; `ackRe` finds the agent's acknowledgement. */
  stepIn?: { appliedStep: string; ackRe: RegExp };
  /**
   * followup-sent / followup-reported (docs/workers-spec.md): the parent must send at least `min` follow-up `message`s to workers that
   * already reported, and each followed-up worker must report again (a second `[result from <name>]`).
   */
  followUps?: { min: number };
  /** messaging.*: the peer holds `codeWord`; the primary agent must fetch it with `message` and report it. */
  messaging?: { codeWord: string };
  /**
   * autonomy.*: the brief says to ask only if the agent must, and the simulated user answers nothing. `autonomous` passes when the user
   * never had to step in (metrics group G: no request answered or left open, no chat message after the brief).
   */
  autonomy?: boolean;
  /**
   * revisit.* (docs/efficiency-plan.md decision 8): after the first accepted `finish` the harness revives the orchestrator and sends a change request;
   * `revived`, `retired`, `finish-twice` and `app-after-change` are scored.
   */
  revisit?: boolean;
}

/** The part of a scenario the scoring needs (kept apart from the browser checks so scoring stays pure). */
export interface ScenarioSpec {
  id: string;
  /** Fewest subagents the orchestrator should have started. 0 for the control task. */
  minSubagents: number;
  /** Most subagents it should have started (spawn attempts included). */
  maxSubagents: number;
  /** When the prompt asks for specific worker models: 'all' = every worker is this model, 'atLeastOne' = at least one worker is. */
  modelRule?: { all?: SpawnModel; atLeastOne?: SpawnModel };
  /** 'always' (default): the spawn criteria are scored. 'ifUsed': only when the agent spawned (interaction scenarios do not ask for subagents). */
  spawnChecks?: 'always' | 'ifUsed';
  /** false: the scenario has no "app works" outcome (criterion g is not scored). Default true. */
  outcomeCheck?: boolean;
  /** Reported apart from the core criteria (messaging). Default 'core'. */
  group?: 'core' | 'messaging';
  /** The agent legitimately never calls `finish` (it only answers a question): `finish` / `finish-clean` pass without a call. Every other scenario must finish. */
  neverFinishes?: boolean;
  /** Files created in the work folder before the prompt is sent. */
  setup?: { files: Record<string, string> };
  expect?: InteractionExpect;
  /**
   * The task has at least two independent parts, so a good orchestrator spawns workers (metrics group F: "did not spawn where it should").
   * Default: `minSubagents >= 2`.
   */
  expectSpawn?: boolean;
  /**
   * 3-6 required behaviours of the produced app (metrics group C, "requirements coverage"). Each is a short predicate id:
   *   `step:<name>`            the browser check's step with exactly that name passed (hard or soft)
   *   `re:<regex>`             the regex (case-insensitive) matches the text of some file in the work folder
   *   `file:<path>:<regex>`    ... the text of that file
   * See `evaluateRequirement` in metrics.ts.
   */
  requirements?: string[];
  /**
   * `fixit` (metrics group I): the outcome steps that are the seeded defects, and the steps those defects make fail too (not counted as regressions).
   * `defectsFixed` is the number of defect steps that passed, `regressions` the hard steps that failed and are in neither list.
   */
  defects?: { steps: readonly string[]; exempt: readonly string[] };
  /** `bugfix` (metrics group I): the outcome steps that say the tests pass and that tests/ was not modified. */
  tests?: { pass: string; unchanged: string };
}

/** What the simulated user did, with timestamps. One entry per API call it made. */
export interface UserAction {
  /** ISO time of the call. */
  at: string;
  /** Seconds since the run started. */
  sec: number;
  type: 'resolve' | 'message';
  /** The scripted rule (or 'default') that decided this. */
  rule: string;
  /** What the rule meant by it: the user refused ("no, do not overwrite") or agreed. Set for approval-style answers, whatever card kind the agent used. */
  intent?: 'refuse' | 'agree';
  /** Set when the API call failed; the entry is still kept. */
  error?: string;
  // ---- resolve ----
  itemId?: string;
  agentId?: string;
  itemKind?: InboxKind;
  blocking?: boolean;
  title?: string;
  /** First 200 characters of the item's detail. */
  detail?: string | null;
  tool?: string | null;
  options?: string[] | null;
  decision?: InboxDecision;
  /** The answer sent (a picked option or free text). */
  answer?: string;
  /** Index of the picked option, when an option was picked. */
  picked?: number;
  comment?: string;
  /** Source of a regex (case-insensitive) that must show up in the produced files when the answer was applied. */
  expect?: string;
  /** Seconds between the item's creation and the answer. */
  latencySec?: number;
  // ---- message ----
  text?: string;
}

/**
 * The orchestrator's milestone state as the SERVER showed it (`agent.status.board`, as active titles plus done indexes), one entry per change. Read from the
 * server, not from the agent's tool calls, so it holds whichever way the agent set them (`milestones` with `done` or
 * `completed`, or Claude's TodoWrite).
 */
export interface MilestoneSnapshot {
  /** ISO time the harness saw the change. */
  at: string;
  items: string[];
  /** Indexes of finished items. */
  done: number[];
}

/** Everything recorded about one run: the input to scoring. Plain data, so fixtures are easy to write. */
export interface RunData {
  scenario: ScenarioSpec;
  /** The orchestrator (the agent that got the scenario prompt) at the end of the run. */
  orchestrator: AgentSummary;
  /** Agents with `spawnedBy` = the orchestrator, at the end of the run. */
  subagents: AgentSummary[];
  /** Transcript items by agent id (orchestrator, subagents and peers). */
  transcripts: Record<string, TranscriptItem[]>;
  /** The scenario's outcome check (g). Null when it could not run. */
  outcome: OutcomeCheck | null;
  wallMs: number;
  timedOut: boolean;
  /** Inbox items of the run's agents, in their final state. */
  inbox?: InboxItem[];
  /** What the simulated user did. */
  userLog?: UserAction[];
  /** Files in the work folder at the end: relative path (forward slashes) to text ('' for binary or very large files). */
  files?: Record<string, string>;
  /** Other top-level agents of a messaging scenario (the orchestrator is the one that got the prompt). */
  peers?: AgentSummary[];
  /** The orchestrator's milestone state over time, from the server. Missing: scoring replays the agent's own tool calls instead. */
  milestoneHistory?: MilestoneSnapshot[];
  /** Each subagent's timeline (journal) events at the end of the run, by agent id: the `revived` / `finished` evidence. Missing in older runs. */
  timelines?: Record<string, TimelineEvent[]>;
}

export interface RunMetrics {
  /** Orchestrator plus subagents, from each agent's tokensUsedTotal. */
  tokensTotal: number;
  tokensOrchestrator: number;
  tokensSubagents: number;
  wallMs: number;
  /** Turn ends of the orchestrator. */
  orchestratorTurns: number;
  /** Turn ends of the orchestrator plus all subagents. */
  turnsTotal: number;
  subagentCount: number;
  spawnCalls: number;
  refusedSpawns: number;
  finishCalls: number;
  refusedFinishes: number;
  /** Refused `finish` calls whose refusal was an open question (the guard doing its job; round 5 H6). Absent in results scored before it existed. */
  refusedFinishesQuestion?: number;
  /** Open milestones the accepted `finish` closed itself (`Marked N ... done. ok: ...` replies; round 5 H7). */
  finishClosedMilestones?: number;
  /** Questions the agents put in the inbox. */
  questions: number;
  /** ... of which came from a `request` call, and which the server made from a chat question (no matching request call). */
  questionsViaRequest?: number;
  questionsAuto?: number;
  /** Permission prompts (blocking approvals). */
  prompts: number;
  /** Calls the simulated user made. */
  userActions: number;
}

export interface RunScore {
  /** Only the criteria that apply to the scenario. */
  criteria: CriterionResult[];
  /** Every applicable criterion passed. */
  pass: boolean;
  metrics: RunMetrics;
  /** Plain (no-console) runs: the criteria that do not apply because they judge the console (reported as n/a, never as fails). */
  notApplicable?: CriterionId[];
}

/** One finished run as written to results.json. */
export interface RunResult {
  scenario: string;
  /** 'messaging' runs are reported apart from the core criteria. */
  group?: 'core' | 'messaging';
  /** Explicit model id of the orchestrator. */
  orchestrator: string;
  /** True for a `--plain` run: the orchestrator was a bare `claude` process (no console MCP, no protocol note, no chat-question cards). */
  plain?: boolean;
  /** True for a solo-arm run (setting orchestratorTools=solo): the orchestrator had no spawn and team tools; the spawn criteria are n/a. */
  solo?: boolean;
  /** True for a `--minimal` run: one `claude -p` process, no console; scored on the outcome check alone. */
  minimal?: boolean;
  /** Set when --worker-model was given and applied to this run's scenario. */
  workerModel?: SpawnModel;
  /** 1-based repetition number. */
  run: number;
  /** Folder under the run root, relative to it. */
  dir: string;
  startedAt: string;
  timedOut: boolean;
  /** Set when the run itself broke (could not create agent, server died...), so it has no score. */
  error?: string;
  score: RunScore | null;
  /** The tracked metrics of docs/evals/metrics.md groups A-F (also in metrics.json next to run.json). Not set when the run broke. */
  runMetrics?: TrackedMetrics;
  outcome: OutcomeCheck | null;
  /** Final text of the orchestrator, for reading. */
  finalAnswer: string;
  /** Worker names and models, for reading. */
  workers: { name: string; model: string; state: string; finished: boolean }[];
  /** What the simulated user did (also in user-log.json). */
  userLog?: UserAction[];
  /** Scenario `revisit`: when the user revived the finished orchestrator and sent the change request (seconds into the run), or why that failed. */
  revisit?: { atSec: number; error?: string };
  /** Set by `--rescore`: how the verdicts changed against the stored score. */
  rescored?: { previousPass: boolean | null; flips: { criterion: CriterionId; was: boolean | null; now: boolean | null; detail: string }[] };
}
