import type { AgentSummary, SpawnModel, TranscriptItem } from '@console/shared';

/** The seven pass/fail criteria of docs/subagents-spec.md "Evaluation" (a..g); h (tokens, time, turns) is metrics only. */
export const CRITERIA = ['spawned', 'results', 'waited', 'finish', 'behaved', 'models', 'app'] as const;
export type CriterionId = (typeof CRITERIA)[number];

export const CRITERION_LABEL: Record<CriterionId, string> = {
  spawned: 'a spawned',
  results: 'b results',
  waited: 'c waited',
  finish: 'd finish',
  behaved: 'e behaved',
  models: 'f models',
  app: 'g app',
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
}

/** Everything recorded about one run: the input to scoring. Plain data, so fixtures are easy to write. */
export interface RunData {
  scenario: ScenarioSpec;
  /** The orchestrator at the end of the run. */
  orchestrator: AgentSummary;
  /** Agents with `spawnedBy` = the orchestrator, at the end of the run. */
  subagents: AgentSummary[];
  /** Transcript items by agent id (orchestrator and subagents). */
  transcripts: Record<string, TranscriptItem[]>;
  /** The scenario's outcome check (g). Null when it could not run. */
  outcome: OutcomeCheck | null;
  wallMs: number;
  timedOut: boolean;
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
}

export interface RunScore {
  criteria: CriterionResult[];
  /** All seven criteria passed. */
  pass: boolean;
  metrics: RunMetrics;
}

/** One finished run as written to results.json. */
export interface RunResult {
  scenario: string;
  /** Explicit model id of the orchestrator. */
  orchestrator: string;
  /** 1-based repetition number. */
  run: number;
  /** Folder under the run root, relative to it. */
  dir: string;
  startedAt: string;
  timedOut: boolean;
  /** Set when the run itself broke (could not create agent, server died...), so it has no score. */
  error?: string;
  score: RunScore | null;
  outcome: OutcomeCheck | null;
  /** Final text of the orchestrator, for reading. */
  finalAnswer: string;
  /** Worker names and models, for reading. */
  workers: { name: string; model: string; state: string; finished: boolean }[];
}
