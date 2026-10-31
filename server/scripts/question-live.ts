/**
 * Live check (1 REAL claude-haiku-5-5 run per call) of the round-2 fixes: the `milestones` tool with `completed: n`, and chat questions
 * becoming inbox cards. Runs the server in-process on loopback port 4942 with a throwaway data dir; never the dev server.
 *
 *   npx tsx server/scripts/question-live.ts                 the default protocol note (the agent should use `request` itself)
 *   npx tsx server/scripts/question-live.ts --minimal-note  a note with no guidance on asking: the agent asks in plain chat, so the
 *                                                           console must turn its question into a card
 *   npx tsx server/scripts/question-live.ts --imperative    minimal note again, but the prompt makes the agent end with an imperative ask and no "?"
 *                                                           ("Please send me the shop name."): the console must still make a card
 *   npx tsx server/scripts/question-live.ts --fake          fake CLI: checks this script's own plumbing
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.CONSOLE_PORT = '4942';
process.env.CONSOLE_WEB_PORT = '5942';
process.env.LOG_LEVEL = 'silent';
const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'question-live-'));
if (process.argv.includes('--minimal-note') || process.argv.includes('--imperative')) {
  const file = path.join(dataDir, 'minimal-note.txt');
  fs.writeFileSync(file, 'Console tools: `milestones` sets 3-5 milestones for the work itself; `completed: n` = how many are finished, counting from the first.');
  process.env.CONSOLE_PROTOCOL_VARIANT_FILE = file;
}
const { buildApp } = await import('../src/app.js');
const { config } = await import('../src/config.js');
const { createRuntime } = await import('../src/runtime.js');

const fake = process.argv.includes('--fake');
const runtime = createRuntime({
  dataDir,
  log: (m) => console.log(`  [agent] ${m}`),
  consoleUrl: 'http://127.0.0.1:4942',
  ...(fake ? { claudeExe: process.execPath, exePrefixArgs: [path.join(here, '..', 'test', 'fake-claude.mjs')], stopGraceMs: 500 } : {}),
});
const app = await buildApp({ manager: runtime.manager, console: runtime.console, hub: runtime.hub, sprites: runtime.sprites, auth: { apiPort: 4942, webPort: 5942 } });
await app.listen({ host: config.host, port: 4942 });
const m = runtime.manager;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, cond: () => boolean, ms = 180_000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for: ${what}`);
    await sleep(250);
  }
}
const items = (id: string) => m.transcript(id, 0, 1000).items;
const texts = (id: string, kind: 'user_message' | 'assistant_text') => items(id).flatMap((i) => (i.kind === kind ? [i.text] : []));

const agent = m.createAgent({ name: 'builder', role: 'worker', model: 'claude-haiku-5-5', effort: 'low' }).config.id;
const imperative = process.argv.includes('--imperative');
const prompt = imperative
  ? 'I want a one-page site for my bakery. You do not know the shop name or the logo yet. Do not build anything and do not guess. ' +
    'Ask me for them in plain chat, as one short request that is a statement, not a question: for example "Please send me the shop name and your logo." Do not use a question mark anywhere in your message.'
  : 'I want a one-page site for my bakery. First use your milestones tool to set three milestones (Plan, Build, Check) and record that Plan is finished. ' +
  'Then ask me which colour scheme to use: warm, cool or monochrome. Do not build anything until I answer.';
try {
  m.sendMessage(agent, fake ? 'ask' : prompt);
  await until('the agent finished its first turn', () => m.getAgent(agent).status.state === 'waiting');
  await sleep(500);
  const inbox = runtime.console.list({});
  console.log('--- milestones:', JSON.stringify(m.getAgent(agent).status.milestones));
  console.log('--- tool calls:', JSON.stringify(items(agent).flatMap((i) => (i.kind === 'tool_call' ? [`${i.name} ${JSON.stringify(i.input).slice(0, 160)}`] : []))));
  console.log('--- last assistant text:', JSON.stringify(texts(agent, 'assistant_text').at(-1)));
  console.log('--- inbox items:', JSON.stringify(inbox.map((i) => ({ kind: i.kind, source: i.source ?? null, title: i.title, detail: i.detail, options: i.options, status: i.status }))));
  const card = inbox.find((i) => i.kind === 'question');
  if (card) {
    const answer = card.options?.[0] ?? (imperative ? 'Sunrise Bakery, no logo yet' : 'warm');
    runtime.console.resolve(card.id, 'accept', null, answer);
    console.log(`--- answered the card with: ${answer}`);
    await until('the agent replied to the answer', () => m.getAgent(agent).status.state === 'working');
    await until('the agent is idle again', () => m.getAgent(agent).status.state === 'waiting');
    console.log('--- user messages the agent saw:', JSON.stringify(texts(agent, 'user_message').map((t) => t.slice(0, 160))));
    console.log('--- its reply:', JSON.stringify(texts(agent, 'assistant_text').at(-1)?.slice(0, 300)));
  }
  console.log('--- tokens:', m.getAgent(agent).status.tokensUsedTotal);
} finally {
  await app.close();
  runtime.store.close();
  if (fake || process.env.KEEP_DATA !== '1') fs.rmSync(dataDir, { recursive: true, force: true });
}
