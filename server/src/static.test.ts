import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { SessionResponse } from '@console/shared';
import { buildTestApp, makeRuntime, type TestRuntime } from '../test/helpers.js';
import { buildApp } from './app.js';
import { resolveStatic } from './static.js';

/** static.ts and the one-port start (`--serve-web`: buildApp's webRoot). */

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'console-web-'));
fs.mkdirSync(path.join(ROOT, 'assets'));
fs.writeFileSync(path.join(ROOT, 'index.html'), '<!doctype html><title>console</title>');
fs.writeFileSync(path.join(ROOT, 'assets', 'x.js'), 'console.log(1);');
afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));

describe('resolveStatic', () => {
  it('a file under the root', () => {
    expect(resolveStatic(ROOT, '/assets/x.js')).toBe(path.join(ROOT, 'assets', 'x.js'));
    expect(resolveStatic(ROOT, '/index.html?v=1')).toBe(path.join(ROOT, 'index.html'));
  });
  it('a folder, the root itself and a missing path name nothing', () => {
    expect(resolveStatic(ROOT, '/assets')).toBeNull();
    expect(resolveStatic(ROOT, '/assets/')).toBeNull();
    expect(resolveStatic(ROOT, '/')).toBeNull();
    expect(resolveStatic(ROOT, '/nope.js')).toBeNull();
  });
  it('never leaves the root: .., encoded .. and encoded backslashes', () => {
    const seen: string[] = [];
    const any = (p: string): boolean => { seen.push(p); return true; }; // would serve anything it is asked about
    for (const url of ['/../secret.txt', '/assets/../../secret.txt', '/%2e%2e/secret.txt', '/%2E%2E%2Fsecret.txt', '/..%5csecret.txt', '/assets/%2e%2e/%2e%2e/x']) {
      expect(resolveStatic(ROOT, url, any), url).toBeNull();
    }
    expect(seen).toEqual([]);
    // a .. that stays inside is fine
    expect(resolveStatic(ROOT, '/assets/../index.html')).toBe(path.join(ROOT, 'index.html'));
  });
  it('a malformed escape names nothing', () => {
    expect(resolveStatic(ROOT, '/%E0%A4%A.js', () => true)).toBeNull();
    expect(resolveStatic(ROOT, '/%zz', () => true)).toBeNull();
  });
});

describe('buildApp with webRoot', () => {
  const runtimes: TestRuntime[] = [];
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((a) => a.close().catch(() => undefined)));
    await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
  });
  const setup = async (): Promise<FastifyInstance> => {
    process.env.LOG_LEVEL = 'silent';
    const rt = makeRuntime();
    runtimes.push(rt);
    const app = await buildTestApp(rt, { webRoot: ROOT });
    apps.push(app);
    return app;
  };

  it('serves the index for / and for unknown paths, without caching', async () => {
    const app = await setup();
    for (const url of ['/', '/some/unknown/path', '/index.html']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(200);
      expect(res.headers['content-type'], url).toBe('text/html; charset=utf-8');
      expect(res.headers['cache-control'], url).toBe('no-store');
      expect(res.body, url).toContain('<title>console</title>');
    }
  });

  it('serves hashed assets with the immutable cache header', async () => {
    const app = await setup();
    const res = await app.inject({ method: 'GET', url: '/assets/x.js' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.body).toBe('console.log(1);');
  });

  it('the API still answers JSON, and an unknown API path is still the JSON 404', async () => {
    const app = await setup();
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ ok: true });
    const nope = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(nope.statusCode).toBe(404);
    expect(nope.json()).toMatchObject({ error: { code: 'not_found' } });
    const post = await app.inject({ method: 'POST', url: '/some/page' });
    expect(post.statusCode).toBe(404);
    expect(post.json()).toMatchObject({ error: { code: 'not_found' } });
  });

  it('without webRoot, / is the JSON 404 as before', async () => {
    process.env.LOG_LEVEL = 'silent';
    const rt = makeRuntime();
    runtimes.push(rt);
    const app = await buildTestApp(rt);
    apps.push(app);
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: { code: 'not_found' } });
  });

  it('one port: with the API port as the web port, the page served from it gets the session secret', async () => {
    process.env.LOG_LEVEL = 'silent';
    const rt = makeRuntime();
    runtimes.push(rt);
    // what index.ts passes with --serve-web
    const app = await buildApp({ manager: rt.manager, console: rt.console, hub: rt.hub, sprites: rt.sprites, auth: { secret: 'one-port', apiPort: 4318, webPort: 4318 }, webRoot: ROOT });
    apps.push(app);
    for (const host of ['127.0.0.1:4318', 'localhost:4318']) {
      const page = await app.inject({ method: 'GET', url: '/', headers: { host } });
      expect(page.statusCode, host).toBe(200);
      const res = await app.inject({ method: 'GET', url: '/api/session', headers: { host, origin: `http://${host}`, 'sec-fetch-site': 'same-origin' } });
      expect(res.statusCode, host).toBe(200);
      expect(res.json<SessionResponse>()).toEqual({ secret: 'one-port' });
      // a change from that page with the secret is accepted (the origin is the API port now)
      const change = await app.inject({ method: 'POST', url: '/api/agents/resume', headers: { host, origin: `http://${host}`, 'x-console-secret': 'one-port' } });
      expect(change.statusCode, host).toBe(200);
    }
    // the old Vite origin is not the web app any more, and other pages are still refused
    expect((await app.inject({ method: 'GET', url: '/api/session', headers: { host: '127.0.0.1:5173' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/session', headers: { host: '127.0.0.1:4318', origin: 'http://evil.example' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/session', headers: { host: '127.0.0.1:4318', 'sec-fetch-site': 'cross-site' } })).statusCode).toBe(403);
  });
});
