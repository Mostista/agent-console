/**
 * Live check of persistent workers (docs/workers-spec.md) with REAL claude-haiku-5-5: one orchestrator spawns a worker, gets its
 * report, sends a follow-up with `message`, gets a second report, then calls `finish`; the worker is retired to the shelf
 * (2 claude processes). Runs the server in-process on loopback port 4990 (web 4991) with a throwaway data dir; never the dev server.
 *
 *   npx tsx server/scripts/worker-live.ts          real CLI, the parent decides
 *   npx tsx server/scripts/worker-live.ts --fake   fake CLI and direct tool calls: checks this script's own plumbing
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.CONSOLE_PORT = '4990';
process.env.CONSOLE_WEB_PORT = '4991';
process.env.LOG_LEVEL = 'silent';
const { buildApp } = await import('../src/app.js');
const { config } = await import('../src/config.js');
const { createRuntime } = await import('../src/runtime.js');

const fake = process.argv.includes('--fake');
const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-live-'));
const runtime = createRuntime({
  dataDir,
  log: (m) => console.log(`  [agent] ${m}`),
  consoleUrl: 'http://127.0.0.1:4990',
  ...(fake ? { claudeExe: process.execPath, exePrefixArgs: [path.join(here, '..', 'test', 'fake-claude.mjs')], stopGraceMs: 500 } : {}),
});
const app = await buildApp({ manager: runtime.manager, console: runtime.console, hub: runtime.hub, sprites: runtime.sprites, auth: { apiPort: 4990, webPort: 4991 } });
await app.listen({ host: config.host, port: 4990 });
const m = runtime.manager;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, cond: () => boolean, ms = 240_000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for: ${what}`);
    await sleep(250);
  }
}
const items = (id: string) => m.transcript(id, 0, 1000).items;
const texts = (id: string, kind: 'user_message' | 'assistant_text') => items(id).flatMap((i) => (i.kind === kind ? [i.text] : []));

const parent = m.createAgent({ name: 'lead', role: 'worker', model: 'claude-haiku-5-5', effort: 'low' }).config.id;
const ask =
  'Use your spawn tool exactly once: spawn a worker named "adder" with model haiku and this brief: ' +
  '"Goal: compute 17 + 25. Verify it with a quick Bash command (echo $((17+25))). Report: the number and how you checked it." ' +
  'Then end your turn and wait. When its report arrives, call your message tool once to send adder this follow-up: ' +
  '"Now multiply that number by 2, verify it the same way and report the new number." ' +
  'Then end your turn and wait again. When the second report arrives, call finish with the final number as the outcome.';
try {
  if (fake) {
    m.sendMessage(parent, 'hello');
    console.log(runtime.console.spawn(parent, { name: 'adder', task: 'hello again', model: 'haiku' }));
  } else {
    m.sendMessage(parent, ask);
  }
  await until('the worker exists', () => m.listAgents().some((a) => a.config.spawnedBy === parent), 120_000);
  const sub = m.listAgents().find((a) => a.config.spawnedBy === parent)!;
  const id = sub.config.id;
  console.log(`worker: ${sub.config.name} (${sub.config.model}, effort ${sub.config.effort}, sprite ${sub.config.sprite})`);
  await until('the first report', () => m.getAgent(id).reports === 1 && m.getAgent(id).reported === true);
  const first = m.getAgent(id);
  console.log(`after report 1: reported=${first.reported} reports=${first.reports} state=${first.status.state} finished=${first.finished != null}`);

  if (fake) console.log(runtime.console.message(parent, { to: 'adder', text: 'and one more thing' }));
  await until('the second report', () => (m.getAgent(id).reports ?? 0) >= 2 && m.getAgent(id).reported === true);
  const second = m.getAgent(id);
  console.log(`after report 2: reported=${second.reported} reports=${second.reports} state=${second.status.state} finished=${second.finished != null}`);

  if (fake) console.log(runtime.console.finish(parent, { outcome: 'done' }));
  await until('the parent finished', () => m.getAgent(parent).finished != null);
  await until('the worker retired', () => m.getAgent(id).finished != null, 60_000);

  const s = m.getAgent(id);
  console.log('--- worker');
  console.log('state:', s.status.state, '| pid:', m.inspect(id).pid, '| reports:', s.reports, '| tokens:', s.finished!.tokens);
  console.log('user messages:', JSON.stringify(texts(id, 'user_message')));
  console.log('assistant texts:', JSON.stringify(texts(id, 'assistant_text')));
  console.log('tool calls:', JSON.stringify(items(id).flatMap((i) => (i.kind === 'tool_call' ? [i.name] : []))));
  console.log('shelf report:', JSON.stringify(s.finished!.report));
  const args = m.inspect(id).launch?.args ?? [];
  console.log('--tools:', args[args.indexOf('--tools') + 1], '| has --mcp-config:', args.includes('--mcp-config'));
  const logDir = path.join(dataDir, 'logs', id);
  for (const f of fs.readdirSync(logDir).filter((x) => x.endsWith('.jsonl'))) {
    const init = fs.readFileSync(path.join(logDir, f), 'utf8').split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((e) => e?.type === 'system' && e?.subtype === 'init');
    console.log('worker init: mcp_servers =', JSON.stringify(init?.mcp_servers), '| tools =', JSON.stringify(init?.tools));
  }
  console.log('worker timeline:', JSON.stringify(m.timeline(id, 30).map((e) => `${e.kind}: ${e.text}`)));
  console.log('--- parent');
  console.log('user messages:', JSON.stringify(texts(parent, 'user_message').map((t) => t.slice(0, 160))));
  console.log('assistant texts:', JSON.stringify(texts(parent, 'assistant_text')));
  console.log('tool calls:', JSON.stringify(items(parent).flatMap((i) => (i.kind === 'tool_call' ? [i.name] : []))));
  const p = m.getAgent(parent);
  console.log('parent state:', p.status.state, '| finished:', p.finished != null, '| outcome:', JSON.stringify(p.finished?.report.outcome), '| tokens:', p.status.tokensUsedTotal);
  console.log('parent timeline:', JSON.stringify(m.timeline(parent, 30).map((e) => `${e.kind}: ${e.text}`)));
} finally {
  await app.close();
  runtime.store.close();
  if (fake || process.env.KEEP_DATA !== '1') fs.rmSync(dataDir, { recursive: true, force: true });
}
