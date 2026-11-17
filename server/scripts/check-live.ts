/**
 * Live check of what the console guarantees (npm run check:live): starts the server in-process on a free loopback port with a
 * throwaway data folder and drives REAL agents through the HTTP API, the way the web app does. It uses the Max plan.
 *
 *   npm run check:live                         the team, pause and member scenarios
 *   npm run check:live -- --only team          one scenario (team | pause | member | restart)
 *   npm run check:live -- --all                also the restart scenario
 *   npm run check:live -- --orchestrator claude-opus-5-5 --keep
 *
 * Every line is one clause of docs/ARCHITECTURE.md checked on a real run. Exits non-zero when a check fails. `--keep` leaves the
 * data folder (its path is printed) so a failed run can be read afterwards.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import type { AgentSummary, SendMessageResponse, TranscriptItem, WorkState } from '@console/shared';
import { buildApp } from '../src/app.js';
import { config } from '../src/config.js';
import { createRuntime, type Runtime } from '../src/runtime.js';

const args = process.argv.slice(2);
const flag = (name: string): boolean => args.includes(`--${name}`);
const option = (name: string, fallback: string): string => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};

const ORCHESTRATOR_MODEL = option('orchestrator', 'claude-sonnet-5-5');
const ONLY = option('only', '');
const SCENARIO_TIMEOUT_MS = 12 * 60_000;
const SECRET = 'check-live';

const { findWrite } = (await import(pathToFileURL(config.writeGuardHook).href)) as { findWrite(command: string): unknown };

const results: Array<{ scenario: string; name: string; ok: boolean; detail: string }> = [];
let scenario = '';
function check(name: string, ok: boolean, detail = ''): void {
  results.push({ scenario, name, ok, detail });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-check-'));
const port = 4700 + Math.floor(Math.random() * 200);
process.env.LOG_LEVEL = 'silent';

interface Live {
  runtime: Runtime;
  app: FastifyInstance;
}

async function start(): Promise<Live> {
  const runtime = createRuntime({ dataDir, consoleUrl: `http://127.0.0.1:${port}` });
  runtime.console.startTicking();
  const app = await buildApp({ manager: runtime.manager, console: runtime.console, hub: runtime.hub, sprites: runtime.sprites, auth: { secret: SECRET, apiPort: port, webPort: port } });
  await app.listen({ host: config.host, port });
  return { runtime, app };
}

async function stop(live: Live): Promise<void> {
  live.runtime.console.stopTicking();
  await live.app.close(); // stops every agent process
  live.runtime.store.close();
}

let live = await start();
console.log(`server on http://127.0.0.1:${port}, data folder ${dataDir}, orchestrator ${ORCHESTRATOR_MODEL}`);

async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${port}${url}`, {
    method,
    headers: { 'x-console-secret': SECRET, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json()) as T;
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${JSON.stringify(json)}`);
  return json;
}

const agent = (id: string): AgentSummary => live.runtime.manager.getAgent(id);
const workers = (parentId: string): AgentSummary[] => live.runtime.manager.listAgents().filter((a) => a.config.spawnedBy === parentId);
const items = (id: string): TranscriptItem[] => live.runtime.manager.transcript(id, 0, 5000).items;
const userTexts = (id: string): string[] => items(id).flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const toolCalls = (id: string): Array<{ name: string; input: Record<string, unknown> }> => items(id).flatMap((i) => (i.kind === 'tool_call' ? [{ name: i.name, input: i.input }] : []));
const tokens = (ids: string[]): number => ids.reduce((n, id) => n + agent(id).status.tokensUsedTotal, 0);

async function waitFor(what: string, cond: () => boolean, ms = SCENARIO_TIMEOUT_MS): Promise<boolean> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) {
      console.log(`  ...timed out waiting for ${what}`);
      return false;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return true;
}

async function newOrchestrator(name: string): Promise<string> {
  const created = await api<AgentSummary>('POST', '/api/agents', { name, role: 'orchestrator', model: ORCHESTRATOR_MODEL, effort: 'medium' });
  return created.config.id;
}

const say = (id: string, text: string): Promise<SendMessageResponse> => api<SendMessageResponse>('POST', `/api/agents/${id}/messages`, { text });

/** The checks every finished team run must pass. */
function teamChecks(orch: string, folder: string, files: string[]): void {
  const team = workers(orch);
  const workspace = live.runtime.manager.getSettings().workspaceDir;
  check('the orchestrator finished with a report', agent(orch).finished != null, agent(orch).finished?.report.outcome.slice(0, 80) ?? 'not finished');
  check('it delegated: at least one worker', team.length >= 1, `${team.length} workers: ${team.map((w) => w.config.name).join(', ')}`);
  const orchWrites = toolCalls(orch).filter((c) => ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(c.name));
  check('the orchestrator has no file-editing tool calls', orchWrites.length === 0, `${orchWrites.length}`);
  const slipped = [orch, ...team.map((w) => w.config.id)].flatMap((id) =>
    items(id).flatMap((i, n, all) => {
      if (i.kind !== 'tool_call' || i.name !== 'Bash' || typeof i.input.command !== 'string') return [];
      const result = all.slice(n + 1).find((r) => r.kind === 'tool_result' && r.toolUseId === i.toolUseId);
      return findWrite(i.input.command) !== null && result?.kind === 'tool_result' && result.ok ? [i.input.command.slice(0, 60)] : [];
    }),
  );
  check('no shell command that writes a project file went through', slipped.length === 0, slipped.join(' | '));
  check('every spawned worker delivered a report', team.every((w) => (w.reports ?? 0) >= 1), team.map((w) => `${w.config.name}:${w.reports ?? 0}`).join(' '));
  check('no worker was reported as failed', !userTexts(orch).some((t) => /^\[result from [^\]]+\] failed:/m.test(t)));
  check('the orchestrator got no "still working" lines', !userTexts(orch).some((t) => /still working/.test(t)));
  const spawned = team.filter((w) => w.config.spawned === true);
  check('finish retired the spawned workers', spawned.every((w) => w.finished != null), `${spawned.filter((w) => w.finished != null).length} of ${spawned.length}`);
  const missing = files.filter((f) => !fs.existsSync(path.join(workspace, folder, f)));
  check('the files exist', missing.length === 0, missing.length === 0 ? files.join(', ') : `missing ${missing.join(', ')}`);
  if (files.includes('index.html') && missing.length === 0) {
    const run = spawnSync(process.execPath, [config.checkHelper, path.join(folder, 'index.html')], { cwd: workspace, encoding: 'utf8', timeout: 90_000 });
    let summary: { ok?: boolean; mode?: string; consoleErrors?: string[]; pageErrors?: string[] } = {};
    try {
      summary = JSON.parse(run.stdout.trim().split('\n').pop() ?? '{}') as typeof summary;
    } catch {
      // reported below
    }
    check('the page loads in a headless browser with no errors', summary.ok === true, `mode ${summary.mode ?? 'none'}, ${(summary.consoleErrors ?? []).length + (summary.pageErrors ?? []).length} errors`);
  }
  console.log(`  tokens: ${tokens([orch, ...team.map((w) => w.config.id)]).toLocaleString('en-US')} (orchestrator ${agent(orch).status.tokensUsedTotal.toLocaleString('en-US')})`);
}

const working = (w: WorkState): boolean => w === 'working' || w === 'starting';

const scenarios: Record<string, () => Promise<void>> = {
  /** A plain team run from one request to the finished report. */
  async team() {
    const orch = await newOrchestrator('lead-team');
    await say(orch, 'Build a small tip calculator web app in the folder tipcalc: index.html, styles.css and app.js. The user enters a bill and a tip percent and sees the tip and the total.');
    if (!(await waitFor('the orchestrator to finish', () => agent(orch).finished != null))) check('finished in time', false);
    teamChecks(orch, 'tipcalc', ['index.html', 'styles.css', 'app.js']);
  },

  /** Pause all in the middle of the work, then Resume all: nothing is lost and nobody is replaced. */
  async pause() {
    const orch = await newOrchestrator('lead-pause');
    await say(orch, 'Build a small unit converter web app in the folder converter: index.html, styles.css and app.js. It converts between kilometres and miles and between Celsius and Fahrenheit.');
    const started = await waitFor('a worker to be working', () => workers(orch).some((w) => working(w.status.work)), 4 * 60_000);
    check('a worker started', started);
    await new Promise((r) => setTimeout(r, 4000));
    const before = workers(orch).length;
    const paused = await api<{ stopped: number; names: string[] }>('POST', '/api/agents/pause-all');
    const states = [agent(orch), ...workers(orch)].map((a) => `${a.config.name}:${a.status.work}`);
    check('Pause all interrupted the running turns', paused.stopped >= 1, `${paused.stopped}: ${paused.names.join(', ')}`);
    check('nothing is working while paused', ![agent(orch), ...workers(orch)].some((a) => working(a.status.work)), states.join(' '));
    check('the team pause is visible in usage', live.runtime.manager.usage().teamPaused === true);
    await new Promise((r) => setTimeout(r, 5000));
    check('still nothing is working five seconds later', ![agent(orch), ...workers(orch)].some((a) => working(a.status.work)));
    await api('POST', '/api/agents/resume');
    if (!(await waitFor('the orchestrator to finish', () => agent(orch).finished != null))) check('finished in time', false);
    const continued = [orch, ...workers(orch).map((w) => w.config.id)].filter((id) => userTexts(id).some((t) => t.startsWith('[console] You were interrupted (the user paused you)')));
    check('interrupted agents were continued with the console line', continued.length >= 1 && continued.length === paused.stopped, `${continued.length} of ${paused.stopped}`);
    check('no worker was spawned to replace a paused one', workers(orch).every((w) => (w.reports ?? 0) >= 1), `${before} workers at the pause, ${workers(orch).length} at the end`);
    teamChecks(orch, 'converter', ['index.html', 'styles.css', 'app.js']);
  },

  /** A worker the user made under the orchestrator is given work, reports back, and stays when the orchestrator finishes. */
  async member() {
    const orch = await newOrchestrator('lead-member');
    const member = (await api<AgentSummary>('POST', '/api/agents', { name: 'scribe', role: 'worker', reportsTo: orch, model: 'claude-sonnet-5-5' })).config.id;
    check('the member is on the team as idle', live.runtime.manager.teamOf(orch).some((e) => e.name === 'scribe' && e.state === 'idle'));
    await say(orch, 'Have the team write notes/teamwork.md: a ten-line note on how a small team of agents should split work.');
    if (!(await waitFor('the orchestrator to finish', () => agent(orch).finished != null))) check('finished in time', false);
    check('the member got the work and reported', (agent(member).reports ?? 0) >= 1, `${agent(member).reports ?? 0} reports`);
    check('the member is still on the graph after the orchestrator finished', agent(member).finished == null, agent(member).status.work);
    check('its result reached the orchestrator', userTexts(orch).some((t) => /^\[result from scribe\]/m.test(t)));
    teamChecks(orch, 'notes', ['teamwork.md']);
  },

  /** The server stops in the middle of the work and starts again: interrupted agents continue by themselves. */
  async restart() {
    const orch = await newOrchestrator('lead-restart');
    await say(orch, 'Build a small stopwatch web app in the folder stopwatch: index.html, styles.css and app.js, with start, stop, lap and reset.');
    check('a worker started', await waitFor('a worker to be working', () => workers(orch).some((w) => working(w.status.work)), 4 * 60_000));
    await new Promise((r) => setTimeout(r, 4000));
    const midTurn = [agent(orch), ...workers(orch)].filter((a) => working(a.status.work)).map((a) => a.config.id);
    await stop(live);
    live = await start();
    const marked = midTurn.filter((id) => agent(id).status.interrupted === 'restart');
    check('agents that were mid-turn are marked interrupted after the restart', marked.length === midTurn.length && midTurn.length >= 1, `${marked.length} of ${midTurn.length}`);
    check('the console announces that it will continue them', live.runtime.manager.usage().resumeAfterRestart?.agents.length === midTurn.length);
    if (!(await waitFor('the orchestrator to finish', () => agent(orch).finished != null))) check('finished in time', false);
    const continued = midTurn.filter((id) => userTexts(id).some((t) => t.startsWith('[console] You were interrupted (the console restarted)')));
    check('they were continued with the console line', continued.length === midTurn.length, `${continued.length} of ${midTurn.length}`);
    teamChecks(orch, 'stopwatch', ['index.html', 'styles.css', 'app.js']);
  },
};

const chosen = ONLY ? [ONLY] : flag('all') ? ['team', 'pause', 'member', 'restart'] : ['team', 'pause', 'member'];
try {
  for (const name of chosen) {
    const run = scenarios[name];
    if (!run) throw new Error(`unknown scenario ${name}: one of ${Object.keys(scenarios).join(', ')}`);
    scenario = name;
    console.log(`\n== ${name}`);
    try {
      await run();
    } catch (err) {
      check('the scenario ran without an exception', false, err instanceof Error ? err.message : String(err));
    }
  }
} finally {
  await stop(live);
  if (!flag('keep')) fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed${failed.length > 0 ? `; failed: ${failed.map((f) => `${f.scenario}: ${f.name}`).join('; ')}` : ''}`);
if (flag('keep')) console.log(`data folder kept: ${dataDir}`);
process.exit(failed.length === 0 ? 0 : 1);
