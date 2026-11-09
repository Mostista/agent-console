/**
 * The cycle-4 control arms (docs/cycle4-plan.md, C1). Everything here is pure, so it is tested without a CLI:
 *
 *  - solo (`--orchestrator-tools solo`): the orchestrator has no spawn and team tools. It is scored like any console run, with the spawn
 *    criteria not applicable (the arm cannot spawn, so they judge nothing).
 *  - minimal (`--minimal`): ONE `claude -p` process with the scenario prompt and no console at all. Scored on the outcome check alone;
 *    spawn, finish and every other console criterion are not applicable. Tokens, USD and wall time still come from the CLI's own log.
 */
import type { AgentSummary, TranscriptItem } from '@console/shared';
import { cleanEnv, LEAN_ENV, LEAN_TOOLS } from '../../server/src/agent/launch.js';
import { appCriterion, computeMetrics, scoreRun } from './score.js';
import { CRITERIA, type CriterionId, type RunData, type RunScore } from './types.js';

/** The criteria that judge spawning (and the follow-ups to workers): not applicable to a run that cannot spawn. */
export const SPAWN_CRITERIA: readonly CriterionId[] = ['spawned', 'results', 'waited', 'behaved', 'models', 'followup-sent', 'followup-reported'];

/** `--max-turns` of a minimal run. */
export const MINIMAL_MAX_TURNS = 200;

/** A solo run: scored like a console run, but the spawn criteria are dropped (the arm has no way to spawn). */
export function scoreSoloRun(run: RunData): RunScore {
  const spawnFree: RunData = { ...run, scenario: { ...run.scenario, spawnChecks: 'ifUsed', expect: run.scenario.expect ? { ...run.scenario.expect, followUps: undefined } : run.scenario.expect } };
  const score = scoreRun(spawnFree);
  return { ...score, notApplicable: SPAWN_CRITERIA.filter((id) => !score.criteria.some((c) => c.id === id)) };
}

/** A minimal run: only the outcome check counts; every console criterion is not applicable. */
export function scoreMinimalRun(run: RunData): RunScore {
  const criteria = run.scenario.outcomeCheck === false ? [] : [appCriterion(run.outcome)];
  const metrics = computeMetrics(run, 0, 0, 0, 0);
  const { questionsViaRequest: _r, questionsAuto: _a, ...rest } = metrics;
  return {
    criteria,
    pass: criteria.every((c) => c.ok) && !run.timedOut,
    metrics: { ...rest, questions: 0, prompts: 0 },
    notApplicable: CRITERIA.filter((id) => !criteria.some((c) => c.id === id)),
  };
}

/** Which arm a stored or running run belongs to, for scoring. */
export type ControlKind = 'solo' | 'minimal' | null;
export function scoreForControl(kind: ControlKind, run: RunData): RunScore | null {
  if (kind === 'solo') return scoreSoloRun(run);
  if (kind === 'minimal') return scoreMinimalRun(run);
  return null;
}

// ---------------------------------------------------------------------------------------------------------------- the minimal process

export interface MinimalLaunchInput {
  /** Explicit model id. */
  model: string;
  /** null: `--effort low`, the console's orchestrator default. */
  effort: string | null;
}

/** The argv of the one process: stream-json out, the prompt on stdin, no MCP server, bypass permissions. Never `--bare`, never an API key. */
export function minimalArgs(input: MinimalLaunchInput): string[] {
  return [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    // as the console passes it: the CLI log then carries each call's output tokens, which the token accounting reads
    '--include-partial-messages',
    '--strict-mcp-config',
    '--model', input.model,
    '--effort', input.effort ?? 'low',
    '--permission-mode', 'bypassPermissions',
    '--max-turns', String(MINIMAL_MAX_TURNS),
    // the minimal control arm gets the same lean prefix as a console agent (its first call carried about 52k tokens of default tools and skills otherwise)
    '--tools', LEAN_TOOLS, '--exclude-dynamic-system-prompt-sections',
  ];
}

/** The lean environment of the console (every CLAUDE* and ANTHROPIC* variable stripped, then the lean-mode vars), plus the round's scratch dir. */
export function minimalEnv(base: NodeJS.ProcessEnv = process.env, scratchDir?: string): Record<string, string> {
  const env = { ...cleanEnv(base), ...LEAN_ENV };
  if (scratchDir) Object.assign(env, { TMP: scratchDir, TEMP: scratchDir, TMPDIR: scratchDir });
  return env;
}

export interface MinimalResult {
  isError: boolean;
  subtype: string;
  text: string;
  turns: number;
  costUsd: number;
  durationMs: number | null;
  /** All four token kinds over every model (the console's own tokensUsedTotal definition). */
  tokens: number;
  usage: { input: number; cacheCreation: number; cacheRead: number; output: number };
  sessionId: string | null;
  /** False when the log has no result line (the process died or was killed). */
  seen: boolean;
}

const asNum = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseJsonLines(text: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!s.startsWith('{')) continue;
    try {
      const v: unknown = JSON.parse(s);
      if (isObj(v)) out.push(v);
    } catch {
      /* a partial last line */
    }
  }
  return out;
}

/** The last `result` event of a stream-json log (the figures are cumulative for the process). */
export function parseMinimalResult(text: string): MinimalResult {
  const none: MinimalResult = { isError: true, subtype: 'no_result', text: '', turns: 0, costUsd: 0, durationMs: null, tokens: 0, usage: { input: 0, cacheCreation: 0, cacheRead: 0, output: 0 }, sessionId: null, seen: false };
  const results = parseJsonLines(text).filter((e) => e.type === 'result');
  const r = results[results.length - 1];
  if (!r) return none;
  const u = isObj(r.usage) ? r.usage : {};
  const usage = { input: asNum(u.input_tokens), cacheCreation: asNum(u.cache_creation_input_tokens), cacheRead: asNum(u.cache_read_input_tokens), output: asNum(u.output_tokens) };
  let tokens = 0;
  if (isObj(r.modelUsage)) {
    for (const m of Object.values(r.modelUsage)) if (isObj(m)) tokens += asNum(m.inputTokens) + asNum(m.outputTokens) + asNum(m.cacheReadInputTokens) + asNum(m.cacheCreationInputTokens);
  }
  if (tokens === 0) tokens = usage.input + usage.cacheCreation + usage.cacheRead + usage.output;
  return {
    isError: r.is_error === true,
    subtype: typeof r.subtype === 'string' ? r.subtype : 'success',
    text: typeof r.result === 'string' ? r.result : '',
    turns: asNum(r.num_turns),
    costUsd: asNum(r.total_cost_usd),
    durationMs: typeof r.duration_ms === 'number' ? r.duration_ms : null,
    tokens,
    usage,
    sessionId: typeof r.session_id === 'string' ? r.session_id : null,
    seen: true,
  };
}

export interface StampedLine {
  /** ISO time the line arrived. */
  ts: string;
  text: string;
}

/**
 * A console-style transcript of the one process, so the shared scoring and metrics code reads it like any run: the prompt, the
 * assistant's text and tool calls and results, and one turn end with the process' usage.
 */
export function minimalTranscript(prompt: string, lines: readonly StampedLine[], result: MinimalResult, endTs: string): TranscriptItem[] {
  const items: TranscriptItem[] = [];
  let seq = 0;
  const first = lines[0]?.ts ?? endTs;
  items.push({ kind: 'user_message', seq: ++seq, ts: first, text: prompt });
  const calls = new Map<string, number>();
  for (const l of lines) {
    const ev = parseJsonLines(l.text)[0];
    if (!ev || !isObj(ev.message)) continue;
    const content = ev.message.content;
    if (!Array.isArray(content)) continue;
    if (ev.type === 'assistant') {
      const messageId = typeof ev.message.id === 'string' ? ev.message.id : `m${seq}`;
      content.forEach((b: unknown, blockIndex: number) => {
        if (!isObj(b)) return;
        if (b.type === 'text' && typeof b.text === 'string') items.push({ kind: 'assistant_text', seq: ++seq, ts: l.ts, messageId, blockIndex, text: b.text });
        else if (b.type === 'tool_use' && typeof b.id === 'string') {
          calls.set(b.id, Date.parse(l.ts));
          items.push({ kind: 'tool_call', seq: ++seq, ts: l.ts, toolUseId: b.id, name: String(b.name ?? ''), input: isObj(b.input) ? b.input : {}, startedAt: l.ts });
        }
      });
    } else if (ev.type === 'user') {
      for (const b of content) {
        if (!isObj(b) || b.type !== 'tool_result' || typeof b.tool_use_id !== 'string') continue;
        const body = typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '');
        const started = calls.get(b.tool_use_id);
        items.push({ kind: 'tool_result', seq: ++seq, ts: l.ts, toolUseId: b.tool_use_id, ok: b.is_error !== true, preview: body.slice(0, 500), fullLength: body.length, durationMs: started === undefined ? 0 : Math.max(0, Date.parse(l.ts) - started) });
      }
    }
  }
  items.push({ kind: 'turn_end', seq: ++seq, ts: endTs, usage: result.usage, durationMs: result.durationMs, isError: result.isError, subtype: result.subtype, resultText: result.text, costUsd: result.costUsd });
  return items;
}

/** The orchestrator record of a minimal run: what the console would have reported for the one agent. */
export function minimalAgent(id: string, name: string, model: string, result: MinimalResult, endedAt: string): AgentSummary {
  return {
    config: { id, name, role: 'orchestrator', customRole: null, model, effort: 'medium', fallbackModel: null, fastMode: false, mode: 'lean', handoffThreshold: 100_000, reportsTo: null, sprite: 'wizard', cwd: null, systemPrompt: '', spawnedBy: null },
    status: {
      agentId: id,
      state: result.isError ? 'error' : 'waiting',
      generation: 1,
      sessionId: result.sessionId,
      contextTokens: 0,
      contextWindow: null,
      handoffThreshold: 100_000,
      tokensUsedTotal: result.tokens,
      tokensThisGen: result.tokens,
      costUsd: result.costUsd,
      fastMode: null,
      queued: 0,
      paused: false,
      board: null,
      error: null,
      updatedAt: endedAt,
    },
    finished: null,
  };
}
