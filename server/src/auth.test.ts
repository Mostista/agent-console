import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { USER_SECRET_HEADER, type ApiErrorBody, type SessionResponse } from '@console/shared';
import { makeRuntime, type TestRuntime } from '../test/helpers.js';
import { buildApp } from './app.js';

const SECRET = 's3cret-for-tests';
const API = '127.0.0.1:4318';
const WEB = '127.0.0.1:5173';

const runtimes: TestRuntime[] = [];
const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close().catch(() => undefined)));
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

async function setup() {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  const agent = rt.manager.createAgent({ name: 'worker', model: 'claude-haiku-5-5' });
  const app = await buildApp({
    manager: rt.manager,
    console: rt.console,
    hub: rt.hub,
    sprites: rt.sprites,
    auth: { secret: SECRET, apiPort: 4318, webPort: 5173 },
  });
  apps.push(app);
  await app.ready();
  const id = agent.config.id;
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, headers: Record<string, string> = {}, payload?: unknown) =>
    app.inject({ method, url, headers: { host: API, ...headers }, payload: payload as object });
  return { rt, app, id, call };
}

describe('user-side API auth', () => {
  it('rejects every change without the UI secret, or with a wrong one', async () => {
    const { id, call } = await setup();
    const changes: Array<['POST' | 'PATCH' | 'DELETE', string, unknown]> = [
      ['POST', '/api/agents', { name: 'n2' }],
      ['PATCH', `/api/agents/${id}`, { name: 'renamed' }],
      ['POST', `/api/agents/${id}/messages`, { text: 'hi' }],
      ['POST', `/api/agents/${id}/stop`, undefined],
      ['POST', '/api/agents/pause-all', undefined],
      ['POST', '/api/agents/resume', undefined],
      ['POST', '/api/inbox/abc/resolve', { decision: 'accept' }],
      ['POST', '/api/inbox/abc/retry-delivery', undefined],
      ['PATCH', '/api/settings', { maxConcurrentAgents: 2 }],
      // right-click menu routes (routes/agent-actions.ts)
      ['POST', '/api/agents/batch', { action: 'delete', ids: [id] }],
      ['POST', `/api/agents/${id}/pause`, undefined],
      ['POST', `/api/agents/${id}/resume`, undefined],
      ['POST', `/api/agents/${id}/fresh-session`, undefined],
      ['POST', `/api/agents/${id}/duplicate`, undefined],
      ['POST', `/api/agents/${id}/cwd`, { path: null }],
      ['POST', `/api/agents/${id}/talk`, { targetId: id, topic: 'x' }],
      ['POST', `/api/agents/${id}/team-message`, { text: 'x' }],
      ['POST', `/api/agents/${id}/status-request`, undefined],
      ['POST', '/api/cwd/check', { path: 'C:/tmp' }],
      ['POST', '/api/workspace/all', { path: 'C:/tmp' }],
      ['DELETE', `/api/agents/${id}`, undefined],
    ];
    for (const [method, url, payload] of changes) {
      const none = await call(method, url, {}, payload);
      expect(none.statusCode, `${method} ${url} without secret`).toBe(401);
      expect((none.json() as ApiErrorBody).error.code).toBe('bad_secret');
      const wrong = await call(method, url, { [USER_SECRET_HEADER]: 'nope' }, payload);
      expect(wrong.statusCode, `${method} ${url} with a wrong secret`).toBe(401);
    }
    expect((await call('GET', '/api/agents')).json()).toHaveLength(1); // nothing was created, renamed, paused or deleted
    expect((await call('GET', '/api/agents')).json()).toMatchObject([{ config: { name: 'worker' }, status: { paused: false } }]);
    expect((await call('GET', '/api/agents')).json()).toMatchObject([{ config: { name: 'worker' } }]);
  });

  it('accepts changes with the secret, and reads need none', async () => {
    const { call } = await setup();
    const ok = await call('POST', '/api/agents', { [USER_SECRET_HEADER]: SECRET }, { name: 'n2' });
    expect(ok.statusCode).toBe(201);
    expect((await call('GET', '/api/agents')).statusCode).toBe(200);
    expect((await call('GET', '/api/settings')).statusCode).toBe(200);
  });

  it("does not accept an agent's console token as a user credential", async () => {
    const { rt, id, call } = await setup();
    const agentHeaders = { 'x-agent-id': id, 'x-agent-token': rt.console.tokenFor(id) };
    expect((await call('POST', '/api/agents', agentHeaders, { name: 'sneaky' })).statusCode).toBe(401);
    expect((await call('PATCH', '/api/settings', agentHeaders, { permissionMode: 'bypassPermissions' })).statusCode).toBe(401);
    expect((await call('POST', `/api/agents/${id}/messages`, agentHeaders, { text: 'x' })).statusCode).toBe(401);
    expect((await call('POST', '/api/inbox/abc/resolve', agentHeaders, { decision: 'approve' })).statusCode).toBe(401);
    // and the UI secret is no agent credential either
    expect((await call('POST', '/api/console/milestones', { [USER_SECRET_HEADER]: SECRET }, { set: ['a', 'b', 'c'] })).statusCode).toBe(401);
    // the agent token still does its own job, without any UI secret
    expect((await call('POST', '/api/console/milestones', agentHeaders, { set: ['a', 'b', 'c'] })).statusCode).toBe(200);
  });

  it("rejects requests from another web page's origin, even with the secret", async () => {
    const { call, id } = await setup();
    const withSecret = { [USER_SECRET_HEADER]: SECRET };
    for (const origin of ['http://evil.example', 'null', 'http://127.0.0.1:9999', 'http://localhost:4318']) {
      const post = await call('POST', '/api/agents', { ...withSecret, origin }, { name: `o-${origin.length}` });
      expect(post.statusCode, origin).toBe(403);
      expect((post.json() as ApiErrorBody).error.code).toBe('bad_origin');
      expect((await call('POST', `/api/agents/${id}/pause`, { ...withSecret, origin })).statusCode, `pause from ${origin}`).toBe(403);
      expect((await call('DELETE', `/api/agents/${id}`, { ...withSecret, origin })).statusCode, `delete from ${origin}`).toBe(403);
      expect((await call('GET', '/api/agents', { origin })).statusCode, `GET from ${origin}`).toBe(403);
    }
    expect((await call('POST', '/api/agents', { ...withSecret, origin: `http://${WEB}` }, { name: 'fine' })).statusCode).toBe(201);
    expect((await call('POST', '/api/agents', { ...withSecret, origin: 'http://localhost:5173' }, { name: 'fine2' })).statusCode).toBe(201);
  });

  it('rejects requests addressed to a host other than localhost (DNS rebinding)', async () => {
    const { call } = await setup();
    for (const host of ['evil.example:4318', 'evil.example', '127.0.0.1:9999', '192.168.1.5:4318']) {
      expect((await call('GET', '/api/agents', { host })).statusCode, host).toBe(403);
    }
    expect((await call('GET', '/api/agents', { host: 'localhost:4318' })).statusCode).toBe(200);
    expect((await call('GET', '/api/agents', { host: WEB })).statusCode).toBe(200); // through the Vite proxy
  });

  it('serves the session secret only to the web app', async () => {
    const { call } = await setup();
    const fromWeb = await call('GET', '/api/session', { host: WEB });
    expect(fromWeb.statusCode).toBe(200);
    expect((fromWeb.json() as SessionResponse).secret).toBe(SECRET);
    expect(fromWeb.headers['cache-control']).toBe('no-store');
    expect((await call('GET', '/api/session', { host: 'localhost:5173', 'sec-fetch-site': 'same-origin' })).statusCode).toBe(200);
    expect((await call('GET', '/api/session', { host: WEB, origin: `http://${WEB}` })).statusCode).toBe(200);

    // addressed to the API port itself, from another site, from a cross-site fetch, or through a rebound host: refused
    expect((await call('GET', '/api/session', { host: API })).statusCode).toBe(403);
    expect((await call('GET', '/api/session', { host: WEB, origin: 'http://evil.example' })).statusCode).toBe(403);
    expect((await call('GET', '/api/session', { host: WEB, 'sec-fetch-site': 'cross-site' })).statusCode).toBe(403);
    expect((await call('GET', '/api/session', { host: WEB, 'sec-fetch-site': 'same-site' })).statusCode).toBe(403);
    expect((await call('GET', '/api/session', { host: 'evil.example:5173' })).statusCode).toBe(403);
    const refused = await call('GET', '/api/session', { host: API });
    expect(JSON.stringify(refused.json())).not.toContain(SECRET);
  });

  it('refuses a websocket from another origin', async () => {
    const { app } = await setup();
    await expect(app.injectWS('/ws', { headers: { host: API, origin: 'http://evil.example' } })).rejects.toThrow(/403/);
    const ok = await app.injectWS('/ws', { headers: { host: API, origin: `http://${WEB}` } });
    ok.terminate();
  });
});
