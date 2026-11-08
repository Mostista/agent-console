/**
 * Live smoke test (npm run smoke -w server): starts the server in-process on a free loopback port with a
 * throwaway data dir, and drives REAL claude-haiku-5-5 agents through the HTTP API. 3 claude processes,
 * 5 trivial turns. Exits non-zero if any check fails.
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildApp } from '../src/app.js';
import { config } from '../src/config.js';
import { createRuntime, seedDefaultAgent } from '../src/runtime.js';
import type {
  AgentState,
  AgentSummary,
  SendMessageResponse,
  ServerMessage,
  TranscriptItem,
  TranscriptResponse,
  UsageSummary,
} from '@console/shared';

const MODEL = 'claude-haiku-5-5';
const TURN_TIMEOUT_MS = 180_000;

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(name: string, ok: boolean, detail = ''): void {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

const dataDir = path.join(config.dataDir, `smoke-${new Date().toISOString().replace(/[:.]/g, '-')}`);
const runtime = createRuntime({ dataDir, log: (m) => console.log(`  [agent] ${m}`) });
seedDefaultAgent(runtime.manager);
process.env.LOG_LEVEL = 'silent';
// A fixed throwaway port, so the user-side Host check knows it; never the dev server's.
const port = 4700 + Math.floor(Math.random() * 200);
const secret = 'smoke-secret';
const app = await buildApp({
  manager: runtime.manager,
  console: runtime.console,
  hub: runtime.hub,
  sprites: runtime.sprites,
  auth: { secret, apiPort: port, webPort: config.webPort },
});
await app.listen({ host: config.host, port });
const base = `http://127.0.0.1:${port}`;
console.log(`server on ${base}, data dir ${dataDir}`);

// ---- websocket client ----
const wsMessages: ServerMessage[] = [];
const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
ws.onmessage = (e) => wsMessages.push(JSON.parse(String(e.data)) as ServerMessage);
await new Promise<void>((resolve, reject) => {
  ws.onopen = () => resolve();
  ws.onerror = () => reject(new Error('websocket failed to open'));
});

// ---- helpers ----
async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(base + url, {
    method,
    headers: { 'x-console-secret': secret, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json()) as T;
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${JSON.stringify(json)}`);
  return json;
}

const stateOf = (id: string): AgentState => runtime.manager.getAgent(id).status.state;

async function waitFor(what: string, cond: () => boolean, ms = TURN_TIMEOUT_MS): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function turn(id: string, text: string): Promise<TranscriptItem[]> {
  const before = (await api<TranscriptResponse>('GET', `/api/agents/${id}/transcript`)).lastSeq;
  const sent = await api<SendMessageResponse>('POST', `/api/agents/${id}/messages`, { text });
  if (sent.queued) throw new Error('unexpectedly queued');
  await waitFor('turn end', () => stateOf(id) === 'waiting');
  return (await api<TranscriptResponse>('GET', `/api/agents/${id}/transcript?after=${before}`)).items;
}

const textOf = (items: TranscriptItem[]): string =>
  items.map((i) => (i.kind === 'assistant_text' ? i.text : '')).join(' ');

function isRunning(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function statesSeen(id: string): AgentState[] {
  const out: AgentState[] = [];
  for (const m of wsMessages) {
    if (m.type === 'agent.updated' && m.agent.config.id === id && out[out.length - 1] !== m.agent.status.state) {
      out.push(m.agent.status.state);
    }
  }
  return out;
}

const pidsStarted: number[] = [];
const workspace = runtime.manager.getSettings().workspaceDir;

try {
  // ---- agent 1: lean haiku ----
  const created = await api<AgentSummary>('POST', '/api/agents', { name: 'smoke-lean', model: MODEL, effort: 'low', mode: 'lean' });
  const id = created.config.id;
  check('seeded orchestrator exists', runtime.manager.listAgents().some((a) => a.config.name === 'orchestrator'));

  // Turn 1: tool use.
  const t1 = await turn(id, 'Use Bash to run `node -v`, then reply with just the version.');
  const pid1 = runtime.manager.inspect(id).pid;
  if (pid1) pidsStarted.push(pid1);
  const call = t1.find((i) => i.kind === 'tool_call');
  const result = t1.find((i) => i.kind === 'tool_result');
  check('turn 1: transcript has tool_call', call?.kind === 'tool_call' && call.name === 'Bash', call?.kind === 'tool_call' ? call.name : 'none');
  check('turn 1: transcript has ok tool_result', result?.kind === 'tool_result' && result.ok, result?.kind === 'tool_result' ? `${result.fullLength} chars, ${result.durationMs} ms` : 'none');
  check('turn 1: assistant text has the node version', /v?24\./.test(textOf(t1)), textOf(t1));
  check('turn 1: turn_end present', t1.some((i) => i.kind === 'turn_end' && !i.isError));
  check('turn 1: streamed text deltas arrived on /ws', wsMessages.some((m) => m.type === 'transcript.deltas' && m.agentId === id));

  const s1 = runtime.manager.getAgent(id).status;
  check('context > 0', s1.contextTokens > 0, `context=${s1.contextTokens} window=${s1.contextWindow}`);
  check('context window captured', (s1.contextWindow ?? 0) > 0);
  const lastRecord = runtime.store.db
    .prepare('SELECT input_side FROM token_records WHERE agent_id = ? AND main_loop = 1 ORDER BY ts DESC, id DESC LIMIT 1')
    .get(id) as { input_side: number } | undefined;
  check('context equals input-side of the latest request', lastRecord?.input_side === s1.contextTokens, `${lastRecord?.input_side} vs ${s1.contextTokens}`);
  const nRecords = runtime.store.tokenRecordCount(id);
  check('token records exist (2 requests)', nRecords >= 2, `${nRecords} records`);
  const turnEnd1 = t1.find((i) => i.kind === 'turn_end');
  const outSum = (runtime.store.db.prepare('SELECT SUM(output_tokens) AS o FROM token_records WHERE agent_id = ?').get(id) as { o: number }).o;
  check('record output tokens add up to result.usage.output', turnEnd1?.kind === 'turn_end' && turnEnd1.usage.output === outSum, `result=${turnEnd1?.kind === 'turn_end' ? turnEnd1.usage.output : '?'} records=${outSum}`);
  check('tokens used > 0', s1.tokensUsedTotal > 0, `used=${s1.tokensUsedTotal} thisGen=${s1.tokensThisGen} cost=$${s1.costUsd.toFixed(4)}`);

  const usage1 = await api<UsageSummary>('GET', '/api/usage');
  check('rate-limit windows captured', usage1.windows.fiveHour !== null && usage1.windows.sevenDay !== null,
    `5h=${usage1.windows.fiveHour?.utilization} (resets ${usage1.windows.fiveHour?.resetsAt}) 7d=${usage1.windows.sevenDay?.utilization} (resets ${usage1.windows.sevenDay?.resetsAt})`);
  check('past-hour tokens > 0', usage1.pastHourTokens > 0, `pastHourTokens=${usage1.pastHourTokens}`);

  // Turn 2: same process.
  const t2 = await turn(id, 'Reply with just: second');
  const s2 = runtime.manager.getAgent(id).status;
  check('turn 2: same process (no restart)', runtime.manager.inspect(id).pid === pid1, `pid ${pid1}`);
  check('turn 2: replied', /second/i.test(textOf(t2)), textOf(t2));
  check('turn 2: context grew', s2.contextTokens > s1.contextTokens, `${s1.contextTokens} -> ${s2.contextTokens}`);
  check('turn 2: tokens used grew', s2.tokensUsedTotal > s1.tokensUsedTotal, `${s1.tokensUsedTotal} -> ${s2.tokensUsedTotal}`);

  const seen = statesSeen(id).join(' > ');
  check('status went working -> waiting', /working > waiting/.test(seen), seen);

  // Turn 3: read guard (400-line file).
  fs.mkdirSync(workspace, { recursive: true });
  const bigName = 'big-data.js';
  fs.writeFileSync(path.join(workspace, bigName), Array.from({ length: 400 }, (_, i) => `export const value${i + 1} = ${i + 1};`).join('\n'));
  const t3 = await turn(id, `Read the file ${bigName} in the current directory with the Read tool and tell me how many lines it has. Reply with just the number.`);
  const readCall = t3.find((i) => i.kind === 'tool_call' && i.name === 'Read');
  check('turn 3: agent used Read', readCall !== undefined);
  const guardState = findFiles(path.join(dataDir, 'logs', id, 'hooks'), 'read-guard.json');
  check('turn 3: read guard hook fired (lean)', guardState.length > 0 && guardState.some((f) => fs.readFileSync(f, 'utf8').includes('big-data.js')), guardState.join(', ') || 'no state file');
  check('turn 3: agent reported ~400 lines', /\b400\b/.test(textOf(t3)), textOf(t3));

  // Stop.
  const stopped = await api<AgentSummary>('POST', `/api/agents/${id}/stop`);
  check('stop works', stopped.status.state === 'stopped');
  await waitFor('process exit', () => !isRunning(pid1), 10_000);
  check('process is gone after stop', !isRunning(pid1));

  // Restart: resumes via --resume and keeps context.
  const tokensBefore = runtime.manager.getAgent(id).status.tokensUsedTotal;
  const t4 = await turn(id, 'In my very first message, which tool did I tell you to use? Answer with one word.');
  const pid2 = runtime.manager.inspect(id).pid;
  if (pid2) pidsStarted.push(pid2);
  const launch = runtime.manager.inspect(id).launch;
  const resumeIdx = launch?.args.indexOf('--resume') ?? -1;
  const s4 = runtime.manager.getAgent(id).status;
  check('restart: new process', pid2 !== undefined && pid2 !== pid1);
  check('restart: launched with --resume <same session id>', resumeIdx >= 0 && launch?.args[resumeIdx + 1] === s1.sessionId, `session ${s1.sessionId}`);
  check('restart: recalled "Bash" from the first message', /bash/i.test(textOf(t4)), textOf(t4));
  check('restart: context kept (> turn 2 context)', s4.contextTokens > s2.contextTokens, `${s2.contextTokens} -> ${s4.contextTokens}`);
  check('restart: still generation 1', s4.generation === 1);
  const inc = runtime.manager.inspect(id).cumulativeIncludesPrior;
  const delta = s4.tokensUsedTotal - tokensBefore;
  console.log(`  info: resumed process cumulative counters include the earlier process: ${inc}; token delta of the restart turn: ${delta}`);
  check('restart: token delta is plausible (one turn, < 3x the context)', delta > 0 && delta < s4.contextTokens * 3, `delta=${delta}`);

  await api<AgentSummary>('POST', `/api/agents/${id}/stop`);

  // ---- agent 2: ultra, to verify --settings is honored with --setting-sources "" ----
  const ultra = await api<AgentSummary>('POST', '/api/agents', { name: 'smoke-ultra', model: MODEL, effort: 'low', mode: 'ultra' });
  const t5 = await turn(ultra.config.id, `Read the file ${bigName} in the current directory with the Read tool and tell me how many lines it has. Reply with just the number.`);
  const pid3 = runtime.manager.inspect(ultra.config.id).pid;
  if (pid3) pidsStarted.push(pid3);
  const ultraArgs = runtime.manager.inspect(ultra.config.id).launch?.args ?? [];
  check('ultra: launched with --setting-sources "" and --settings', ultraArgs.includes('--setting-sources') && ultraArgs[ultraArgs.indexOf('--setting-sources') + 1] === '' && ultraArgs.includes('--settings'));
  const ultraGuard = findFiles(path.join(dataDir, 'logs', ultra.config.id, 'hooks'), 'read-guard.json');
  check('ultra: read guard hook fired (--settings honored with --setting-sources "")', ultraGuard.length > 0, ultraGuard.join(', ') || 'no state file');
  check('ultra: agent reported ~400 lines', /\b400\b/.test(textOf(t5)), textOf(t5));
  await api<AgentSummary>('POST', `/api/agents/${ultra.config.id}/stop`);

  const final = await api<UsageSummary>('GET', '/api/usage');
  console.log('\nfinal usage:', JSON.stringify(final, null, 2));
} catch (err) {
  check('smoke run completed without exception', false, err instanceof Error ? err.message : String(err));
} finally {
  ws.close();
  await app.close();
  runtime.store.close();
  await new Promise((r) => setTimeout(r, 300));
  const leaked = pidsStarted.filter(isRunning);
  check('no claude processes left running', leaked.length === 0, leaked.join(', '));
}

function findFiles(dir: string, name: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const found: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findFiles(p, name));
    else if (entry.name === name) found.push(p);
  }
  return found;
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length === 0 ? 0 : 1);
