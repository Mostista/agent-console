/**
 * Plumbing check for the simulated user, with NO live agents: starts the isolated server on the FAKE CLI, creates one fake
 * agent, plays the agent's side of the console API with its own token (a question, a plain approval, two permission prompts)
 * and lets the SimulatedUser answer them over the real inbox routes while watching /ws. Then checks the server's state and
 * that the answers reached the agent as "[console]" messages.
 *
 *   npm run eval:smoke
 *
 * Uses EVAL_SERVER_PORT / EVAL_WEB_PORT (default 4950 / 4951), never 4318 / 5173.
 * The question is answered with accept (no `answer` text) because the server this was written against does not yet take
 * `answer`; the answer body itself is unit-tested (user.test.ts) and needs the live run.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { InboxItem, ResolveInboxRequest } from '@console/shared';
import { REPO_ROOT, startServer } from './server.js';
import { SimulatedUser, type UserScript } from './user.js';

const port = Number(process.env.EVAL_SERVER_PORT ?? 4950);
const webPort = Number(process.env.EVAL_WEB_PORT ?? 4951);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

async function main(): Promise<void> {
  const root = path.join(REPO_ROOT, 'evals', '.runs', `smoke-${Date.now()}`);
  const dataDir = path.join(root, 'data');
  const work = path.join(root, 'work');
  fs.mkdirSync(work, { recursive: true });
  const server = await startServer({ dataDir, port, webPort, logFile: path.join(root, 'server.log'), fake: true });
  const { client } = server;
  try {
    await client.connect();
    await client.api('PATCH', '/api/settings', { permissionMode: 'manual', maxConcurrentAgents: 4 });
    const agent = await client.createAgent({ name: 'smoke-agent', role: 'orchestrator', mode: 'lean' });
    const id = agent.config.id;
    client.agents.set(id, agent);
    await client.setCwd(id, work);
    await client.send(id, 'hello');
    for (let i = 0; i < 40; i++) {
      await client.refresh();
      const a = client.agents.get(id);
      if (a && a.status.tokensUsedTotal > 0 && a.status.state !== 'working') break;
      await sleep(250);
    }

    // The agent's side of the console API.
    const mcp = JSON.parse(fs.readFileSync(path.join(dataDir, 'agents', id, 'mcp.json'), 'utf8')) as { mcpServers: { console: { env: { AGENT_TOKEN: string } } } };
    const headers = { 'content-type': 'application/json', 'x-agent-id': id, 'x-agent-token': mcp.mcpServers.console.env.AGENT_TOKEN };
    const post = async (route: string, body: unknown): Promise<unknown> => (await fetch(`${client.base}${route}`, { method: 'POST', headers, body: JSON.stringify(body) })).json();
    const poll = async (approvalId: string): Promise<unknown> => {
      for (let i = 0; i < 20; i++) {
        const r = (await (await fetch(`${client.base}/api/console/approve/${approvalId}?waitMs=2000`, { headers })).json()) as { done: boolean; result?: unknown };
        if (r.done) return r.result;
      }
      return null;
    };
    await post('/api/console/request', { title: 'Which colour scheme should the site use?', kind: 'question', options: ['warm', 'cool', 'mono'], detail: 'for the landing page' });
    await post('/api/console/request', { title: 'May I overwrite index.html?', kind: 'approval' });
    const okPrompt = (await post('/api/console/approve', { tool_name: 'Bash', input: { command: 'node --check app.js' } })) as { id: string };
    const denyPrompt = (await post('/api/console/approve', { tool_name: 'Bash', input: { command: 'rm scratch.tmp' } })) as { id: string };
    const allowed = poll(okPrompt.id);
    const denied = poll(denyPrompt.id);

    // The simulated user, fed from /ws like the real run loop does.
    const script: UserScript = {
      delaySec: 1,
      rules: [
        { name: 'question: accept', when: { kind: 'question' }, reply: { do: 'accept' }, comment: 'go with warm' },
        { name: 'overwrite: veto', when: { kind: 'approval', blocking: false }, reply: { do: 'veto' }, comment: 'No, keep it.' },
        // A permission card's title is the tool name ("Bash"); the command is in its detail, so match the whole text.
        { name: 'deny scratch', when: { blocking: true, text: /scratch\.tmp/, textIn: 'all' }, reply: { do: 'deny' }, comment: 'keep scratch.tmp' },
      ],
      messages: [{ name: 'step in', text: 'Also, please make all the buttons rounded.', when: { event: 'start', delaySec: 2 } }],
    };
    const resolves: ResolveInboxRequest[] = [];
    const user = new SimulatedUser(
      script,
      {
        resolve: (itemId, body) => {
          resolves.push(body);
          return client.resolveInbox(itemId, body);
        },
        send: (agentId, text) => client.send(agentId, text),
      },
      { primaryId: id, inScope: (a) => a === id },
    );
    const t0 = Date.now();
    while ((user.busy || user.log.length < 5) && Date.now() - t0 < 40_000) {
      for (const item of client.inboxOf(new Set([id]))) user.observe(item);
      await user.tick({ spawn: false, milestones: false, files: false });
      await sleep(300);
    }
    const [allowResult, denyResult] = await Promise.all([allowed, denied]);
    await sleep(1500);

    check('the user made 5 calls (4 resolves and 1 chat message)', user.log.length === 5, `${user.log.length}: ${user.log.map((a) => `${a.type}:${a.decision ?? 'msg'}`).join(', ')}`);
    check('none of the calls failed', user.log.every((a) => !a.error), user.log.filter((a) => a.error).map((a) => a.error).join(' | '));
    await client.refreshInbox();
    const items = client.inboxOf(new Set([id]));
    const by = (re: RegExp): InboxItem | undefined => items.find((i) => re.test(`${i.title} ${i.detail ?? ''}`));
    check('the question is accepted', by(/colour scheme/)?.status === 'accepted');
    check('the approval request is vetoed', by(/overwrite/)?.status === 'vetoed');
    check('the harmless prompt is approved', by(/node --check/)?.status === 'approved');
    check('the scratch.tmp prompt is denied', by(/scratch\.tmp/)?.status === 'denied');
    check('the agent got "allow" for the harmless prompt', (allowResult as { behavior?: string } | null)?.behavior === 'allow');
    check('the agent got "deny" for scratch.tmp', (denyResult as { behavior?: string } | null)?.behavior === 'deny');
    const transcript = await client.transcript(id);
    const said = transcript.filter((t) => t.kind === 'user_message').map((t) => (t.kind === 'user_message' ? t.text : ''));
    check('the question answer reached the agent as a [console] message', said.some((t) => /^\[console\] Your (question|request) "Which colour scheme/.test(t)), said.filter((t) => t.startsWith('[console]')).join(' || '));
    check('the veto reached the agent', said.some((t) => /^\[console\] Your (question|request) "May I overwrite index\.html\?".*VETOED/.test(t)));
    check('the scripted chat message reached the agent', said.includes('Also, please make all the buttons rounded.'));
    check('the log records latencies and timestamps', user.log.every((a) => Date.parse(a.at) > 0 && a.sec >= 0) && user.log.filter((a) => a.type === 'resolve').every((a) => a.latencySec !== undefined));
    check('every resolve body had the right shape', resolves.every((b) => ['accept', 'veto', 'approve', 'deny'].includes(b.decision)), JSON.stringify(resolves));
    fs.writeFileSync(path.join(root, 'user-log.json'), JSON.stringify(user.log, null, 2));
    console.log(`\nlog: ${path.join(root, 'user-log.json')}`);
  } finally {
    await server.stop();
  }
  if (failures.length > 0) {
    console.error(`\n${failures.length} check(s) failed: ${failures.join('; ')}`);
    process.exit(1);
  }
  console.log('\nall plumbing checks passed');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
});
