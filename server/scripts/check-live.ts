/**
 * Live check of what the console guarantees (npm run check:live): starts the server in-process on a free loopback port with a
 * throwaway data folder and drives REAL agents through the HTTP API, the way the web app does. It uses the Max plan.
 *
 *   npm run check:live                         the team, pause and member scenarios
 *   npm run check:live -- --only team          one scenario, or several with commas (team | pause | member | restart | bigteam | handoff | rounds)
 *   npm run check:live -- --all                also the restart, bigteam, handoff and rounds scenarios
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
// One request, one delivery: only the `rounds` scenario lets an orchestrator go on by itself.
live.runtime.manager.updateSettings({ autoRounds: 0 });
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
const deliveries = (id: string) => items(id).flatMap((i) => (i.kind === 'delivery' ? [i] : []));
/** The agent handed in its report and rests: nothing is queued for it and it has taken up nothing since. */
const rests = (id: string): boolean => agent(id).status.work === 'delivered';
const CONTINUE_LINE = '[console] Delivered: the user has your report. Go on by yourself, round ';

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

/** The checks every delivered team run must pass. */
async function teamChecks(orch: string, folder: string, files: string[]): Promise<void> {
  // The workers are retired right after the delivery is accepted: stopping their processes takes a moment.
  await waitFor('the workers to be retired', () => workers(orch).filter((w) => w.config.spawned === true).every((w) => w.finished != null), 20_000);
  const team = workers(orch);
  const workspace = live.runtime.manager.getSettings().workspaceDir;
  check('the orchestrator delivered a report', agent(orch).delivered != null, agent(orch).delivered?.report.outcome.slice(0, 80) ?? 'no delivery');
  check('it did not finish: still on the graph with its process alive', agent(orch).finished == null && agent(orch).status.state === 'waiting', `${agent(orch).status.state}, ${agent(orch).status.work}`);
  const received = [orch, ...team.map((w) => w.config.id)].flatMap((id) => items(id).flatMap((i) => (i.kind === 'user_message' && !i.parentToolUseId ? [{ id, from: i.from }] : [])));
  const asUser = received.filter((m) => m.from?.origin === 'user');
  check("every message says who wrote it, and only the user's own are the user's", received.every((m) => m.from !== undefined) && asUser.every((m) => m.id === orch), `${received.length} messages, ${asUser.length} from the user`);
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
  // Its own handoff note may say a worker is still working: only lines the console wrote count.
  check('the console sent the orchestrator no "still working" lines', !userTexts(orch).some((t) => /still working/.test(t) && !t.startsWith('[console] You are continuing your own work')));
  const spawned = team.filter((w) => w.config.spawned === true);
  check('the delivery retired the spawned workers', spawned.every((w) => w.finished != null), `${spawned.filter((w) => w.finished != null).length} of ${spawned.length}`);
  const missing = files.filter((f) => !fs.existsSync(path.join(workspace, folder, f)));
  check('the files exist', missing.length === 0, missing.length === 0 ? files.join(', ') : `missing ${missing.join(', ')}`);
  // Each report lists the files of its own round: over all rounds every file is on one, and the latest check of each page counts.
  const reports = deliveries(orch).map((d) => d.info.report);
  const listed = new Set(reports.flatMap((r) => (r.files ?? []).map((f) => f.label)));
  const unlisted = files.filter((f) => !listed.has(`${folder}/${f}`));
  check('the reports list the files the team changed', unlisted.length === 0, unlisted.length === 0 ? `${listed.size} files over ${reports.length} ${reports.length === 1 ? 'delivery' : 'deliveries'}` : `not listed: ${unlisted.join(', ')}`);
  const pages = files.filter((f) => f.endsWith('.html'));
  if (pages.length > 0) {
    const opened = new Map(reports.flatMap((r) => (r.checks ?? []).map((c) => [c.label, c] as const)));
    const notOk = pages.filter((p) => opened.get(`${folder}/${p}`)?.ok !== true);
    check('the console opened every changed page itself at the delivery and none had errors', notOk.length === 0, notOk.length === 0 ? `${pages.length} pages, mode ${[...new Set([...opened.values()].map((c) => c.mode))].join('/')}` : `not ok: ${notOk.join(', ')}`);
  }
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

/** Project files that more than one of these workers wrote or edited, as "file: a+b". Scratch files in the temp folder do not count. */
function sharedFiles(team: AgentSummary[]): string[] {
  const tmp = path.resolve(os.tmpdir()).toLowerCase();
  const writers = new Map<string, Set<string>>();
  for (const w of team) {
    for (const c of toolCalls(w.config.id)) {
      if (!['Write', 'Edit', 'MultiEdit'].includes(c.name) || typeof c.input.file_path !== 'string') continue;
      const file = path.resolve(c.input.file_path).toLowerCase();
      if (!file.startsWith(tmp)) writers.set(file, (writers.get(file) ?? new Set()).add(w.config.name));
    }
  }
  return [...writers].filter(([, names]) => names.size > 1).map(([file, names]) => `${path.basename(file)}: ${[...names].join('+')}`);
}

const working = (w: WorkState): boolean => w === 'working' || w === 'starting';

const scenarios: Record<string, () => Promise<void>> = {
  /** A plain team run from one request to the delivered report. */
  async team() {
    const orch = await newOrchestrator('lead-team');
    await say(orch, 'Build a small tip calculator web app in the folder tipcalc: index.html, styles.css and app.js. The user enters a bill and a tip percent and sees the tip and the total.');
    if (!(await waitFor('the orchestrator to deliver', () => rests(orch)))) check('delivered in time', false);
    await teamChecks(orch, 'tipcalc', ['index.html', 'styles.css', 'app.js']);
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
    if (!(await waitFor('the orchestrator to deliver', () => rests(orch)))) check('delivered in time', false);
    const continued = [orch, ...workers(orch).map((w) => w.config.id)].filter((id) => userTexts(id).some((t) => t.startsWith('[console] You were interrupted (the user paused you)')));
    check('interrupted agents were continued with the console line', continued.length >= 1 && continued.length === paused.stopped, `${continued.length} of ${paused.stopped}`);
    check('no worker was spawned to replace a paused one', workers(orch).every((w) => (w.reports ?? 0) >= 1), `${before} workers at the pause, ${workers(orch).length} at the end`);
    await teamChecks(orch, 'converter', ['index.html', 'styles.css', 'app.js']);
  },

  /** A worker the user made under the orchestrator is given work, reports back, and stays when the orchestrator delivers. */
  async member() {
    const orch = await newOrchestrator('lead-member');
    const member = (await api<AgentSummary>('POST', '/api/agents', { name: 'scribe', role: 'worker', reportsTo: orch, model: 'claude-sonnet-5-5' })).config.id;
    check('the member is on the team as idle', live.runtime.manager.teamOf(orch).some((e) => e.name === 'scribe' && e.state === 'idle'));
    await say(orch, 'Have the team write notes/teamwork.md: a ten-line note on how a small team of agents should split work.');
    if (!(await waitFor('the orchestrator to deliver', () => rests(orch)))) check('delivered in time', false);
    check('the member got the work and reported', (agent(member).reports ?? 0) >= 1, `${agent(member).reports ?? 0} reports`);
    check('the member is still on the graph after the orchestrator delivered', agent(member).finished == null, agent(member).status.work);
    check('its result reached the orchestrator', userTexts(orch).some((t) => /^\[result from scribe\]/m.test(t)));
    await teamChecks(orch, 'notes', ['teamwork.md']);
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
    if (!(await waitFor('the orchestrator to deliver', () => rests(orch)))) check('delivered in time', false);
    const continued = midTurn.filter((id) => userTexts(id).some((t) => t.startsWith('[console] You were interrupted (the console restarted)')));
    check('they were continued with the console line', continued.length === midTurn.length, `${continued.length} of ${midTurn.length}`);
    await teamChecks(orch, 'stopwatch', ['index.html', 'styles.css', 'app.js']);
  },

  /** Five workers at the same time: every report arrives, no file has two writers, and the orchestrator is woken for reports, not per worker. */
  async bigteam() {
    const orch = await newOrchestrator('lead-big');
    const pages = ['index.html', 'about.html', 'pricing.html', 'faq.html', 'contact.html'];
    await say(
      orch,
      `Build a five-page static site for a small bakery in the folder site: ${pages.join(', ')}. Every page has its own real content, the same navigation linking all five, and its own stylesheet next to it (index.css, about.css and so on). Give each page with its stylesheet to its own worker and run all five workers at the same time.`,
    );
    let peak = 0;
    const done = await waitFor('the orchestrator to deliver', () => {
      peak = Math.max(peak, workers(orch).filter((w) => working(w.status.work)).length);
      return rests(orch);
    });
    if (!done) check('delivered in time', false);
    const team = workers(orch);
    check('at least five workers were started', team.length >= 5, `${team.length}: ${team.map((w) => w.config.name).join(', ')}`);
    check('at least three worked at the same moment', peak >= 3, `peak ${peak}`);
    const shared = sharedFiles(team);
    check('no project file was written by two workers', shared.length === 0, shared.join(' | '));
    const wakes = userTexts(orch).filter((t) => t.includes('[result from ')).length;
    check('reports were delivered together, not one wake-up per worker', wakes >= 1 && wakes < team.length, `${wakes} deliveries for ${team.length} workers`);
    await teamChecks(orch, 'site', pages);
  },

  /** The orchestrator's context passes its handoff point while workers are out: it continues on a fresh session and nothing is lost. */
  async handoff() {
    const orch = await newOrchestrator('lead-handoff');
    await api('PATCH', `/api/agents/${orch}`, { handoffThreshold: 1000 });
    await say(orch, 'Build a small countdown timer web app in the folder countdown: index.html, styles.css and app.js. The user sets minutes and seconds, starts, pauses and resets.');
    if (!(await waitFor('the orchestrator to deliver', () => rests(orch)))) check('delivered in time', false);
    const gens = (await api<{ generations: Array<{ gen: number; reason: string | null }> }>('GET', `/api/agents/${orch}/generations`)).generations;
    check('the orchestrator handed off at least once', gens.length >= 2 && gens.slice(0, -1).every((g) => g.reason === 'handoff'), `${gens.length} generations`);
    const continued = userTexts(orch).filter((t) => t.startsWith('[console] You are continuing your own work after a context handoff')).length;
    check('every new generation started from its own note', continued === gens.length - 1, `${continued} of ${gens.length - 1}`);
    const notes = toolCalls(orch).filter((c) => c.name.endsWith('handoff_note')).length;
    check('the notes were written with handoff_note, not rebuilt from the board', notes >= gens.length - 1, `${notes} notes for ${gens.length - 1} handoffs`);
    const shared = sharedFiles(workers(orch));
    check('no project file was written by two workers (nothing was done twice)', shared.length === 0, shared.join(' | '));
    await teamChecks(orch, 'countdown', ['index.html', 'styles.css', 'app.js']);
  },

  /**
   * Rounds: the orchestrator delivers and stays on; the console sends it on with its own next step once (the limit here), then it
   * waits; a message from the user starts the count again.
   */
  async rounds() {
    live.runtime.manager.updateSettings({ autoRounds: 1 });
    const orch = await newOrchestrator('lead-rounds');
    const lines = () => userTexts(orch).filter((t) => t.startsWith(CONTINUE_LINE));
    // Resting is the state after a delivery it did not go on from. "ready" is not it: an orchestrator waiting for a worker is ready too.
    const idle = (): boolean => rests(orch) && agent(orch).status.queued === 0 && !workers(orch).some((w) => working(w.status.work) || w.owes === true);
    /** Resting now and still resting ten seconds later. */
    const waits = async (what: string): Promise<boolean> => {
      for (let i = 0; i < 40; i++) {
        if (!(await waitFor(what, idle))) return false;
        await new Promise((r) => setTimeout(r, 10_000));
        if (idle()) return true;
      }
      return false;
    };
    await say(orch, 'Build a one-page dice roller in the folder dice: index.html with its script and styles inline. A button rolls two dice and shows both and their sum.');
    if (!(await waitFor('the first delivery', () => deliveries(orch).length >= 1))) check('delivered in time', false);
    const first = deliveries(orch)[0];
    const firstNext = first?.info.report.next ?? [];
    const hadNext = firstNext.length > 0;
    console.log(`  first delivery, next: ${firstNext.length === 0 ? '(nothing)' : firstNext.join(' | ').slice(0, 300)}`);
    check('the console sent it on with its first next step, round 1 of 1', !hadNext || (first?.continues?.round === 1 && first.continues.of === 1 && first.continues.step === firstNext[0]), JSON.stringify(first?.continues ?? null).slice(0, 120));
    check('it rested after the round on its own', await waits('it to rest'));
    check('it went on by itself exactly as often as allowed', lines().length === (hadNext ? 1 : 0), `${lines().length} continue lines, ${deliveries(orch).length} deliveries, ${agent(orch).status.work}`);
    check('the round on its own ended with a delivery too', !hadNext || deliveries(orch).length >= 2, `${deliveries(orch).length} deliveries`);
    check('no later delivery continued past the limit', deliveries(orch).slice(1).every((d) => d.continues === undefined), deliveries(orch).map((d) => (d.continues ? `round ${d.continues.round}` : 'rests')).join(', '));
    check('it never finished: on the graph, process alive', agent(orch).finished == null && agent(orch).status.state === 'waiting', `${agent(orch).status.state}, ${agent(orch).status.work}`);
    check('the count is what the summary shows', (agent(orch).selfRound ?? 0) === (hadNext ? 1 : 0), `selfRound ${agent(orch).selfRound ?? 0}`);

    const before = deliveries(orch).length;
    const linesBefore = lines().length;
    await say(orch, 'One more thing: make the space bar roll the dice too, and say so under the button.');
    check("the user's message starts the count again", (agent(orch).selfRound ?? 0) === 0, `selfRound ${agent(orch).selfRound ?? 0}`);
    if (!(await waitFor('the delivery of the second request', () => deliveries(orch).length > before))) check('delivered the second request in time', false);
    const again = deliveries(orch)[before];
    const againNext = (again?.info.report.next ?? []).length > 0;
    check("after the user's message it may go on by itself again, from round 1", !againNext || again?.continues?.round === 1, JSON.stringify(again?.continues ?? null).slice(0, 120));
    check('the second report lists the files of its own round', (again?.info.report.filesTotal ?? 0) >= 1 && (again?.info.report.files ?? []).every((f) => f.label.startsWith('dice/')), `${again?.info.report.filesTotal ?? 0} files`);
    check('it rested again', await waits('it to rest again'));
    check('again exactly as often as allowed', lines().length - linesBefore === (againNext ? 1 : 0), `${lines().length - linesBefore} continue lines after the second request`);
    console.log(`  ${deliveries(orch).length} deliveries: ${deliveries(orch).map((d) => `${Math.round(d.info.durationMs / 1000)}s ${d.info.tokens.toLocaleString('en-US')} tok`).join(', ')}`);
    await teamChecks(orch, 'dice', ['index.html']);
    live.runtime.manager.updateSettings({ autoRounds: 0 });
  },
};

const chosen = ONLY ? ONLY.split(',') : flag('all') ? ['team', 'pause', 'member', 'restart', 'bigteam', 'handoff', 'rounds'] : ['team', 'pause', 'member'];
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
