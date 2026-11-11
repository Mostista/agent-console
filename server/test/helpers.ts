import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { USER_SECRET_HEADER, type AgentState, type ServerMessage } from '@console/shared';
import { buildApp, type AppDeps } from '../src/app.js';
import { createRuntime, type Runtime } from '../src/runtime.js';

export const FAKE_CLAUDE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fake-claude.mjs');

export interface TestRuntime extends Runtime {
  dataDir: string;
  messages: ServerMessage[];
  cleanup(): Promise<void>;
}

/** A runtime wired to the fake CLI (test/fake-claude.mjs), an in-memory database and a temp data dir. */
export function makeRuntime(options: { dbFile?: string; dataDir?: string; partialMessages?: boolean; plainAgents?: boolean; finishClosingLine?: boolean; now?: () => number; productDefaults?: boolean } = {}): TestRuntime {
  const dataDir = options.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'console-rt-'));
  const runtime = createRuntime({
    dataDir,
    dbFile: options.dbFile ?? ':memory:',
    claudeExe: process.execPath,
    exePrefixArgs: [FAKE_CLAUDE],
    stopGraceMs: 500,
    partialMessages: options.partialMessages,
    plainAgents: options.plainAgents,
    finishClosingLine: options.finishClosingLine,
    now: options.now,
  });
  // The product defaults of the cycle 2 quality settings are on (docs/evals/cycle2.md); most tests were written for the plain
  // behaviour, so a runtime starts with them off unless the test asks for `productDefaults`. A test can still set any of them itself.
  if (!options.productDefaults) {
    for (const key of ['boardAuto', 'textFirstChecks', 'briefSchema', 'stallRule', 'claimGuard', 'finishWaits', 'reviewerRuns', 'finishNudge']) runtime.store.setSetting(key, 'false');
    runtime.store.setSetting('gate', 'off');
    runtime.store.setSetting('ownership', 'off');
  }
  const messages: ServerMessage[] = [];
  runtime.hub.add({ readyState: 1, send: (d) => messages.push(JSON.parse(d) as ServerMessage) });
  return {
    ...runtime,
    dataDir,
    messages,
    async cleanup() {
      await runtime.manager.shutdown();
      runtime.store.close();
      // Every child must have exited before this: on Windows a live process whose cwd is inside dataDir makes rmSync throw EPERM at once
      // (Node 24 does not retry that error, maxRetries only covers EBUSY-like ones), so a remove failure here points at a process leak.
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}

/** Auth settings for tests: app.inject addresses Host `localhost:80`, so port 80 is the API port. */
export const TEST_AUTH = { secret: 'test-secret', apiPort: 80, webPort: 5173 };

/** Makes `app.inject` send the UI secret by default, as the web app does. Pass your own x-console-secret header to override. */
function withSecret(app: FastifyInstance): FastifyInstance {
  const inject = app.inject.bind(app) as (opts: unknown) => unknown;
  (app as unknown as { inject: (opts: unknown) => unknown }).inject = (opts: unknown) => {
    if (typeof opts === 'string') return inject(opts);
    const o = opts as { headers?: Record<string, string> };
    return inject({ ...o, headers: { [USER_SECRET_HEADER]: TEST_AUTH.secret, ...o.headers } });
  };
  return app;
}

/** The real app on the given runtime, with test auth settings and the secret added to every inject. */
export async function buildTestApp(rt: Runtime, extra: Partial<AppDeps> = {}): Promise<FastifyInstance> {
  const app = await buildApp({ manager: rt.manager, console: rt.console, hub: rt.hub, sprites: rt.sprites, auth: TEST_AUTH, ...extra });
  return withSecret(app);
}

export async function until(cond: () => boolean, ms = 8000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 15));
  }
}

export function statesOf(messages: ServerMessage[], agentId: string): AgentState[] {
  const out: AgentState[] = [];
  for (const m of messages) {
    if (m.type === 'agent.updated' && m.agent.config.id === agentId) {
      const s = m.agent.status.state;
      if (out[out.length - 1] !== s) out.push(s);
    }
  }
  return out;
}
