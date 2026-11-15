import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_MAX_CONCURRENT, type ServerMessage } from '@console/shared';
import { FINISH_NUDGE } from '../console/nudges.js';
import { makeRuntime, statesOf, until, FAKE_CLAUDE, type TestRuntime } from '../../test/helpers.js';
import { createRuntime, seedDefaultAgent } from '../runtime.js';

const runtimes: TestRuntime[] = [];
function setup(options: Parameters<typeof makeRuntime>[0] = {}): TestRuntime {
  const rt = makeRuntime(options);
  runtimes.push(rt);
  return rt;
}
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

const stateOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status.state;

describe('AgentManager', () => {
  it('seeds one default orchestrator only when there are no agents', () => {
    const rt = setup();
    expect(seedDefaultAgent(rt.manager)).toBe(true);
    expect(seedDefaultAgent(rt.manager)).toBe(false);
    const [agent] = rt.manager.listAgents();
    expect(rt.manager.listAgents()).toHaveLength(1);
    expect(agent?.config).toMatchObject({
      name: 'orchestrator',
      role: 'orchestrator',
      model: 'claude-opus-5-5',
      effort: 'medium',
      mode: 'lean',
      sprite: 'wizard',
      handoffThreshold: 100_000,
    });
    expect(agent?.status.state).toBe('idle');
  });

  it('creates the workspace directory and uses default settings', () => {
    const rt = setup();
    const s = rt.manager.getSettings();
    expect(s.permissionMode).toBe('bypassPermissions');
    expect(s.maxConcurrentAgents).toBe(DEFAULT_MAX_CONCURRENT);
    expect(DEFAULT_MAX_CONCURRENT).toBe(8);
    expect(s).toMatchObject({ workerModel: 'claude-sonnet-5-5', workerEffort: 'medium' });
    expect(s.workspaceDir).toBe(path.join(rt.dataDir, 'workspace'));
    expect(fs.existsSync(s.workspaceDir)).toBe(true);
  });

  it('starts lazily on the first message and runs idle -> starting -> working -> waiting', async () => {
    const rt = setup();
    const { config } = rt.manager.createAgent({ name: 'w', model: 'claude-haiku-5-5' });
    expect(rt.manager.inspect(config.id).pid).toBeUndefined();
    expect(rt.manager.sendMessage(config.id, 'bash').queued).toBe(false);
    // A working turn that ends without `finish` earns the finish nudge: a second turn follows.
    await until(() => stateOf(rt, config.id) === 'waiting' && rt.manager.transcript(config.id, 0, 100).items.filter((i) => i.kind === 'turn_end').length === 2);

    expect(statesOf(rt.messages, config.id).slice(0, 4)).toEqual(['idle', 'starting', 'working', 'waiting']);
    const t = rt.manager.transcript(config.id, 0, 100);
    const kinds = t.items.map((i) => i.kind);
    expect(kinds).toEqual(['status', 'user_message', 'tool_call', 'tool_result', 'assistant_text', 'turn_end', 'user_message', 'assistant_text', 'turn_end']);
    expect(t.items[6]).toMatchObject({ kind: 'user_message', text: FINISH_NUDGE });
    expect(t.items.map((i) => i.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(t.lastSeq).toBe(9);
    expect(rt.manager.transcript(config.id, 4, 100).items.map((i) => i.kind)).toEqual(['assistant_text', 'turn_end', 'user_message', 'assistant_text', 'turn_end']);

    const status = rt.manager.getAgent(config.id).status;
    expect(status.generation).toBe(1);
    expect(status.contextTokens).toBeGreaterThan(0);
    expect(status.contextWindow).toBe(200000);
    expect(status.tokensUsedTotal).toBeGreaterThan(0);
    expect(status.tokensThisGen).toBe(status.tokensUsedTotal);
    expect(rt.store.tokenRecordCount(config.id)).toBe(3); // two messages in the bash turn, one in the nudge turn
    expect(rt.manager.usage().pastHourTokens).toBeGreaterThan(0);
    expect(rt.manager.usage().windows.fiveHour?.utilization).toBe(0.05);
    expect(rt.messages.some((m) => m.type === 'usage.updated')).toBe(true);
    expect(rt.store.latestUsageSnapshot()?.sevenDayUtilization).toBe(0.4);
  });

  it('broadcasts transcript.appended and, with partial messages, coalesced transcript.deltas', async () => {
    const rt = setup();
    const { config } = rt.manager.createAgent({ name: 'w' });
    rt.manager.sendMessage(config.id, 'hello');
    await until(() => stateOf(rt, config.id) === 'waiting');
    const appended = rt.messages.filter((m): m is Extract<ServerMessage, { type: 'transcript.appended' }> => m.type === 'transcript.appended');
    expect(appended.flatMap((m) => m.items).some((i) => i.kind === 'turn_end')).toBe(true);
    const delta = rt.messages.find((m) => m.type === 'transcript.deltas');
    expect(delta).toMatchObject({ agentId: config.id, deltas: [{ kind: 'text', text: 'echo: hello', blockIndex: 0 }] });
    expect(rt.messages.some((m) => m.type === 'transcript.delta')).toBe(false);
  });

  it('stops, then resumes the same session with --resume and keeps counting from the same generation', async () => {
    const rt = setup();
    const { config } = rt.manager.createAgent({ name: 'w' });
    rt.manager.sendMessage(config.id, 'one');
    await until(() => stateOf(rt, config.id) === 'waiting');
    const first = rt.manager.getAgent(config.id).status;
    const firstLaunch = rt.manager.inspect(config.id).launch;
    expect(firstLaunch?.args).toContain('--session-id');
    expect(firstLaunch?.args).not.toContain('--resume');

    const stopped = await rt.manager.stop(config.id);
    expect(stopped.status.state).toBe('stopped');
    expect(rt.manager.inspect(config.id).pid).toBeUndefined();

    rt.manager.sendMessage(config.id, 'two');
    await until(() => stateOf(rt, config.id) === 'waiting');
    const launch = rt.manager.inspect(config.id).launch;
    expect(launch?.args).toContain('--resume');
    expect(launch?.args[launch.args.indexOf('--resume') + 1]).toBe(first.sessionId);
    const second = rt.manager.getAgent(config.id).status;
    expect(second.sessionId).toBe(first.sessionId);
    expect(second.generation).toBe(1);
    expect(second.tokensUsedTotal).toBeGreaterThan(first.tokensUsedTotal);
    const statuses = rt.manager.transcript(config.id, 0, 100).items.filter((i) => i.kind === 'status').map((i) => (i.kind === 'status' ? i.status : ''));
    expect(statuses).toEqual(['started', 'stopped', 'resumed']);
    expect(rt.store.listSessions(config.id)).toHaveLength(1);
  });

  it('writes the read-guard hook and lean env into the launch for lean agents; off agents get neither (only the finish-stop hook)', async () => {
    const rt = setup();
    const lean = rt.manager.createAgent({ name: 'lean', mode: 'lean' }).config;
    const off = rt.manager.createAgent({ name: 'off', mode: 'off' }).config;
    rt.manager.sendMessage(lean.id, 'x');
    rt.manager.sendMessage(off.id, 'x');
    await until(() => stateOf(rt, lean.id) === 'waiting' && stateOf(rt, off.id) === 'waiting');

    const leanLaunch = rt.manager.inspect(lean.id).launch;
    const settingsPath = leanLaunch?.args[(leanLaunch?.args.indexOf('--settings') ?? -2) + 1] ?? '';
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as { hooks: { PreToolUse: Array<{ matcher: string }> } };
    expect(settings.hooks.PreToolUse[0]?.matcher).toBe('Read');
    expect(leanLaunch?.env.FILTER_LOG_DIR).toBe(path.join(rt.dataDir, 'logs', lean.id, 'hooks'));
    expect(leanLaunch?.cwd).toBe(rt.manager.getSettings().workspaceDir);

    const offLaunch = rt.manager.inspect(off.id).launch;
    // off mode: no read guard; the PostToolUse hook that ends the turn after an accepted finish, and the long-command hook
    const offSettings = JSON.parse(fs.readFileSync(offLaunch!.args[offLaunch!.args.indexOf('--settings') + 1]!, 'utf8')) as { hooks: Record<string, Array<{ matcher: string }>> };
    expect(Object.keys(offSettings.hooks)).toEqual(['PostToolUse', 'PreToolUse']);
    expect(offSettings.hooks.PreToolUse!.map((e) => e.matcher)).toEqual(['Bash']);
    expect(offLaunch?.env.FILTER_LOG_DIR).toBeUndefined();
  });

  it('applies config changes on the next process start, but name/threshold immediately', async () => {
    const rt = setup();
    const { config } = rt.manager.createAgent({ name: 'w', model: 'claude-haiku-5-5' });
    rt.manager.sendMessage(config.id, 'x');
    await until(() => stateOf(rt, config.id) === 'waiting');

    const r1 = rt.manager.updateAgent(config.id, { model: 'claude-sonnet-5-5', handoffThreshold: 50_000, name: 'renamed' });
    expect(r1.appliesOnNextMessage).toBe(true);
    expect(r1.agent.status.handoffThreshold).toBe(50_000);
    expect(r1.agent.config.name).toBe('renamed');
    const running = rt.manager.inspect(config.id).launch;
    expect(running?.args[(running?.args.indexOf('--model') ?? -2) + 1]).toBe('claude-haiku-5-5');

    // still outdated (the model differs from the running process), until the next message restarts it
    expect(rt.manager.updateAgent(config.id, { name: 'again' }).appliesOnNextMessage).toBe(true);
    expect(rt.manager.updateAgent(config.id, { model: 'claude-haiku-5-5' }).appliesOnNextMessage).toBe(false);
    rt.manager.updateAgent(config.id, { model: 'claude-sonnet-5-5' });

    await rt.manager.stop(config.id);
    rt.manager.sendMessage(config.id, 'y');
    await until(() => stateOf(rt, config.id) === 'waiting');
    const next = rt.manager.inspect(config.id).launch;
    expect(next?.args[(next?.args.indexOf('--model') ?? -2) + 1]).toBe('claude-sonnet-5-5');
  });

  it('queues sends beyond the concurrency cap and runs them when a slot frees', async () => {
    const rt = setup();
    rt.manager.updateSettings({ maxConcurrentAgents: 1 });
    const a = rt.manager.createAgent({ name: 'a' }).config;
    const b = rt.manager.createAgent({ name: 'b' }).config;
    expect(rt.manager.sendMessage(a.id, 'slow').queued).toBe(false);
    const queued = rt.manager.sendMessage(b.id, 'hi');
    expect(queued.queued).toBe(true);
    expect(queued.agent.status.queued).toBe(1);
    expect(stateOf(rt, b.id)).toBe('idle');
    expect(rt.manager.inspect(b.id).pid).toBeUndefined();

    // A message to the already-working agent bypasses the cap (the CLI queues it).
    expect(rt.manager.sendMessage(a.id, 'more').queued).toBe(false);

    await until(() => stateOf(rt, b.id) === 'waiting');
    expect(rt.manager.getAgent(b.id).status.queued).toBe(0);
    const bText = rt.manager.transcript(b.id, 0, 100).items.find((i) => i.kind === 'assistant_text');
    expect(bText && bText.kind === 'assistant_text' && bText.text).toBe('echo: hi');
    // a's turns finished before b started
    const aEnds = rt.manager.transcript(a.id, 0, 100).items.filter((i) => i.kind === 'turn_end');
    expect(aEnds).toHaveLength(2);
  });

  it('stop drops queued messages', async () => {
    const rt = setup();
    rt.manager.updateSettings({ maxConcurrentAgents: 1 });
    const a = rt.manager.createAgent({ name: 'a' }).config;
    const b = rt.manager.createAgent({ name: 'b' }).config;
    rt.manager.sendMessage(a.id, 'slow');
    rt.manager.sendMessage(b.id, 'hi');
    const s = await rt.manager.stop(b.id);
    expect(s.status.queued).toBe(0);
    await until(() => stateOf(rt, a.id) === 'waiting');
    expect(stateOf(rt, b.id)).toBe('idle');
    expect(rt.manager.transcript(b.id, 0, 10).items).toEqual([]);
  });

  it('a crash puts the agent in error with the stderr tail, and the next send starts a new process', async () => {
    const rt = setup();
    const { config } = rt.manager.createAgent({ name: 'w' });
    rt.manager.sendMessage(config.id, 'crash');
    await until(() => stateOf(rt, config.id) === 'error');
    const status = rt.manager.getAgent(config.id).status;
    expect(status.error).toContain('simulated crash');
    const items = rt.manager.transcript(config.id, 0, 100).items;
    expect(items[items.length - 1]).toMatchObject({ kind: 'error' });

    rt.manager.sendMessage(config.id, 'back');
    await until(() => stateOf(rt, config.id) === 'waiting');
    expect(rt.manager.getAgent(config.id).status.error).toBeNull();
  });

  it('a non-JSON stdout line does not disturb the turn', async () => {
    const rt = setup();
    const { config } = rt.manager.createAgent({ name: 'w' });
    rt.manager.sendMessage(config.id, 'garbage');
    await until(() => stateOf(rt, config.id) === 'waiting');
    expect(rt.manager.transcript(config.id, 0, 100).items.some((i) => i.kind === 'turn_end')).toBe(true);
  });

  it('throws not_found for unknown agents', () => {
    const rt = setup();
    expect(() => rt.manager.getAgent('nope')).toThrow(/not found/);
    expect(() => rt.manager.sendMessage('nope', 'x')).toThrow(/not found/);
  });

  it('settings: workspaceDir change creates the directory and applies to new processes', async () => {
    const rt = setup();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-ws-'));
    const target = path.join(dir, 'new', 'ws');
    try {
      const s = rt.manager.updateSettings({ workspaceDir: target, permissionMode: 'plan' });
      expect(s.workspaceDir).toBe(target);
      expect(fs.existsSync(target)).toBe(true);
      const { config } = rt.manager.createAgent({ name: 'w' });
      rt.manager.sendMessage(config.id, 'x');
      await until(() => stateOf(rt, config.id) === 'waiting');
      const launch = rt.manager.inspect(config.id).launch;
      expect(launch?.cwd).toBe(target);
      expect(launch?.args[(launch?.args.indexOf('--permission-mode') ?? -2) + 1]).toBe('plan');
    } finally {
      await rt.manager.shutdown(); // the process holds the directory as its cwd
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('crash recovery', () => {
  it('marks agents that were working as stopped on startup, and resumes their session on the next message', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-crash-'));
    const dbFile = path.join(dataDir, 'console.db');
    const first = createRuntime({ dataDir, dbFile, claudeExe: process.execPath, exePrefixArgs: [FAKE_CLAUDE], stopGraceMs: 300 });
    const { config } = first.manager.createAgent({ name: 'w' });
    first.manager.sendMessage(config.id, 'slow');
    await until(() => first.manager.getAgent(config.id).status.state === 'waiting');
    const sessionId = first.manager.getAgent(config.id).status.sessionId;
    first.manager.sendMessage(config.id, 'hang');
    await until(() => first.manager.getAgent(config.id).status.state === 'working');

    // "Server restart": a second runtime opens the same database while the first process is still recorded as working.
    const second = createRuntime({ dataDir, dbFile, claudeExe: process.execPath, exePrefixArgs: [FAKE_CLAUDE], stopGraceMs: 300 });
    try {
      const recovered = second.manager.getAgent(config.id).status;
      expect(recovered.state).toBe('stopped');
      expect(recovered.sessionId).toBe(sessionId);
      expect(recovered.contextTokens).toBeGreaterThan(0);
      const session = second.store.latestSession(config.id);
      expect(session?.reason).toBe('server_restart');

      second.manager.sendMessage(config.id, 'after restart');
      await until(() => second.manager.getAgent(config.id).status.state === 'waiting');
      const launch = second.manager.inspect(config.id).launch;
      expect(launch?.args[launch.args.indexOf('--resume') + 1]).toBe(sessionId);
      expect(second.store.latestSession(config.id)?.reason).toBeNull();
    } finally {
      await second.manager.shutdown();
      await first.manager.shutdown();
      second.store.close();
      first.store.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
