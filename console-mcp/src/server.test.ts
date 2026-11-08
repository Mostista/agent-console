import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { APPROVE_TOOL, BOARD_TOOL, TOOLS, WORKER_BOARD_TOOL, WORKER_REQUEST_TOOL, createServer, listedTools, spawnTool, type ConsoleMcpOptions } from './server.js';

interface Seen {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: unknown;
}

/** A stand-in for the console server: records requests, answers from `handler`. */
async function fakeConsole(handler: (seen: Seen, n: number) => { status?: number; json: unknown }) {
  const seen: Seen[] = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const entry: Seen = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: raw ? JSON.parse(raw) : undefined };
      seen.push(entry);
      const out = handler(entry, seen.length);
      res.writeHead(out.status ?? 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out.json));
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return { seen, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, close: () => new Promise<void>((r) => srv.close(() => r())) };
}

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((c) => c()));
});

async function connect(baseUrl: string, extra: Partial<ConsoleMcpOptions> = {}) {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const server = createServer({ agentId: 'agent-1', baseUrl, token: 'tok-1', ...extra });
  const client = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  closers.push(async () => {
    await client.close();
    await server.close();
  });
  return client;
}

const textOf = (r: unknown): string => ((r as { content: Array<{ text: string }> }).content[0] as { text: string }).text;

describe('console-mcp tools', () => {
  it('lists the seven agent tools (board first; the milestones alias is gone), plus approve only when asked', async () => {
    const plain = await connect('http://127.0.0.1:1');
    expect((await plain.listTools()).tools.map((t) => t.name)).toEqual(['board', 'request', 'message', 'spawn', 'team', 'handoff_note', 'finish']);
    const withApprove = await connect('http://127.0.0.1:1', { includeApprove: true });
    expect((await withApprove.listTools()).tools.map((t) => t.name)).toEqual(['board', 'request', 'message', 'spawn', 'team', 'handoff_note', 'finish', 'approve']);
  });

  it('a subagent sees only the worker request and board tools (plus approve when asked) and cannot call the others', async () => {
    const c = await fakeConsole(() => ({ json: { text: 'ok 1/2, open: b2 Review' } }));
    closers.push(c.close);
    const plain = await connect(c.url, { subagent: true });
    expect((await plain.listTools()).tools).toEqual([WORKER_REQUEST_TOOL, WORKER_BOARD_TOOL]);
    const withApprove = await connect(c.url, { subagent: true, includeApprove: true });
    expect((await withApprove.listTools()).tools.map((t) => t.name)).toEqual(['request', 'board', 'approve']);
    for (const name of ['spawn', 'team', 'finish', 'milestones', 'message', 'handoff_note']) {
      const res = await plain.callTool({ name, arguments: { name: 'a', task: 't' } });
      expect(res.isError).toBe(true);
    }
    expect(c.seen).toEqual([]); // nothing reached the console server
    expect(textOf(await plain.callTool({ name: 'board', arguments: { update: [{ id: 'b1', status: 'done' }] } }))).toBe('ok 1/2, open: b2 Review');
    expect(c.seen[0]).toMatchObject({ method: 'POST', url: '/api/console/board', body: { update: [{ id: 'b1', status: 'done' }] } });
    expect(WORKER_BOARD_TOOL.description!.length).toBeLessThan(110);
    expect(JSON.stringify(WORKER_BOARD_TOOL).length).toBeLessThan(300); // 120 tokens at 0.4 per character in every worker's context; agent/subagent.test.ts adds it to the worker budget
  });

  it('board takes add, update, drop and order in a flat schema, and posts to its endpoint', async () => {
    const board = TOOLS.find((t) => t.name === 'board')!;
    expect(board).toBe(BOARD_TOOL);
    expect(Object.keys(board.inputSchema.properties as object)).toEqual(['add', 'update', 'drop', 'order']);
    const props = board.inputSchema.properties as Record<string, { type: string; items: { type: string; description?: string } }>;
    expect(props.add).toEqual({ type: 'array', items: { type: 'string' } });
    expect(props.update!.items).toEqual({ type: 'object', description: '{id, status?, owner?: agent name, note?: one line}' });
    expect(board.description).toMatch(/^Your work items\. add: titles any time; update: \{id,status,owner,note\}/);
    expect(JSON.stringify(board).length).toBeLessThan(520);
    const c = await fakeConsole(() => ({ json: { text: 'ok 1/3, 1 blocked: b2 Test (no fixture), open: b3 Ship' } }));
    closers.push(c.close);
    const client = await connect(c.url);
    const args = { add: ['Ship'], update: [{ id: 'b2', status: 'blocked', note: 'no fixture' }] };
    expect(textOf(await client.callTool({ name: 'board', arguments: args }))).toBe('ok 1/3, 1 blocked: b2 Test (no fixture), open: b3 Ship');
    expect(c.seen[0]).toMatchObject({ method: 'POST', url: '/api/console/board', body: args });
  });

  it("a subagent's request posts to the same endpoint as everyone's (the server routes it to the parent)", async () => {
    const c = await fakeConsole(() => ({ json: { text: 'ok 0123456789 sent to boss' } }));
    closers.push(c.close);
    const client = await connect(c.url, { subagent: true, agentId: 'worker-1', token: 'tok-w' });
    const res = await client.callTool({ name: 'request', arguments: { title: 'Which port?', kind: 'question', options: ['4319', '4320'] } });
    expect(textOf(res)).toBe('ok 0123456789 sent to boss');
    expect(c.seen[0]).toMatchObject({ method: 'POST', url: '/api/console/request', body: { title: 'Which port?', kind: 'question', options: ['4319', '4320'] } });
    expect(c.seen[0]!.headers['x-agent-id']).toBe('worker-1');
    expect(c.seen[0]!.headers['x-agent-token']).toBe('tok-w');
  });

  it('the worker request tool allows question and approval only, and stays tiny (docs/autonomy-plan.md T3)', () => {
    expect(WORKER_REQUEST_TOOL.name).toBe('request');
    expect(WORKER_REQUEST_TOOL.inputSchema.required).toEqual(['title', 'kind']);
    expect((WORKER_REQUEST_TOOL.inputSchema.properties as Record<string, { enum?: string[] }>).kind!.enum).toEqual(['question', 'approval']);
    expect(WORKER_REQUEST_TOOL.description).not.toContain('\n');
    expect(WORKER_REQUEST_TOOL.description!.length).toBeLessThan(120);
    // Budget (docs/evals/tokens-d1.md: 732 tokens for 1,850 characters of schemas, about 0.4 per character): under 380 characters is
    // about 150 tokens, so the worker's fixed overhead (note + this tool) stays under the 300 of the brief. agent/subagent.test.ts adds them up.
    expect(JSON.stringify(WORKER_REQUEST_TOOL).length).toBeLessThan(380);
  });

  it('request takes optional options for questions, in one short clause of its description', () => {
    const request = TOOLS.find((t) => t.name === 'request')!;
    expect(request.inputSchema.required).toEqual(['title', 'kind']);
    expect((request.inputSchema.properties as Record<string, unknown>).options).toEqual({ type: 'array', items: { type: 'string' } });
    expect(request.description).toMatch(/options \(kind question only\) for real choices\.$/i);
  });

  it('spawn takes a flat schema with a model enum, and posts to its endpoint', async () => {
    const spawn = TOOLS.find((t) => t.name === 'spawn')!;
    expect(spawn.inputSchema.required).toEqual(['name']);
    expect((spawn.inputSchema.properties as Record<string, { enum?: string[] }>).model!.enum).toEqual(['haiku', 'sonnet']);
    // The brief hint (docs/workers-spec.md) lives in the schema: the full brief, then the follow-up pointer. Cost: a few dozen tokens in every top-level agent's context.
    const task = (spawn.inputSchema.properties as Record<string, { description?: string }>).task!.description!;
    expect(task).toBe(
      'The full brief: goal, folder and files, rules, how to verify, what done looks like, what to report back. The worker keeps working until it is done, then its report arrives as a message; send it follow-ups with `message`.',
    );
    expect(spawn.description).toBe('Start a worker on a full brief.');
    expect(JSON.stringify(spawn).length).toBeLessThan(1080); // 960 before the `kind` description (+~100 chars, so the orchestrator knows what review/tests workers do; cycle 2 block D); 520 before the T-B fields goal/owns/given/done/check/items/kind (+426 chars, about 107 tokens; docs/cycle2-plan.md); was 500 before the optional maxTurns field (about 8 tokens in every orchestrator's context)
    expect((spawn.inputSchema.properties as Record<string, { type?: string }>).maxTurns!.type).toBe('integer');
    expect(spawn.inputSchema.required).not.toContain('maxTurns');
    const c = await fakeConsole(() => ({ json: { text: 'Started a. Its result will arrive as a message "[result from a]".' } }));
    closers.push(c.close);
    const client = await connect(c.url);
    const res = await client.callTool({ name: 'spawn', arguments: { name: 'a', task: 'do it', model: 'sonnet' } });
    expect(textOf(res)).toMatch(/^Started a\./);
    expect(c.seen[0]).toMatchObject({ method: 'POST', url: '/api/console/spawn', body: { name: 'a', task: 'do it', model: 'sonnet' } });
  });

  it('lists the spawn `kind` field only for the kinds that are on, so no orchestrator asks for a refused kind (cycle 3 block A)', async () => {
    type Props = Record<string, { enum?: string[]; description?: string }>;
    // Default (reviewWorkers and testWriter off): no `kind` at all, the other fields untouched.
    const off = spawnTool().inputSchema.properties as Props;
    expect(off.kind).toBeUndefined();
    expect(Object.keys(off)).toEqual(['name', 'task', 'model', 'maxTurns', 'goal', 'owns', 'given', 'done', 'check', 'items']);
    // One kind on: build plus that kind, and a description of only that kind.
    const review = spawnTool(['review']).inputSchema.properties as Props;
    expect(review.kind!.enum).toEqual(['build', 'review']);
    expect(review.kind!.description).toBe('review: read-only, answers PASS or FIX');
    const tests = spawnTool(['tests']).inputSchema.properties as Props;
    expect(tests.kind!.enum).toEqual(['build', 'tests']);
    expect(tests.kind!.description).not.toContain('review');
    // Both on: the full field, as TOOLS has it.
    expect(spawnTool(['tests', 'review']).inputSchema).toEqual(TOOLS.find((t) => t.name === 'spawn')!.inputSchema);
    // The listing an agent gets follows the option; a worker's listing has no spawn at all.
    const listed = listedTools({ kinds: ['review'] }).find((t) => t.name === 'spawn')!;
    expect((listed.inputSchema.properties as Props).kind!.enum).toEqual(['build', 'review']);
    expect((listedTools({}).find((t) => t.name === 'spawn')!.inputSchema.properties as Props).kind).toBeUndefined();
    expect(listedTools({ subagent: true, kinds: ['review'] }).map((t) => t.name)).toEqual(['request', 'board']);
    const c = await fakeConsole(() => ({ json: { text: 'ok' } }));
    closers.push(c.close);
    const client = await connect(c.url, { kinds: ['tests'] });
    const spawn = (await client.listTools()).tools.find((t) => t.name === 'spawn')!;
    expect((spawn.inputSchema.properties as Props).kind!.enum).toEqual(['build', 'tests']);
  });

  it('the milestones tool is gone from the listing and from the server (the old route stays on the console server)', async () => {
    expect(TOOLS.find((t) => t.name === 'milestones')).toBeUndefined();
    const c = await fakeConsole(() => ({ json: { text: 'ok' } }));
    closers.push(c.close);
    const client = await connect(c.url);
    const res = await client.callTool({ name: 'milestones', arguments: { done: [2] } });
    expect(res.isError).toBe(true);
    expect(c.seen).toEqual([]);
  });

  it('team takes an optional retire list of names, a small schema, and posts it to its endpoint', async () => {
    const team = TOOLS.find((t) => t.name === 'team')!;
    expect(team.inputSchema).toEqual({
      type: 'object',
      properties: { retire: { type: 'array', items: { type: 'string' } }, shapes: { type: 'boolean', description: 'return the three team shapes' } },
    });
    expect(team.inputSchema).not.toHaveProperty('required');
    expect(team.description).toBe('Your workers: state, tokens, time. retire: names whose piece is done (their last report becomes their outcome). Message a retired worker to revive it.');
    expect(JSON.stringify(team).length).toBeLessThan(400);
    const c = await fakeConsole(() => ({ json: { text: 'scout: working, 0 reports, 1.2k tokens, 9s' } }));
    closers.push(c.close);
    const client = await connect(c.url);
    expect(textOf(await client.callTool({ name: 'team', arguments: {} }))).toBe('scout: working, 0 reports, 1.2k tokens, 9s');
    expect(c.seen[0]).toMatchObject({ method: 'POST', url: '/api/console/team' });
    await client.callTool({ name: 'team', arguments: { retire: ['scout', 'ui'] } });
    expect(c.seen[1]).toMatchObject({ method: 'POST', url: '/api/console/team', body: { retire: ['scout', 'ui'] } });
    await client.callTool({ name: 'team', arguments: { shapes: true } });
    expect(c.seen[2]).toMatchObject({ method: 'POST', url: '/api/console/team', body: { shapes: true } });
  });

  it('keeps the tool listing small: one-line descriptions, flat schemas', () => {
    for (const t of [...TOOLS, APPROVE_TOOL]) {
      expect(t.description).not.toContain('\n');
      expect(t.description!.length).toBeLessThan(160); // was 150, 120 before the milestones clause; `team` with retire is 152
      for (const p of Object.values((t.inputSchema.properties ?? {}) as Record<string, { properties?: unknown }>)) expect(p.properties).toBeUndefined();
    }
    // Rough budget guard (about 4 characters per token): the seven agent tools stay under 600 tokens of JSON (was 515 for seven, 425 for six, 330 for five, before `spawn`).
    // `board` replaced the `milestones` alias (docs/efficiency-plan.md, decision 5); `team` gained `retire`.
    expect(JSON.stringify(TOOLS).length).toBeLessThan(3000); // 2850 before the `kind` description; 2400 before the T-B spawn fields; was 2500 with the alias; 2050 before `board`; 1700 before the spawn brief hint
    // `finish` is the cheapest tool there is: it is in every agent's context on every request.
    const finish = TOOLS.find((t) => t.name === 'finish')!;
    // (was 230; the outcome's "1-2 short sentences" hint adds about 37 characters, round 5: 3 Sonnet runs sent unparseable JSON for a long outcome.)
    expect(JSON.stringify(finish).length).toBeLessThan(265);
    expect((finish.inputSchema.properties as Record<string, { description?: string }>).outcome!.description).toBe('1-2 short sentences');
  });

  it('sends each call to its endpoint with the agent id and token, and returns the short reply', async () => {
    const c = await fakeConsole(() => ({ json: { text: 'ok 2/5' } }));
    closers.push(c.close);
    const client = await connect(c.url);
    const res = await client.callTool({ name: 'board', arguments: { add: ['a'] } });
    expect(textOf(res)).toBe('ok 2/5');
    expect(c.seen[0]).toMatchObject({ method: 'POST', url: '/api/console/board', body: { add: ['a'] } });
    expect(c.seen[0]!.headers['x-agent-id']).toBe('agent-1');
    expect(c.seen[0]!.headers['x-agent-token']).toBe('tok-1');

    await client.callTool({ name: 'handoff_note', arguments: { text: 'n' } });
    expect(c.seen[1]!.url).toBe('/api/console/handoff-note');
    await client.callTool({ name: 'message', arguments: { to: 'x', text: 'hi' } });
    expect(c.seen[2]).toMatchObject({ url: '/api/console/message', body: { to: 'x', text: 'hi' } });
    await client.callTool({ name: 'request', arguments: { title: 't', kind: 'question' } });
    expect(c.seen[3]!.url).toBe('/api/console/request');
    await client.callTool({ name: 'finish', arguments: { outcome: 'Did it', decisions: ['a'] } });
    expect(c.seen[4]).toMatchObject({ method: 'POST', url: '/api/console/finish', body: { outcome: 'Did it', decisions: ['a'] } });
  });

  it('reports a rejected token or unknown tool as a short error', async () => {
    const c = await fakeConsole(() => ({ status: 401, json: { error: { code: 'unauthorized', message: 'bad' } } }));
    closers.push(c.close);
    const client = await connect(c.url);
    const res = await client.callTool({ name: 'message', arguments: { to: 'x', text: 'y' } });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toBe('error: console server said 401');
    const unknown = await client.callTool({ name: 'approve', arguments: {} });
    expect(unknown.isError).toBe(true);
  });

  it('approve opens the card, long-polls until the user answers, and returns the allow/deny JSON', async () => {
    const answer = { behavior: 'allow', updatedInput: { command: 'ls' } };
    const c = await fakeConsole((seen, n) => {
      if (seen.method === 'POST') return { json: { id: 'abc' } };
      return { json: n < 4 ? { done: false } : { done: true, result: answer } };
    });
    closers.push(c.close);
    const client = await connect(c.url, { includeApprove: true, approveWaitMs: 5 });
    const res = await client.callTool({ name: 'approve', arguments: { tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'tu1' } });
    expect(JSON.parse(textOf(res))).toEqual(answer);
    expect(c.seen[0]).toMatchObject({ method: 'POST', url: '/api/console/approve', body: { tool_name: 'Bash' } });
    expect(c.seen.slice(1).map((s) => s.url)).toEqual(Array(3).fill('/api/console/approve/abc?waitMs=5'));
  });

  it('approve denies when the console cannot be reached', async () => {
    const client = await connect('http://127.0.0.1:1', { includeApprove: true });
    const res = await client.callTool({ name: 'approve', arguments: { tool_name: 'Bash', input: {} } });
    expect(JSON.parse(textOf(res))).toMatchObject({ behavior: 'deny' });
  });
});
