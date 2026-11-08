/** Command-line parsing for `npm run eval:subagents`. Pure, so it is tested. */
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { MODELS, type EffortLevel, type SpawnModel } from '@console/shared';
import { SCENARIOS, scenarioById, scenariosInCategories } from './registry.js';
import { CATEGORIES, type Category } from './types.js';

/** The orchestrator models the eval accepts; short names map to explicit ids (never aliases). */
const ORCHESTRATOR_ALIASES: Record<string, string> = {
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-5',
  opus: 'claude-opus-5-5',
  fable: 'claude-fable-5-1',
};

/** Per-run timeout when neither --timeout-min nor the scenario says otherwise: app builds with questions take a while. */
export const DEFAULT_TIMEOUT_MIN = 20;

export interface EvalArgs {
  orchestrators: string[];
  /** The scenarios to run, after --scenarios and --categories. */
  scenarios: string[];
  /** The --categories filter, or null. */
  categories: Category[] | null;
  runs: number;
  variant: string | null;
  concurrency: number;
  /** null: each scenario's own timeout (DEFAULT_TIMEOUT_MIN when it has none). */
  timeoutMin: number | null;
  settleSec: number;
  stuckSec: number;
  maxAgents: number;
  /** The orchestrator's `--effort` (--orchestrator-effort / --effort). null = `none`: the harness sends no effort, so the `orchestratorEffort` setting can apply. */
  effort: EffortLevel | null;
  fake: boolean;
  /** --plain: the control condition. The orchestrator is a bare `claude` process: no console MCP, no protocol note. */
  plain: boolean;
  list: boolean;
  help: boolean;
  /** --rescore: run folders to score again from their stored data (no agents run). Empty: a normal run. */
  rescore: string[];
  /** --tokens: run folders to account tokens for from their stored data (no agents run). Empty: a normal run. */
  tokens: string[];
  /** --scoreboard: run folders whose tracked metrics (docs/evals/metrics.md) are written to a scoreboard file (no agents run). Empty: not asked. */
  scoreboard: string[];
  /** --prev: run folders of the previous round, shown in [brackets] next to the scoreboard's values. */
  prev: string[];
  /** --out: where --scoreboard writes (default docs/evals/scoreboard.md). */
  out: string | null;
  serverPort: number;
  webPort: number;
  /** --worker-model: every selected spawn scenario asks for workers of this model (modelRule.all plus one sentence in the brief). */
  workerModel: SpawnModel | null;
  /** --settings: a JSON object PATCHed to the isolated server's /api/settings before the first run (keys are the server's business). */
  settings: Record<string, unknown> | null;
  /** --arm: a free label for this round's configuration, printed in summary.md and the scoreboard. */
  arm: string | null;
  /** --revisit-delay: minutes the harness really waits, after the orchestrator has finished, before it sends the change request of `revisit` (0 = at once). */
  revisitDelayMin: number;
}

export const USAGE = `Usage: npm run eval:subagents -- [options]
  --orchestrator haiku,sonnet,opus,fable  orchestrator models (default: haiku); full ids such as claude-haiku-5-5 also work
  --scenarios a,b,...                scenario ids (default: all: ${SCENARIOS.map((s) => s.id).join(', ')})
  --categories requests,approvals    only scenarios that exercise these categories (${CATEGORIES.join(', ')}); finish and app-works match nearly everything
  --runs N                           repetitions per scenario x orchestrator (default 1)
  --variant FILE                     alternative protocol-note wording (CONSOLE_PROTOCOL_VARIANT_FILE for the server)
  --concurrency N                    runs in parallel (default 2); scenarios with different permission modes run one mode after the other
  --timeout-min N                    per-run timeout in minutes (default: the scenario's own, else ${DEFAULT_TIMEOUT_MIN})
  --settle-sec N                     idle time before a run counts as over (default 6)
  --stuck-sec N                      idle-but-unfinished subagents are scored after this long (default 120)
  --max-agents N                     the server's concurrent-agent cap (default 12)
  --orchestrator-effort low|medium|high|xhigh|max|none
                                     orchestrator effort (default medium, so older rounds stay comparable); none sends no effort, so the
                                     server's orchestratorEffort setting applies. --effort is the same flag under its old name
  --effort low|medium|high|xhigh|max orchestrator effort (default medium)
  --plain                            control condition: the same scenarios with a bare claude orchestrator (no console MCP, no protocol note, no chat-question cards);
                                     the simulated user answers questions in chat; scores app-works, finish-soft ("turn ended with the task done"), tokens, time and questions
  --fake                             use the fake CLI: plumbing check only, no live agents, scores are meaningless
  --list                             print the scenarios and exit
  --rescore DIR[,DIR...]             score stored run folders again with the current scoring code (no agents run); writes
                                     results.rescored.json and summary.rescored.md next to the originals
  --tokens DIR[,DIR...]              token accounting of stored run folders (no agents run): per agent and run, by console tool, deliveries,
                                     waste and cache; writes tokens.json and tokens.md in each folder and prints the combined markdown summary
                                     results.rescored.json, summary.rescored.md and, per run, metrics.json next to the originals
  --scoreboard DIR[,DIR...]          write docs/evals/scoreboard.md (or --out FILE) from the tracked metrics of those run folders (groups A-F of
                                     docs/evals/metrics.md); no agents run; group A comes from each folder's tokens.json when present
  --prev DIR[,DIR...]                with --scoreboard: the previous round's run folders, shown in [brackets]
  --worker-model sonnet|haiku        every selected spawn scenario asks for workers of this model (modelRule.all) and its brief gets "Spawn workers with model <m>."
  --settings '<json>' | @file.json   a JSON object PATCHed to /api/settings of the isolated server before the first run (e.g. '{"workerCacheTtl":"5m"}');
                                     stored in results.json under arm.settings; a non-2xx answer stops the round
  --revisit-delay MIN                scenario revisit: wait this many minutes (fractions allowed, default 0 = at once) after the orchestrator finished before the user
                                     revives it and sends the change request; the wait is logged and does not count against the scenario timeout
  --arm LABEL                        a free label for this round's configuration (results.json arm.label, summary.md header, scoreboard)
A round ends with the same token accounting as --tokens (tokens.json, tokens.md in the round folder).
Ports: EVAL_SERVER_PORT (default 4950), EVAL_WEB_PORT (default 4951). Never 4318 / 5173.`;

const EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max'];

function csv(v: string | undefined, fallback: string[]): string[] {
  if (v === undefined) return fallback;
  const parts = v.split(',').map((s) => s.trim()).filter(Boolean);
  return parts.length === 0 ? fallback : parts;
}

function positiveInt(name: string, v: string | undefined, fallback: number, max: number): number {
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`--${name} must be an integer from 1 to ${max} (got "${v}")`);
  return n;
}

export function resolveOrchestrator(name: string): string {
  const id = ORCHESTRATOR_ALIASES[name.toLowerCase()] ?? name;
  if (!MODELS.some((m) => m.id === id)) throw new Error(`unknown orchestrator model "${name}" (use haiku, sonnet, opus, fable or an explicit id)`);
  return id;
}

export function parseWorkerModel(v: string | undefined): SpawnModel | null {
  if (v === undefined) return null;
  const m = v.trim().toLowerCase();
  if (m !== 'sonnet' && m !== 'haiku') throw new Error(`--worker-model must be sonnet or haiku (got "${v}")`);
  return m;
}

/** --settings: the text must be a JSON object. Which keys exist is the server's business, so nothing else is checked here. */
export function parseSettingsJson(v: string | undefined): Record<string, unknown> | null {
  if (v === undefined) return null;
  let parsed: unknown;
  try {
    // `@file.json` reads the JSON from a file (PowerShell 5.1 strips the double quotes of an inline argument).
    parsed = JSON.parse(v.startsWith('@') ? fs.readFileSync(v.slice(1), 'utf8') : v);
  } catch (err) {
    throw new Error(`--settings must be valid JSON (${err instanceof Error ? err.message : String(err)}); in PowerShell pass @file.json instead of inline JSON`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('--settings must be a JSON object such as {"workerCacheTtl":"5m"}');
  return parsed as Record<string, unknown>;
}

/** --revisit-delay: minutes, 0 to MAX_REVISIT_DELAY_MIN (fractions allowed). */
export const MAX_REVISIT_DELAY_MIN = 180;
export function parseRevisitDelay(v: string | undefined): number {
  if (v === undefined) return 0;
  const n = Number(v);
  if (v.trim() === '' || !Number.isFinite(n) || n < 0 || n > MAX_REVISIT_DELAY_MIN) throw new Error(`--revisit-delay must be a number of minutes from 0 to ${MAX_REVISIT_DELAY_MIN} (got "${v}")`);
  return n;
}

/** --orchestrator-effort (alias --effort): a level, or `none` (null: no effort is sent). Default medium. */
export function parseOrchestratorEffort(flag: string | undefined, legacy?: string): EffortLevel | null {
  if (flag !== undefined && legacy !== undefined && flag !== legacy) throw new Error('--orchestrator-effort and --effort are the same flag: give one');
  const v = (flag ?? legacy ?? 'medium').trim().toLowerCase();
  if (v === 'none') return null;
  if (!EFFORTS.includes(v)) throw new Error(`--orchestrator-effort must be one of ${EFFORTS.join(', ')} or none (got "${v}")`);
  return v as EffortLevel;
}

function parseArm(v: string | undefined): string | null {
  if (v === undefined) return null;
  const label = v.trim();
  if (label === '') throw new Error('--arm must not be empty');
  return label;
}

export function parseEvalArgs(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): EvalArgs {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      orchestrator: { type: 'string' },
      scenarios: { type: 'string' },
      categories: { type: 'string' },
      runs: { type: 'string' },
      variant: { type: 'string' },
      concurrency: { type: 'string' },
      'timeout-min': { type: 'string' },
      'settle-sec': { type: 'string' },
      'stuck-sec': { type: 'string' },
      'max-agents': { type: 'string' },
      effort: { type: 'string' },
      'orchestrator-effort': { type: 'string' },
      fake: { type: 'boolean' },
      plain: { type: 'boolean' },
      list: { type: 'boolean' },
      rescore: { type: 'string', multiple: true },
      tokens: { type: 'string', multiple: true },
      scoreboard: { type: 'string', multiple: true },
      prev: { type: 'string', multiple: true },
      out: { type: 'string' },
      'worker-model': { type: 'string' },
      settings: { type: 'string' },
      arm: { type: 'string' },
      'revisit-delay': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
  });
  const known = SCENARIOS.map((s) => s.id);
  let scenarios = csv(values.scenarios, known);
  for (const s of scenarios) if (!scenarioById(s)) throw new Error(`unknown scenario "${s}" (known: ${known.join(', ')})`);
  let categories: Category[] | null = null;
  if (values.categories !== undefined) {
    const wanted = csv(values.categories, []);
    for (const c of wanted) if (!(CATEGORIES as readonly string[]).includes(c)) throw new Error(`unknown category "${c}" (known: ${CATEGORIES.join(', ')})`);
    categories = wanted as Category[];
    const inCategories = new Set(scenariosInCategories(categories).map((s) => s.id));
    scenarios = scenarios.filter((s) => inCategories.has(s));
    if (scenarios.length === 0) throw new Error(`no scenario matches --categories ${categories.join(',')}`);
  }
  if (values.plain === true) {
    const needsConsole = scenarios.filter((id) => {
      const s = scenarioById(id);
      return (s?.peers?.length ?? 0) > 0 || (s?.permissionMode !== undefined && s.permissionMode !== 'bypassPermissions');
    });
    if (needsConsole.length > 0) throw new Error(`--plain cannot run ${needsConsole.join(', ')}: those scenarios need the console (a second agent to message, or permission prompts it answers)`);
  }
  const effort = parseOrchestratorEffort(values['orchestrator-effort'], values.effort);
  return {
    workerModel: parseWorkerModel(values['worker-model']),
    settings: parseSettingsJson(values.settings),
    arm: parseArm(values.arm),
    revisitDelayMin: parseRevisitDelay(values['revisit-delay']),
    orchestrators: [...new Set(csv(values.orchestrator, ['haiku']).map(resolveOrchestrator))],
    scenarios: [...new Set(scenarios)],
    categories,
    runs: positiveInt('runs', values.runs, 1, 50),
    variant: values.variant ?? null,
    concurrency: positiveInt('concurrency', values.concurrency, 2, 8),
    timeoutMin: values['timeout-min'] === undefined ? null : positiveInt('timeout-min', values['timeout-min'], DEFAULT_TIMEOUT_MIN, 120),
    settleSec: positiveInt('settle-sec', values['settle-sec'], 6, 120),
    stuckSec: positiveInt('stuck-sec', values['stuck-sec'], 120, 900),
    maxAgents: positiveInt('max-agents', values['max-agents'], 12, 32),
    effort,
    fake: values.fake === true || env.EVAL_FAKE_CLI === '1',
    plain: values.plain === true,
    list: values.list === true,
    help: values.help === true,
    rescore: (values.rescore ?? []).flatMap((v) => csv(v, [])),
    tokens: (values.tokens ?? []).flatMap((v) => csv(v, [])),
    scoreboard: (values.scoreboard ?? []).flatMap((v) => csv(v, [])),
    prev: (values.prev ?? []).flatMap((v) => csv(v, [])),
    out: values.out ?? null,
    serverPort: positiveInt('EVAL_SERVER_PORT', env.EVAL_SERVER_PORT, 4950, 65535),
    webPort: positiveInt('EVAL_WEB_PORT', env.EVAL_WEB_PORT, 4951, 65535),
  };
}
