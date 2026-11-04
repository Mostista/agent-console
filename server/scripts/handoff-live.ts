/**
 * Live check of the threshold handoff (docs/autonomy-plan.md T4): one agent with a very low handoff threshold is asked for its note at
 * its first turn end, writes it, and continues as gen 2 on a new session with the note as its first message. Runs the server in-process on
 * loopback port 4992 (web 4993) with a throwaway data dir; never the dev server.
 *
 *   npx tsx server/scripts/handoff-live.ts          real claude-haiku-5-5 (2 processes, 3 short turns): the agent writes the note itself
 *   npx tsx server/scripts/handoff-live.ts --fake   fake CLI: the note is saved through the console service while the ask is answered
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.CONSOLE_PORT = '4992';
process.env.CONSOLE_WEB_PORT = '4993';
process.env.LOG_LEVEL = 'silent';
const { buildApp } = await import('../src/app.js');
const { config } = await import('../src/config.js');
const { createRuntime } = await import('../src/runtime.js');

const fake = process.argv.includes('--fake');
const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handoff-live-'));
const runtime = createRuntime({
  dataDir,
  log: (m) => console.log(`  [agent] ${m}`),
  consoleUrl: 'http://127.0.0.1:4992',
  ...(fake ? { claudeExe: process.execPath, exePrefixArgs: [path.join(here, '..', 'test', 'fake-claude.mjs')], stopGraceMs: 500 } : {}),
});
const app = await buildApp({ manager: runtime.manager, console: runtime.console, hub: runtime.hub, sprites: runtime.sprites, auth: { apiPort: 4992, webPort: 4993 } });
await app.listen({ host: config.host, port: 4992 });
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
const asked = (id: string) => texts(id, 'user_message').some((t) => t.startsWith('[console] Your context is'));

// The first real turn of a Haiku agent sits around 8-10k of context (system prompt, tools, the console note), so 2k is past at once.
const id = m.createAgent({ name: 'writer', role: 'worker', model: 'claude-haiku-5-5', effort: 'low', handoffThreshold: fake ? 1000 : 2000 }).config.id;
try {
  m.sendMessage(id, fake ? 'hello' : 'Reply with the single word "ready" and nothing else.');
  await until('the handoff ask', () => asked(id), 120_000);
  console.log('asked for the note; state:', m.getAgent(id).status.state, '| context:', m.getAgent(id).status.contextTokens);
  if (fake) console.log('handoff_note:', runtime.console.handoffNote(id, 'Goal: say ready. Done: said it. Next: wait for the user.'));
  await until('gen 2 idle', () => m.getAgent(id).status.generation === 2 && m.getAgent(id).status.state === 'waiting', 180_000);
  const s = m.getAgent(id);
  console.log('--- after the handoff');
  console.log('gen:', s.status.generation, '| session:', s.status.sessionId, '| context now:', s.status.contextTokens, '| this gen:', s.status.tokensThisGen, '| total:', s.status.tokensUsedTotal);
  console.log('sessions:', JSON.stringify(runtime.store.listSessions(id).map((x) => ({ gen: x.gen, reason: x.reason, context: x.contextTokens }))));
  console.log('chain:', JSON.stringify(m.generations(id).map((g) => ({ gen: g.gen, reason: g.reason, ended: g.endedAt !== null, context: g.contextTokens }))));
  console.log('user messages:', JSON.stringify(texts(id, 'user_message').map((t) => t.slice(0, 140))));
  console.log('assistant texts:', JSON.stringify(texts(id, 'assistant_text').map((t) => t.slice(0, 140))));
  console.log('tool calls:', JSON.stringify(items(id).flatMap((i) => (i.kind === 'tool_call' ? [i.name] : []))));
  console.log('status lines:', JSON.stringify(items(id).flatMap((i) => (i.kind === 'status' ? [`${i.status}${i.detail ? ` (${i.detail})` : ''}`] : []))));
  console.log('timeline:', JSON.stringify(m.timeline(id, 30).map((e) => `${e.kind}: ${e.text}`)));
  const args = m.inspect(id).launch?.args ?? [];
  console.log('gen 2 launch: --session-id', args[args.indexOf('--session-id') + 1], '| --resume:', args.includes('--resume'));
  // One more turn: gen 2 keeps going on its own session (and, with the fake, is asked again only at this later turn end).
  m.sendMessage(id, fake ? 'more' : 'Reply with the single word "still" and nothing else.');
  await until('the second turn of gen 2', () => texts(id, 'assistant_text').length >= 4, 120_000);
  console.log('gen after one more turn:', m.getAgent(id).status.generation, '| last reply:', JSON.stringify(texts(id, 'assistant_text').at(-1)?.slice(0, 80)));
} finally {
  await app.close();
  await runtime.manager.shutdown();
  runtime.store.close();
  if (fake || process.env.KEEP_DATA !== '1') fs.rmSync(dataDir, { recursive: true, force: true });
}
