/**
 * Live check of the subagent flow (docs/subagents-spec.md) with REAL claude-haiku-5-5: one parent and the one subagent it spawns
 * (2 claude processes). Runs the server in-process on loopback port 4941 with a throwaway data dir; never the dev server.
 *
 *   npx tsx server/scripts/subagent-live.ts          real CLI, the parent decides to spawn
 *   npx tsx server/scripts/subagent-live.ts --fake   fake CLI and a direct spawn call: checks this script's own plumbing
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.CONSOLE_PORT = '4941';
process.env.CONSOLE_WEB_PORT = '5941';
process.env.LOG_LEVEL = 'silent';
const { buildApp } = await import('../src/app.js');
const { config } = await import('../src/config.js');
const { createRuntime } = await import('../src/runtime.js');

const fake = process.argv.includes('--fake');
const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subagent-live-'));
const runtime = createRuntime({
  dataDir,
  log: (m) => console.log(`  [agent] ${m}`),
  consoleUrl: 'http://127.0.0.1:4941',
  ...(fake ? { claudeExe: process.execPath, exePrefixArgs: [path.join(here, '..', 'test', 'fake-claude.mjs')], stopGraceMs: 500 } : {}),
});
const app = await buildApp({ manager: runtime.manager, console: runtime.console, hub: runtime.hub, sprites: runtime.sprites, auth: { apiPort: 4941, webPort: 5941 } });
await app.listen({ host: config.host, port: 4941 });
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
const task = 'What is 17 + 25? Reply with just the number.';
const ask =
  `Use your spawn tool exactly once: spawn a subagent named "adder" with the task: ${task} ` +
  'Then end your turn and wait. When its result arrives, tell me the number in one short sentence.';
try {
  if (fake) {
    m.sendMessage(parent, 'hello');
    console.log(runtime.console.spawn(parent, { name: 'adder', task: 'hello again' }));
  } else {
    m.sendMessage(parent, ask);
  }
  await until('the subagent exists', () => m.listAgents().some((a) => a.config.spawnedBy === parent), 120_000);
  const sub = m.listAgents().find((a) => a.config.spawnedBy === parent)!;
  console.log(`subagent: ${sub.config.name} (${sub.config.model}, effort ${sub.config.effort}, sprite ${sub.config.sprite})`);
  await until('the subagent is finished', () => m.getAgent(sub.config.id).finished != null);
  await until('the parent answered the result', () => texts(parent, 'user_message').some((t) => t.startsWith('[result from ')) && m.getAgent(parent).status.state === 'waiting');

  const s = m.getAgent(sub.config.id);
  console.log('--- subagent');
  console.log('state:', s.status.state, '| tokens:', s.finished!.tokens, '| duration ms:', s.finished!.durationMs);
  console.log('first message:', JSON.stringify(texts(sub.config.id, 'user_message')[0]));
  console.log('final text:', JSON.stringify(texts(sub.config.id, 'assistant_text').at(-1)));
  console.log('report:', JSON.stringify(s.finished!.report));
  const args = m.inspect(sub.config.id).launch?.args ?? [];
  console.log('has --mcp-config:', args.includes('--mcp-config'), '| has --strict-mcp-config:', args.includes('--strict-mcp-config'));
  const logDir = path.join(dataDir, 'logs', sub.config.id);
  for (const f of fs.readdirSync(logDir).filter((x) => x.endsWith('.jsonl'))) {
    const init = fs.readFileSync(path.join(logDir, f), 'utf8').split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((e) => e?.type === 'system' && e?.subtype === 'init');
    console.log('subagent init: mcp_servers =', JSON.stringify(init?.mcp_servers), '| tools =', JSON.stringify(init?.tools));
  }
  console.log('--- parent');
  console.log('user messages:', JSON.stringify(texts(parent, 'user_message').map((t) => t.slice(0, 120))));
  console.log('assistant texts:', JSON.stringify(texts(parent, 'assistant_text')));
  console.log('tool calls:', JSON.stringify(items(parent).flatMap((i) => (i.kind === 'tool_call' ? [i.name] : []))));
  console.log('parent state:', m.getAgent(parent).status.state, '| finished:', m.getAgent(parent).finished != null, '| tokens:', m.getAgent(parent).status.tokensUsedTotal);
  console.log('timeline:', JSON.stringify(m.timeline(parent, 20).map((e) => `${e.kind}: ${e.text}`)));
} finally {
  await app.close();
  runtime.store.close();
  if (fake || process.env.KEEP_DATA !== '1') fs.rmSync(dataDir, { recursive: true, force: true });
}
