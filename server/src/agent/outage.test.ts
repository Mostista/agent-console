import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { USER_SECRET_HEADER, type InboxItem, type UsageSummary } from '@console/shared';
import { buildTestApp, makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { LIMIT_CONTINUE_GAP_MS, LIMIT_SLACK_MS, OUTAGE_CHECK_MS, RESTART_GRACE_MS } from './manager.js';
import { outageKind } from './parser.js';
import { authStatus, parseAuthStatus, type OutageProbes } from './probes.js';

// A sign-out or a lost connection is no failure of the agent: everything waits (like a usage limit), the user is told what to do, and
// the team continues by itself when the probe finds Claude reachable again. The fake CLI's "error <text>" turn ends with the CLI's
// own words; the probes are fakes the test switches.

const SIGNED_OUT = 'Failed to authenticate: OAuth session expired and could not be refreshed';
const SIGNED_OUT_401 = 'Failed to authenticate. API Error: 401 OAuth access token has expired. Re-authenticate to continue.';
const OFFLINE = "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)";
const SESSION_LIMIT = "You've hit your session limit · resets 10:50am (Asia/Dubai) (error type rate_limit, HTTP 429, request_id req_1)";

const T0 = Date.parse('2026-11-26T10:00:00Z');
const PLAN_T0 = Date.parse('2026-10-29T20:00:00Z');
const FIVE_HOUR_RESET = Date.parse('2026-10-30T00:30:00Z');

const runtimes: TestRuntime[] = [];
const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close().catch(() => undefined)));
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

interface FakeProbes {
  signedIn: boolean;
  online: boolean;
  calls: string[];
}

function setup(t0: number, options: { dbFile?: string; dataDir?: string } = {}) {
  process.env.LOG_LEVEL = 'silent';
  const clock = { now: t0 };
  const p: FakeProbes = { signedIn: false, online: false, calls: [] };
  const probes: OutageProbes = {
    signedIn: async () => {
      p.calls.push('signedIn');
      return p.signedIn;
    },
    online: async () => {
      p.calls.push('online');
      return p.online;
    },
  };
  const rt = makeRuntime({ ...options, now: () => clock.now, probes });
  runtimes.push(rt);
  return { rt, clock, p };
}

const iso = (ms: number) => new Date(ms).toISOString();
const mk = (rt: TestRuntime, name: string, extra: Record<string, unknown> = {}) => rt.manager.createAgent({ name, model: 'claude-haiku-5-5', ...extra }).config.id;
const status = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status;
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const notes = (rt: TestRuntime): InboxItem[] => rt.console.list().filter((i) => i.kind === 'system');
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const OUTAGE_PREFIX = '[console] You were interrupted (Claude could not be reached) while ';
const continuedAfterOutage = (rt: TestRuntime, id: string) => userTexts(rt, id).some((t) => t.startsWith(OUTAGE_PREFIX));

/** Starts the agents' processes with a plain turn, so a later message reaches a live process at once. */
async function warm(rt: TestRuntime, ...ids: string[]) {
  for (const id of ids) rt.manager.sendMessage(id, 'hello', { origin: 'user' });
  await until(() => ids.every((id) => status(rt, id).state === 'waiting'));
}

describe('outageKind', () => {
  it('the real texts, word for word', () => {
    expect(outageKind(SIGNED_OUT)).toBe('signed_out');
    expect(outageKind(SIGNED_OUT_401)).toBe('signed_out');
    expect(outageKind(OFFLINE)).toBe('offline');
  });

  it('every signed-out wording', () => {
    for (const t of [
      'Failed to authenticate',
      'OAuth token has expired',
      'Please re-authenticate',
      'Not logged in · Please run /login',
      'please run /login',
      'Invalid API key · Fix external API key',
      '{"type":"error","error":{"type":"authentication_error"}}',
      'API Error: 401 {"type":"error"}',
    ]) {
      expect(outageKind(t), t).toBe('signed_out');
    }
  });

  it('every offline wording', () => {
    for (const t of [
      "Can't reach the API server",
      'getaddrinfo ENOTFOUND api.anthropic.com',
      'getaddrinfo EAI_AGAIN api.anthropic.com',
      'connect ECONNREFUSED 127.0.0.1:443',
      'read ECONNRESET',
      'connect ETIMEDOUT 1.2.3.4:443',
      'TypeError: fetch failed',
      'Network error',
      'API Error: Connection error.',
    ]) {
      expect(outageKind(t), t).toBe('offline');
    }
  });

  it('a usage limit is never an outage; ordinary errors are none', () => {
    expect(outageKind(SESSION_LIMIT)).toBeNull();
    expect(outageKind("You've hit your weekly limit · resets Nov 20, 9am")).toBeNull();
    expect(outageKind('API Error: 429 rate_limit_error ECONNRESET HTTP 429')).toBeNull();
    expect(outageKind('API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}')).toBeNull();
    expect(outageKind('API Error: 529 overloaded')).toBeNull();
    expect(outageKind('Overloaded')).toBeNull();
    expect(outageKind('Error: File has not been read yet. Read it first before writing to it.')).toBeNull();
    expect(outageKind('boom: simulated failure')).toBeNull();
    expect(outageKind('')).toBeNull();
  });
});

describe('claude auth status', () => {
  it('parses: logged in only with loggedIn true', () => {
    expect(parseAuthStatus('{"loggedIn": true, "authMethod": "claude.ai"}\n')).toBe(true);
    expect(parseAuthStatus('{"loggedIn": false, "authMethod": "none", "apiProvider": "firstParty"}')).toBe(false);
    expect(parseAuthStatus('Logged in as someone')).toBe(false);
    expect(parseAuthStatus('')).toBe(false);
    expect(parseAuthStatus('true')).toBe(false);
    expect(parseAuthStatus('{"loggedIn": "yes"}')).toBe(false);
  });

  it('runs the executable without a shell: its JSON decides; a missing executable is false', async () => {
    expect(await authStatus(process.execPath, ['-e', 'console.log(JSON.stringify({ loggedIn: true }))'])).toBe(true);
    expect(await authStatus(process.execPath, ['-e', 'console.log(JSON.stringify({ loggedIn: false }))'])).toBe(false);
    expect(await authStatus(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], 300)).toBe(false);
    expect(await authStatus(path.join(os.tmpdir(), 'no-such-claude.exe'))).toBe(false);
  });

  it('the probe gets no CLAUDE* / ANTHROPIC* variables', async () => {
    process.env.ANTHROPIC_API_KEY_TEST_PROBE = 'x';
    process.env.CLAUDE_TEST_PROBE = 'x';
    try {
      const script = 'const leaked = Object.keys(process.env).some((k) => /^(CLAUDE|ANTHROPIC)/i.test(k)); console.log(JSON.stringify({ loggedIn: !leaked }))';
      expect(await authStatus(process.execPath, ['-e', script])).toBe(true);
    } finally {
      delete process.env.ANTHROPIC_API_KEY_TEST_PROBE;
      delete process.env.CLAUDE_TEST_PROBE;
    }
  });
});

describe('a sign-out holds the team', () => {
  it('O1: a worker whose turn ends signed out is interrupted, not failed; the hold is entered with a note; its parent hears nothing; no retry after a minute', async () => {
    const { rt, clock, p } = setup(T0);
    const boss = mk(rt, 'boss', { role: 'orchestrator' });
    const w = rt.manager.spawnWorker(boss, { name: 'w1', task: `error ${SIGNED_OUT}`, owns: [] }).config.id;
    await until(() => rt.manager.usage().limit !== null && status(rt, w).state === 'stopped');

    expect(rt.manager.usage().limit).toEqual({ kind: 'signed_out', resetsAt: iso(T0 + OUTAGE_CHECK_MS), since: iso(T0), detail: SIGNED_OUT });
    expect(status(rt, w)).toMatchObject({ interrupted: 'outage', work: 'limit', error: null });
    expect(rt.messages.some((m) => m.type === 'usage.updated' && m.usage.limit?.kind === 'signed_out')).toBe(true);
    await until(() => notes(rt).length === 1);
    const [note] = notes(rt);
    expect(note!.title).toBe('Claude is signed out: everything waits');
    expect(note!.detail).toBe(
      `The Claude CLI on this machine is signed out (${SIGNED_OUT}). In a terminal run: claude auth login. Interrupted w1: they continue when it is back. The console checks the sign-in by itself and continues; messages and spawns meanwhile are stored and delivered then.`,
    );
    expect(userTexts(rt, boss)).toEqual([]); // no "[result from w1] failed: ..."

    // A minute later: no error retry (the hold is checked by the probe instead, which says no).
    clock.now = T0 + 61_000;
    rt.console.tick();
    await settle(300);
    expect(p.calls).toEqual(['signedIn']);
    expect(userTexts(rt, w)).toHaveLength(1);
    expect(status(rt, w)).toMatchObject({ interrupted: 'outage', error: null });
    expect(status(rt, w).state).not.toBe('error');
    expect(userTexts(rt, boss)).toEqual([]);
  }, 20_000);

  it('O1: the 401 wording is a sign-out too', async () => {
    const { rt } = setup(T0);
    const a = mk(rt, 'a');
    rt.manager.sendMessage(a, `error ${SIGNED_OUT_401}`, { origin: 'user' });
    await until(() => rt.manager.usage().limit !== null);
    expect(rt.manager.usage().limit).toMatchObject({ kind: 'signed_out', detail: SIGNED_OUT_401 });
    expect(status(rt, a).interrupted).toBe('outage');
  });

  it('O2: while signed out a message to another agent is stored and not taken up, and a spawn waits', async () => {
    const { rt } = setup(T0);
    const a = mk(rt, 'a');
    const b = mk(rt, 'b');
    const boss = mk(rt, 'boss', { role: 'orchestrator' });
    rt.manager.sendMessage(a, `error ${SIGNED_OUT}`, { origin: 'user' });
    await until(() => rt.manager.usage().limit !== null);

    expect(rt.manager.sendMessage(b, 'stored one', { origin: 'agent' }).queued).toBe(true);
    expect(rt.manager.transcript(b, 0, 100).items.some((i) => i.kind === 'status' && i.status === 'held' && i.detail === 'Claude is signed out')).toBe(true);
    expect(rt.console.spawn(boss, { owns: [], name: 'scout', task: 'look around' })).toMatch(/^Queued scout: Claude is signed out, it starts when the sign-in is back\./);
    await settle(200);
    expect(status(rt, b)).toMatchObject({ state: 'idle', queued: 1, work: 'limit' });
    expect(userTexts(rt, b)).toEqual([]);
    const scout = rt.manager.listAgents().find((x) => x.config.name === 'scout')!.config.id;
    expect(userTexts(rt, scout)).toEqual([]);
  });

  it('O3: the probe finds the sign-in back at the next check: the hold lifts, the agent continues, the stored message is taken up', async () => {
    const { rt, clock, p } = setup(T0);
    const a = mk(rt, 'a');
    const b = mk(rt, 'b');
    rt.manager.sendMessage(a, `error ${SIGNED_OUT}`, { origin: 'user' });
    await until(() => rt.manager.usage().limit !== null && status(rt, a).state === 'stopped');
    expect(rt.manager.sendMessage(b, 'stored one', { origin: 'agent' }).queued).toBe(true);
    p.signedIn = true;

    clock.now = T0 + OUTAGE_CHECK_MS - 1;
    rt.console.tick();
    await settle();
    expect(p.calls).toEqual([]);
    expect(rt.manager.usage().limit).not.toBeNull();

    clock.now = T0 + OUTAGE_CHECK_MS;
    rt.console.tick();
    await until(() => rt.manager.usage().limit === null);
    expect(p.calls).toEqual(['signedIn']);
    await until(() => userTexts(rt, a).includes(`${OUTAGE_PREFIX}thinking. Commands that were running are gone, including background ones. Check that the last file you were writing is complete, then continue where you left off.`));
    await until(() => userTexts(rt, b).includes('stored one'));
    await until(() => status(rt, a).state === 'waiting');
    expect(status(rt, a)).toMatchObject({ interrupted: null, error: null });
  }, 20_000);

  it('O4: while the probe says no the hold stays: checks 30 s apart, after 10 minutes 5 minutes apart', async () => {
    const { rt, clock, p } = setup(T0);
    const a = mk(rt, 'a');
    rt.manager.sendMessage(a, `error ${SIGNED_OUT}`, { origin: 'user' });
    await until(() => rt.manager.usage().limit !== null);

    for (let s = 30; s <= 600; s += 30) {
      clock.now = T0 + s * 1000 - 1;
      rt.console.tick();
      await settle(5);
      expect(p.calls).toHaveLength(s / 30 - 1);
      clock.now = T0 + s * 1000;
      rt.console.tick();
      await until(() => p.calls.length === s / 30);
      await settle(5);
      expect(rt.manager.usage().limit?.kind).toBe('signed_out');
    }
    // the check at 10 minutes found it still signed out: the next one is 5 minutes later
    expect(rt.manager.usage().limit?.resetsAt).toBe(iso(T0 + 900_000));
    clock.now = T0 + 630_000;
    rt.console.tick();
    clock.now = T0 + 899_999;
    rt.console.tick();
    await settle();
    expect(p.calls).toHaveLength(20);
    clock.now = T0 + 900_000;
    rt.console.tick();
    await until(() => p.calls.length === 21);
    await settle();
    expect(rt.manager.usage().limit?.resetsAt).toBe(iso(T0 + 1_200_000));
    clock.now = T0 + 1_200_000;
    rt.console.tick();
    await until(() => p.calls.length === 22);
    await settle();
    expect(rt.manager.usage().limit).toMatchObject({ kind: 'signed_out', since: iso(T0) });
    expect(status(rt, a)).toMatchObject({ interrupted: 'outage', error: null });
  }, 30_000);

  it('O5: "Try again" (the method and the route, which needs the UI secret) lifts without a probe; failing the same way puts the hold back, still not failed', async () => {
    const { rt, p } = setup(T0);
    const app = await buildTestApp(rt);
    apps.push(app);
    const a = mk(rt, 'a');
    rt.manager.sendMessage(a, `errorall ${SIGNED_OUT}`, { origin: 'user' });
    await until(() => rt.manager.usage().limit !== null && status(rt, a).state === 'stopped');

    const denied = await app.inject({ method: 'POST', url: '/api/usage/retry', headers: { [USER_SECRET_HEADER]: 'wrong' } });
    expect(denied.statusCode).toBe(401);
    expect(rt.manager.usage().limit?.kind).toBe('signed_out');

    const res = await app.inject({ method: 'POST', url: '/api/usage/retry' });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ usage: UsageSummary }>().usage.limit).toBeNull();
    await until(() => continuedAfterOutage(rt, a) && rt.manager.usage().limit?.kind === 'signed_out' && status(rt, a).interrupted === 'outage');
    expect(status(rt, a).state).not.toBe('error');
    expect(status(rt, a).error).toBeNull();

    // twice more by the method: the failure count never grows into a failure
    for (let i = 0; i < 2; i++) {
      const before = userTexts(rt, a).length;
      expect(rt.manager.retryOutage().limit).toBeNull();
      await until(() => userTexts(rt, a).length > before && rt.manager.usage().limit?.kind === 'signed_out' && status(rt, a).interrupted === 'outage');
    }
    expect(status(rt, a)).toMatchObject({ interrupted: 'outage', error: null });
    expect(status(rt, a).state).not.toBe('error');
    expect(p.calls).toEqual([]);
  }, 20_000);

  it('O5: "Try again" with no outage in force changes nothing', async () => {
    const { rt } = setup(PLAN_T0);
    const a = mk(rt, 'a');
    rt.manager.sendMessage(a, 'limit', { origin: 'user' });
    await until(() => rt.manager.usage().limit !== null);
    expect(rt.manager.retryOutage().limit?.kind).toBe('five_hour');
  });
});

describe('a lost connection holds the team', () => {
  it('O6: the real offline text holds until online() says yes', async () => {
    const { rt, clock, p } = setup(T0);
    const a = mk(rt, 'a');
    rt.manager.sendMessage(a, `error ${OFFLINE}`, { origin: 'user' });
    await until(() => rt.manager.usage().limit !== null && status(rt, a).state === 'stopped');
    expect(rt.manager.usage().limit).toEqual({ kind: 'offline', resetsAt: iso(T0 + OUTAGE_CHECK_MS), since: iso(T0), detail: OFFLINE });
    expect(status(rt, a)).toMatchObject({ interrupted: 'outage', work: 'limit' });
    await until(() => notes(rt).length === 1);
    expect(notes(rt)[0]!.title).toBe("Can't reach Claude: everything waits");
    expect(notes(rt)[0]!.detail).toBe(
      `The API could not be reached (${OFFLINE}). Interrupted a: they continue when it is back. The console checks the connection every 30 seconds and continues by itself; messages and spawns meanwhile are stored and delivered then.`,
    );

    clock.now = T0 + OUTAGE_CHECK_MS;
    rt.console.tick();
    await until(() => p.calls.length === 1);
    await settle();
    expect(rt.manager.usage().limit?.kind).toBe('offline');
    p.online = true;
    clock.now = T0 + 2 * OUTAGE_CHECK_MS;
    rt.console.tick();
    await until(() => rt.manager.usage().limit === null);
    expect(p.calls).toEqual(['online', 'online']);
    await until(() => continuedAfterOutage(rt, a));
  }, 20_000);

  it('O6: a sign-out replaces a lost connection, never the reverse', async () => {
    const { rt } = setup(T0);
    const a = mk(rt, 'a');
    const b = mk(rt, 'b');
    const c = mk(rt, 'c');
    await warm(rt, a, b, c);
    // b and c report one more turn 1.5 s after this one: b signed out, then c offline
    rt.manager.sendMessage(b, `later ${SIGNED_OUT}`, { origin: 'user' });
    await until(() => status(rt, b).state === 'waiting' && userTexts(rt, b).length === 2);
    rt.manager.sendMessage(c, `later ${OFFLINE}`, { origin: 'user' });
    await until(() => status(rt, c).state === 'waiting' && userTexts(rt, c).length === 2);
    rt.manager.sendMessage(a, `error ${OFFLINE}`, { origin: 'user' });
    await until(() => rt.manager.usage().limit !== null);
    expect(rt.manager.usage().limit?.kind).toBe('offline');

    await until(() => status(rt, b).interrupted === 'outage');
    expect(rt.manager.usage().limit).toMatchObject({ kind: 'signed_out', detail: SIGNED_OUT });
    await until(() => notes(rt).some((n) => n.title === 'Claude is signed out: everything waits'));
    const since = rt.manager.usage().limit?.since;

    await until(() => status(rt, c).interrupted === 'outage');
    expect(rt.manager.usage().limit).toMatchObject({ kind: 'signed_out', detail: SIGNED_OUT, since });
    expect(status(rt, a).interrupted).toBe('outage');
  }, 20_000);
});

describe('outages and usage limits', () => {
  it('O7: a usage-limit text while an outage is in force replaces it with the plan limit', async () => {
    const { rt } = setup(PLAN_T0);
    const a = mk(rt, 'a');
    const b = mk(rt, 'b');
    await warm(rt, a, b);
    rt.manager.sendMessage(b, `later ${SESSION_LIMIT}`, { origin: 'user' });
    await until(() => status(rt, b).state === 'waiting' && userTexts(rt, b).length === 2);
    rt.manager.sendMessage(a, `error ${SIGNED_OUT}`, { origin: 'user' });
    await until(() => rt.manager.usage().limit?.kind === 'signed_out');
    await until(() => rt.manager.usage().limit?.kind === 'five_hour');
    expect(status(rt, a).interrupted).toBe('outage');
    expect(status(rt, b).interrupted).toBe('limit');
    await until(() => notes(rt).some((n) => n.title.startsWith('Usage limit reached: everything waits until')));
  }, 20_000);

  it('O7: an outage text while a usage limit is in force leaves the limit, marks the agent outage, and it continues when the limit lifts', async () => {
    const { rt, clock, p } = setup(PLAN_T0);
    const a = mk(rt, 'a');
    const b = mk(rt, 'b');
    await warm(rt, a, b);
    rt.manager.sendMessage(b, `later ${SIGNED_OUT}`, { origin: 'user' });
    await until(() => status(rt, b).state === 'waiting' && userTexts(rt, b).length === 2);
    rt.manager.sendMessage(a, 'limit', { origin: 'user' });
    await until(() => rt.manager.usage().limit?.kind === 'five_hour');
    await until(() => status(rt, b).interrupted === 'outage');
    expect(rt.manager.usage().limit).toMatchObject({ kind: 'five_hour', resetsAt: iso(FIVE_HOUR_RESET) });
    expect(notes(rt).map((n) => n.title).some((t) => t.startsWith('Claude is signed out'))).toBe(false);

    clock.now = FIVE_HOUR_RESET + LIMIT_SLACK_MS;
    rt.console.tick();
    expect(rt.manager.usage().limit).toBeNull();
    clock.now += LIMIT_CONTINUE_GAP_MS;
    rt.console.tick();
    await until(() => continuedAfterOutage(rt, b));
    await until(() => userTexts(rt, a).some((t) => t.startsWith('[console] You were interrupted (the usage limit was reached)')));
    expect(p.calls).toEqual([]);
  }, 20_000);
});

describe('a CLI that dies signed out', () => {
  it('O8: a process that exits at start with the signed-out text on stderr enters the hold instead of the error state', async () => {
    const { rt } = setup(T0);
    const boss = mk(rt, 'boss', { role: 'orchestrator' });
    const w = rt.manager.spawnWorker(boss, { name: 'w1', task: `crashwith ${SIGNED_OUT}`, owns: [] }).config.id;
    await until(() => rt.manager.usage().limit !== null && status(rt, w).state === 'stopped');
    expect(rt.manager.usage().limit).toMatchObject({ kind: 'signed_out', detail: SIGNED_OUT });
    expect(status(rt, w)).toMatchObject({ state: 'stopped', interrupted: 'outage', error: null, work: 'limit', queued: 1 });
    expect(userTexts(rt, boss)).toEqual([]);
  });

  it('O8: an idle process that dies with the offline text enters the hold too', async () => {
    const { rt } = setup(T0);
    const a = mk(rt, 'a');
    rt.manager.sendMessage(a, `diewith ${OFFLINE}`, { origin: 'user' });
    await until(() => rt.manager.usage().limit !== null && status(rt, a).state === 'stopped');
    expect(rt.manager.usage().limit).toMatchObject({ kind: 'offline', detail: OFFLINE });
    expect(status(rt, a)).toMatchObject({ state: 'stopped', interrupted: 'outage', error: null });
  });

  it('a crash with any other text is still a crash', async () => {
    const { rt } = setup(T0);
    const a = mk(rt, 'a');
    rt.manager.sendMessage(a, 'crash', { origin: 'user' });
    await until(() => status(rt, a).interrupted === 'error');
    expect(rt.manager.usage().limit).toBeNull();
  });
});

describe('a restart', () => {
  it('O9: an agent stored as interrupted by an outage is continued after the restart grace (an outage is not kept, like a plan limit)', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-outage-'));
    const dbFile = path.join(dataDir, 'console.db');
    const first = setup(T0, { dbFile, dataDir });
    const a = mk(first.rt, 'a');
    first.rt.manager.sendMessage(a, `error ${SIGNED_OUT}`, { origin: 'user' });
    await until(() => first.rt.manager.usage().limit !== null && status(first.rt, a).state === 'stopped');
    first.rt.manager.sendMessage(a, 'stored', { origin: 'user' });
    await first.rt.manager.shutdown();
    first.rt.store.close();
    runtimes.splice(runtimes.indexOf(first.rt), 1);

    const second = setup(T0, { dbFile, dataDir });
    expect(second.rt.manager.usage().limit).toBeNull();
    expect(status(second.rt, a)).toMatchObject({ interrupted: 'restart', queued: 1 });
    expect(second.rt.manager.usage().resumeAfterRestart?.agents).toEqual([a]);
    second.clock.now = T0 + RESTART_GRACE_MS;
    second.rt.console.tick();
    await until(() => userTexts(second.rt, a).includes('stored'));
    expect(userTexts(second.rt, a).some((t) => t.startsWith('[console] You were interrupted (the console restarted) while thinking'))).toBe(true);
    expect(second.p.calls).toEqual([]);
  }, 20_000);
});
