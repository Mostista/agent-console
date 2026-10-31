/** One run: create the orchestrator, send the scenario prompt, follow it until it is over, then record and score it. */
import fs from 'node:fs';
import path from 'node:path';
import type { AgentSummary, EffortLevel, TranscriptItem } from '@console/shared';
import { BrowserHost, checkApp } from './app-check.js';
import type { ConsoleClient } from './client.js';
import { PhaseTimer, runPhase } from './follow.js';
import { shortModel } from './report.js';
import type { Scenario } from './scenarios.js';
import { checkAnswer, finalText, scoreRun } from './score.js';
import type { OutcomeCheck, RunData, RunResult } from './types.js';

export interface EvalContext {
  client: ConsoleClient;
  browser: BrowserHost;
  /** evals/.runs/<timestamp> */
  runRoot: string;
  timeoutMs: number;
  /** The run is over when the orchestrator is idle and every subagent ended, for this long. */
  settleMs: number;
  /** ... or when the orchestrator is idle and some subagent is neither finished nor working, for this long. */
  stuckMs: number;
  effort: EffortLevel;
  log: (message: string) => void;
}

export interface Job {
  scenario: Scenario;
  /** Explicit model id. */
  orchestrator: string;
  /** 1-based. */
  run: number;
}

const POLL_MS = 500;
const REFRESH_EVERY = 4; // polls

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const writeJson = (file: string, data: unknown): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
};
const safeName = (s: string): string => s.replace(/[^a-z0-9._-]+/gi, '_');

export async function runOne(ctx: EvalContext, job: Job): Promise<RunResult> {
  const label = `${job.scenario.id}/${shortModel(job.orchestrator)}-${job.run}`;
  const dirRel = path.join(job.scenario.id, `${shortModel(job.orchestrator)}-${job.run}`);
  const dir = path.join(ctx.runRoot, dirRel);
  const work = path.join(dir, 'work');
  fs.mkdirSync(work, { recursive: true });
  const startedAt = new Date().toISOString();
  const base = { scenario: job.scenario.id, orchestrator: job.orchestrator, run: job.run, dir: dirRel, startedAt };
  const { client } = ctx;
  let orchId: string | null = null;

  try {
    const created = await client.createAgent({
      name: `${job.scenario.id}-${shortModel(job.orchestrator)}-${job.run}`,
      role: 'orchestrator',
      model: job.orchestrator,
      effort: ctx.effort,
      mode: 'lean',
    });
    orchId = created.config.id;
    client.agents.set(orchId, created);
    const withCwd = await client.setCwd(orchId, work);
    if (path.resolve(withCwd.agent.config.cwd ?? '') !== path.resolve(work)) throw new Error(`the agent's folder is ${withCwd.agent.config.cwd}, not ${work}`);

    ctx.log(`${label}: started`);
    const t0 = Date.now();
    await client.send(orchId, job.scenario.prompt);

    // ---- follow until idle with no subagents running ----
    const timer = new PhaseTimer(ctx.settleMs, ctx.stuckMs);
    let timedOut = false;
    let polls = 0;
    let lastNote = '';
    for (;;) {
      if (polls++ % REFRESH_EVERY === 0) await client.refresh().catch(() => undefined);
      const orch = client.agents.get(orchId);
      if (!orch) throw new Error('the orchestrator disappeared from the server');
      const subs = client.subagentsOf(orchId);
      const verdict = timer.update(runPhase(orch, subs), Date.now());
      const note = `${orch.status.state}, ${subs.filter((s) => s.finished != null).length}/${subs.length} subagents done`;
      if (note !== lastNote) {
        ctx.log(`${label}: ${note}`);
        lastNote = note;
      }
      if (verdict !== 'busy') {
        if (verdict === 'stuck') ctx.log(`${label}: subagents neither finished nor working for ${ctx.stuckMs / 1000}s, scoring as is`);
        break;
      }
      if (Date.now() - t0 > ctx.timeoutMs) {
        timedOut = true;
        ctx.log(`${label}: TIMED OUT after ${ctx.timeoutMs / 1000}s`);
        break;
      }
      await sleep(POLL_MS);
    }
    const wallMs = Math.max(0, Date.now() - t0 - (timedOut ? 0 : ctx.settleMs));

    // ---- record: final state and every transcript, before anything is stopped ----
    await client.refresh().catch(() => undefined);
    const orchestrator = client.agents.get(orchId) as AgentSummary;
    const subagents = client.subagentsOf(orchId);
    const transcripts: Record<string, TranscriptItem[]> = {};
    for (const a of [orchestrator, ...subagents]) {
      const items = await client.transcript(a.config.id);
      transcripts[a.config.id] = items;
      writeJson(path.join(dir, 'transcripts', `${safeName(a.config.name)}.json`), { agent: a, items });
    }
    for (const a of [orchestrator, ...subagents]) {
      if (['starting', 'working', 'waiting'].includes(a.status.state)) await client.stop(a.config.id).catch(() => undefined);
    }

    // ---- the outcome check (g) ----
    const finalAnswer = finalText(transcripts[orchId] ?? []);
    let outcome: OutcomeCheck;
    try {
      outcome =
        job.scenario.kind === 'answer'
          ? checkAnswer(finalAnswer, job.scenario.answer as RegExp)
          : await checkApp(ctx.browser, work, job.scenario.interact as NonNullable<Scenario['interact']>, path.join(dir, 'app.png'));
    } catch (err) {
      outcome = { ok: false, detail: `outcome check crashed: ${err instanceof Error ? err.message : String(err)}`, steps: [], consoleErrors: [] };
    }
    writeJson(path.join(dir, 'outcome.json'), outcome);

    const data: RunData = { scenario: job.scenario, orchestrator, subagents, transcripts, outcome, wallMs, timedOut };
    const score = scoreRun(data);
    const result: RunResult = {
      ...base,
      timedOut,
      score,
      outcome,
      finalAnswer,
      workers: subagents.map((s) => ({ name: s.config.name, model: s.config.model, state: s.status.state, finished: s.finished != null })),
    };
    writeJson(path.join(dir, 'run.json'), result);
    ctx.log(`${label}: ${score.pass ? 'PASS' : 'FAIL'} (${score.criteria.filter((c) => !c.ok).map((c) => c.id).join(', ') || 'all criteria'})`);
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.log(`${label}: ERROR ${message}`);
    if (orchId) {
      for (const a of [client.agents.get(orchId), ...client.subagentsOf(orchId)]) if (a) await client.stop(a.config.id).catch(() => undefined);
    }
    const result: RunResult = { ...base, timedOut: false, error: message, score: null, outcome: null, finalAnswer: '', workers: [] };
    writeJson(path.join(dir, 'run.json'), result);
    return result;
  }
}
