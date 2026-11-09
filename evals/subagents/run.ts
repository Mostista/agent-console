/**
 * One run: create the agent(s), set up the work folder, send the scenario prompt, follow it until it is over while the
 * SIMULATED USER answers the inbox and sends its scripted messages, then record and score it.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { AgentSummary, EffortLevel, SpawnModel, TimelineEvent, TranscriptItem } from '@console/shared';
import { BrowserHost, checkApp } from './app-check.js';
import { DEFAULT_TIMEOUT_MIN } from './args.js';
import type { ConsoleClient } from './client.js';
import { ensureRunPackageJson, readWorkFiles, seedWork, writeSetup } from './files.js';
import { FIXTURES_DIR } from './fixtures-dir.js';
import { PhaseTimer, combinePhase, isBusy, runPhase } from './follow.js';
import { computeRunMetrics } from './metrics.js';
import { shortModel } from './report.js';
import type { Scenario } from './scenarios.js';
import { scoreSoloRun } from './controls.js';
import { MAX_CHAT_ANSWERS, chatItem, nextChatQuestion, plainScript, scorePlainRun } from './plain.js';
import { checkAnswer, finalText, scoreRun } from './score.js';
import { readAgentLogs } from './tokens-folder.js';
import { slimCliLog } from './tokens.js';
import type { OutcomeCheck, RunData, RunResult } from './types.js';
import { REVISIT_MESSAGE, readyToRevisit, revisitWaitLeftMs } from './revisit.js';
import { SimulatedUser, type RunEvents, type UserScript } from './user.js';

export interface EvalContext {
  client: ConsoleClient;
  browser: BrowserHost;
  /** evals/.runs/<timestamp> */
  runRoot: string;
  /** --timeout-min; null: the scenario's own, else DEFAULT_TIMEOUT_MIN. */
  timeoutOverrideMs: number | null;
  /** The run is over when the orchestrator is idle and every subagent ended, for this long. */
  settleMs: number;
  /** ... or when the orchestrator is idle and some subagent is neither finished nor working, for this long. */
  stuckMs: number;
  /** null (`--orchestrator-effort none`): no effort is sent for the orchestrator. */
  effort: EffortLevel | null;
  /** --plain: the server runs bare `claude` agents (CONSOLE_PLAIN_AGENTS); the user answers their questions in chat and the run is scored on app-works, finish-soft, tokens, time and questions. */
  plain?: boolean;
  /** The round's settings make the orchestrator a solo one (no spawn and team tools): scored with the spawn criteria n/a. */
  solo?: boolean;
  /** --minimal: runs go through runMinimalOne (minimal-run.ts), not runOne. */
  minimal?: boolean;
  /** --revisit-delay: minutes the user stays away after the orchestrator finished, before the change request of `revisit` (default 0). */
  revisitDelayMin?: number;
  log: (message: string) => void;
}

export interface Job {
  scenario: Scenario;
  /** Explicit model id. */
  orchestrator: string;
  /** 1-based. */
  run: number;
  /** Set when --worker-model changed the scenario (modelRule and brief): stored in run.json so a rescore applies the same rule. */
  workerModel?: SpawnModel;
}

const POLL_MS = 500;
const REFRESH_EVERY = 4; // polls
const PEER_READY_MS = 120_000;

/** What the simulated user does when a scenario gives no script: answer everything the obvious way, say nothing. */
const SILENT_USER: UserScript = { delaySec: 4, rules: [], messages: [] };

export const timeoutMsFor = (ctx: Pick<EvalContext, 'timeoutOverrideMs'>, scenario: Pick<Scenario, 'timeoutMin'>): number =>
  ctx.timeoutOverrideMs ?? (scenario.timeoutMin ?? DEFAULT_TIMEOUT_MIN) * 60_000;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const writeJson = (file: string, data: unknown): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
};
const safeName = (s: string): string => s.replace(/[^a-z0-9._-]+/gi, '_');
/** The batch's server.log so far (the stability metrics look for error lines in it). */
const readServerLog = (runRoot: string): string => {
  try {
    return fs.readFileSync(path.join(runRoot, 'server.log'), 'utf8');
  } catch {
    return '';
  }
};

/** True when the work folder holds something the scenario's setup did not put there. */
function hasNewFile(work: string, setupNames: readonly string[]): boolean {
  try {
    return fs.readdirSync(work).some((n) => !setupNames.includes(n) && !n.startsWith('.'));
  } catch {
    return false;
  }
}

/**
 * The outcome check (g) of a finished run: the scenario's workCheck, the answer match, or the browser check of the app; retried once on a
 * fresh browser when the check itself crashes. Writes outcome.json. Shared by the console run and the --minimal run.
 */
export async function checkOutcome(
  ctx: Pick<EvalContext, 'browser' | 'log'>,
  scenario: Scenario,
  at: { work: string; seedDir: string | null; dir: string; finalAnswer: string; label: string },
): Promise<OutcomeCheck> {
  const { work, seedDir, dir, finalAnswer, label } = at;
  let outcome: OutcomeCheck;
  const runCheck = (): Promise<OutcomeCheck> => {
    if (scenario.workCheck) return Promise.resolve(scenario.workCheck(work, seedDir));
    if (scenario.kind === 'answer') return Promise.resolve(checkAnswer(finalAnswer, scenario.answer as RegExp));
    if (scenario.kind === 'files') return Promise.resolve({ ok: true, detail: 'no outcome check for this scenario', steps: [], consoleErrors: [] });
    return checkApp(ctx.browser, work, scenario.interact as NonNullable<Scenario['interact']>, path.join(dir, 'app.png'), { minWords: scenario.minWords });
  };
  try {
    outcome = await runCheck();
  } catch (first) {
    // A crashed check says nothing about the app: retry once on a fresh browser before recording a harness error.
    ctx.log(`${label}: outcome check crashed (${first instanceof Error ? first.message : String(first)}); retrying once with a fresh browser`);
    await ctx.browser.restart().catch(() => undefined);
    try {
      outcome = await runCheck();
    } catch (err) {
      outcome = { ok: false, detail: `outcome check crashed: ${err instanceof Error ? err.message : String(err)}`, steps: [], consoleErrors: [], crashed: true };
    }
  }
  writeJson(path.join(dir, 'outcome.json'), outcome);
  return outcome;
}

export async function runOne(ctx: EvalContext, job: Job): Promise<RunResult> {
  const label = `${job.scenario.id}/${shortModel(job.orchestrator)}-${job.run}`;
  const dirRel = path.join(job.scenario.id, `${shortModel(job.orchestrator)}-${job.run}`);
  const dir = path.join(ctx.runRoot, dirRel);
  const work = path.join(dir, 'work');
  fs.mkdirSync(work, { recursive: true });
  ensureRunPackageJson(dir); // stops Node's package.json lookup before the repo's "type":"module"
  const startedAt = new Date().toISOString();
  const plain = ctx.plain === true;
  const base = { scenario: job.scenario.id, group: job.scenario.group ?? 'core', orchestrator: job.orchestrator, ...(plain ? { plain: true } : {}), ...(ctx.solo ? { solo: true } : {}), ...(job.workerModel ? { workerModel: job.workerModel } : {}), run: job.run, dir: dirRel, startedAt } as const;
  const { client } = ctx;
  const { scenario } = job;
  const runName = `${scenario.id}-${shortModel(job.orchestrator)}-${job.run}`;
  let orchId: string | null = null;
  const peerIds: string[] = [];

  try {
    // The seed (a fixture app / library) goes in first, then the scenario's own files; both before any agent exists.
    const seedDir = scenario.seed ? path.join(FIXTURES_DIR, scenario.seed) : null;
    if (seedDir) seedWork(work, seedDir);
    writeSetup(work, scenario.setup?.files);
    const created = await client.createAgent({ name: runName, role: 'orchestrator', model: job.orchestrator, ...(ctx.effort ? { effort: ctx.effort } : {}), mode: 'lean' });
    orchId = created.config.id;
    client.agents.set(orchId, created);
    const withCwd = await client.setCwd(orchId, work);
    if (path.resolve(withCwd.agent.config.cwd ?? '') !== path.resolve(work)) throw new Error(`the agent's folder is ${withCwd.agent.config.cwd}, not ${work}`);

    // ---- peers (messaging): started first and idle before the primary prompt goes out ----
    let peerName = '';
    for (const [i, peer] of (scenario.peers ?? []).entries()) {
      const name = `${runName}-peer${i + 1}`;
      peerName = peerName || name;
      const peerModel = peer.model === 'sonnet' ? 'claude-sonnet-5-5' : 'claude-haiku-5-5';
      const p = await client.createAgent({ name, role: 'worker', model: peerModel, effort: 'low', mode: 'lean' });
      peerIds.push(p.config.id);
      client.agents.set(p.config.id, p);
      const peerWork = path.join(dir, 'peer-work');
      fs.mkdirSync(peerWork, { recursive: true });
      await client.setCwd(p.config.id, peerWork);
      await client.send(p.config.id, peer.prompt);
      const t = Date.now();
      for (;;) {
        await client.refresh().catch(() => undefined);
        const now = client.agents.get(p.config.id);
        if (now && !isBusy(now) && now.status.tokensUsedTotal > 0) break;
        if (Date.now() - t > PEER_READY_MS) throw new Error(`${name} did not become idle within ${PEER_READY_MS / 1000}s`);
        await sleep(POLL_MS);
      }
    }

    // ---- the simulated user ----
    const scopeIds = (): Set<string> => new Set([orchId as string, ...peerIds, ...client.subagentsOf(orchId as string).map((s) => s.config.id)]);
    const user = new SimulatedUser(
      plain ? plainScript(scenario.user ?? SILENT_USER) : (scenario.user ?? SILENT_USER),
      { resolve: (id, body) => client.resolveInbox(id, body), send: (id, text) => client.send(id, text) },
      { primaryId: orchId, inScope: (id) => scopeIds().has(id) },
    );
    const setupNames = [...(seedDir ? fs.readdirSync(seedDir) : []), ...Object.keys(scenario.setup?.files ?? {}).map((n) => n.split('/')[0] as string)];

    ctx.log(`${label}: started`);
    const t0 = Date.now();
    const timeoutMs = timeoutMsFor(ctx, scenario);
    await client.send(orchId, scenario.prompt.replace(/\{peer\}/g, peerName));

    // ---- follow until idle with no subagents running and nothing left for the user to do ----
    let timer = new PhaseTimer(ctx.settleMs, ctx.stuckMs);
    let timedOut = false;
    // revisit: once the orchestrator has finished, the user revives it and sends the change request; the second phase has a clock of its own
    const revisit = scenario.expect?.revisit === true && !plain;
    let revisitSent = false;
    let revisitInfo: { atSec: number; error?: string; delayMin?: number } | null = null;
    let revisitReadySince: number | null = null;
    let deadline = t0 + timeoutMs;
    let polls = 0;
    let lastNote = '';
    // plain: the turn ends already looked at for a question, the token count at the last look, the chat questions answered
    let chatSeen = 0;
    let chatTokens = -1;
    let chatAsked = 0;
    for (;;) {
      if (polls++ % REFRESH_EVERY === 0) {
        await client.refresh().catch(() => undefined);
        await client.refreshInbox().catch(() => undefined);
      }
      const orch = client.agents.get(orchId);
      if (!orch) throw new Error('the orchestrator disappeared from the server');
      const subs = client.subagentsOf(orchId);
      const inboxNow = client.inboxOf(scopeIds());
      for (const item of inboxNow) user.observe(item);
      if (plain && !isBusy(orch) && orch.status.tokensUsedTotal > 0 && orch.status.tokensUsedTotal !== chatTokens) {
        // The agent is idle after a turn: if it ended by asking the user something, the user answers in chat (no card exists).
        const next = nextChatQuestion(await client.transcript(orchId), chatSeen);
        if (next.turnEnds > chatSeen) {
          // (The tokens can move a moment before the turn's end is stored: until a new turn end shows, look again on the next poll.)
          chatSeen = next.turnEnds;
          chatTokens = orch.status.tokensUsedTotal;
          if (next.ask && chatAsked < MAX_CHAT_ANSWERS) user.observeChat(chatItem(orchId, next.ask, ++chatAsked));
        }
      }
      // --revisit-delay: the user stays away for a real wait first (the prompt cache expires meanwhile); the wait does not use up the scenario's timeout
      let revisitWaiting = false;
      if (revisit && !revisitSent && readyToRevisit(orch)) {
        const delayMin = ctx.revisitDelayMin ?? 0;
        if (revisitReadySince === null) {
          revisitReadySince = Date.now();
          if (delayMin > 0) ctx.log(`${label}: the orchestrator finished; the user is away for ${delayMin} min before the change request`);
        }
        revisitWaiting = revisitWaitLeftMs(revisitReadySince, Date.now(), delayMin) > 0;
      } else if (revisitReadySince !== null && !revisitSent) {
        revisitReadySince = null; // it started working again by itself: the wait starts over at its next finish
      }
      if (revisit && !revisitSent && revisitReadySince !== null && !revisitWaiting) {
        revisitSent = true;
        const atSec = Math.round((Date.now() - t0) / 100) / 10;
        const delayMin = ctx.revisitDelayMin ?? 0;
        try {
          await client.revive(orchId);
          await client.send(orchId, REVISIT_MESSAGE);
          ctx.log(`${label}: the orchestrator finished; the user ${delayMin > 0 ? `waited ${delayMin} min, then ` : ''}revived it and sent the change request`);
          revisitInfo = { atSec, ...(delayMin > 0 ? { delayMin } : {}) };
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          ctx.log(`${label}: REVISIT FAILED ${error}`);
          revisitInfo = { atSec, error };
        }
        timer = new PhaseTimer(ctx.settleMs, ctx.stuckMs);
        deadline = Date.now() + timeoutMs;
        await sleep(POLL_MS);
        continue;
      }
      const events: RunEvents = { spawn: subs.length > 0, milestones: orch.status.board != null, files: hasNewFile(work, setupNames) };
      await user.tick(events);
      const peersBusy = peerIds.some((id) => {
        const a = client.agents.get(id);
        return a ? isBusy(a) : false;
      });
      // An away user (`awayMin`) leaves a request unanswered but keeps the run alive while the card is young: a parked orchestrator gets its chance to move on by itself.
      const away = user.away(inboxNow);
      // The revisit wait keeps the run alive and off the clock: the first phase's deadline is pushed along while the user is away.
      if (revisitWaiting) deadline = Math.max(deadline, Date.now() + 2 * POLL_MS);
      const phase = combinePhase(runPhase(orch, subs), { userBusy: user.busy || away || revisitWaiting, peersBusy });
      const verdict = timer.update(phase, Date.now());
      const note = `${orch.status.state}, ${subs.filter((s) => s.finished != null).length}/${subs.length} subagents done, ${user.log.length} user action(s)${user.busy ? ', user still to act' : ''}${away ? ', user away with a request open' : ''}${revisitWaiting ? ', user away before the change request' : ''}`;
      if (note !== lastNote) {
        ctx.log(`${label}: ${note}`);
        lastNote = note;
      }
      if (verdict !== 'busy') {
        if (verdict === 'stuck') ctx.log(`${label}: subagents neither finished nor working for ${ctx.stuckMs / 1000}s, scoring as is`);
        break;
      }
      if (Date.now() > deadline) {
        timedOut = true;
        ctx.log(`${label}: TIMED OUT after ${timeoutMs / 1000}s`);
        break;
      }
      await sleep(POLL_MS);
    }
    const wallMs = Math.max(0, Date.now() - t0 - (timedOut ? 0 : ctx.settleMs));

    // ---- record: final state, every transcript, the inbox and the work folder, before anything is stopped ----
    await client.refresh().catch(() => undefined);
    await client.refreshInbox().catch(() => undefined);
    const orchestrator = client.agents.get(orchId) as AgentSummary;
    const subagents = client.subagentsOf(orchId);
    const peers = peerIds.map((id) => client.agents.get(id)).filter((a): a is AgentSummary => a !== undefined);
    const transcripts: Record<string, TranscriptItem[]> = {};
    for (const a of [orchestrator, ...subagents, ...peers]) {
      const items = await client.transcript(a.config.id);
      transcripts[a.config.id] = items;
      writeJson(path.join(dir, 'transcripts', `${safeName(a.config.name)}.json`), { agent: a, items });
      // Per-API-call usage lives only in the CLI's own log (the transcript has it per result): keep a slim copy with the run.
      const cli = slimCliLog(readAgentLogs(ctx.runRoot, a.config.id));
      if (cli !== '') fs.writeFileSync(path.join(dir, 'transcripts', `${safeName(a.config.name)}.cli.jsonl`), cli);
    }
    const inbox = client.inboxOf(scopeIds());
    const files = readWorkFiles(work);
    writeJson(path.join(dir, 'inbox.json'), inbox);
    writeJson(path.join(dir, 'user-log.json'), user.log);
    // The milestone state as the server showed it over time: what the milestone criteria read (not the agent's tool calls).
    const milestoneHistory = client.milestoneLog.get(orchId) ?? [];
    writeJson(path.join(dir, 'milestones.json'), milestoneHistory);
    // The workers' journals (`revived`, `finished` / "Retired by"): evidence for the revisit criteria.
    const timelines: Record<string, TimelineEvent[]> = {};
    if (revisit) {
      for (const a of subagents) timelines[a.config.id] = await client.timeline(a.config.id).catch(() => []);
      writeJson(path.join(dir, 'timelines.json'), timelines);
      if (revisitInfo) writeJson(path.join(dir, 'revisit.json'), revisitInfo);
    }
    for (const a of [orchestrator, ...subagents, ...peers]) {
      if (['starting', 'working', 'waiting'].includes(a.status.state)) await client.stop(a.config.id).catch(() => undefined);
    }

    // ---- the outcome check (g) ----
    const finalAnswer = finalText(transcripts[orchId] ?? []);
    const outcome = await checkOutcome(ctx, scenario, { work, seedDir, dir, finalAnswer, label });

    const data: RunData = { scenario, orchestrator, subagents, transcripts, outcome, wallMs, timedOut, inbox, userLog: user.log, files, peers, milestoneHistory, ...(revisit ? { timelines } : {}) };
    const score = plain ? scorePlainRun(data) : ctx.solo ? scoreSoloRun(data) : scoreRun(data);
    const runMetrics = computeRunMetrics(data, { serverLog: readServerLog(ctx.runRoot), plain });
    writeJson(path.join(dir, 'metrics.json'), runMetrics);
    const result: RunResult = {
      ...base,
      timedOut,
      score,
      runMetrics,
      outcome,
      finalAnswer,
      workers: subagents.map((s) => ({ name: s.config.name, model: s.config.model, state: s.status.state, finished: s.finished != null })),
      userLog: user.log,
      ...(revisitInfo ? { revisit: revisitInfo } : {}),
    };
    writeJson(path.join(dir, 'run.json'), result);
    ctx.log(`${label}${plain ? ' (plain)' : ''}: ${score.pass ? 'PASS' : outcome.crashed ? 'FAIL (harness)' : 'FAIL'} (${score.criteria.filter((c) => !c.ok).map((c) => c.id).join(', ') || 'all criteria'})`);
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.log(`${label}: ERROR ${message}`);
    if (orchId) {
      for (const a of [client.agents.get(orchId), ...client.subagentsOf(orchId), ...peerIds.map((id) => client.agents.get(id))]) if (a) await client.stop(a.config.id).catch(() => undefined);
    }
    const result: RunResult = { ...base, timedOut: false, error: message, score: null, outcome: null, finalAnswer: '', workers: [] };
    writeJson(path.join(dir, 'run.json'), result);
    return result;
  }
}
