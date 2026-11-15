import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, statesOf, until, type TestRuntime } from '../../test/helpers.js';

const runtimes: TestRuntime[] = [];
function setup(): TestRuntime {
  const rt = makeRuntime();
  runtimes.push(rt);
  return rt;
}
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

const stateOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status.state;
const argOf = (rt: TestRuntime, id: string, flag: string) => {
  const args = rt.manager.inspect(id).launch!.args;
  return args[args.indexOf(flag) + 1];
};
const texts = (rt: TestRuntime, id: string) =>
  rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'assistant_text' ? [i.text] : []));

describe('restart on config change', () => {
  it('an idle agent restarts on the next send: same session via --resume, new flags', async () => {
    const rt = setup();
    const id = rt.manager.createAgent({ name: 'w', model: 'claude-haiku-5-5', effort: 'low' }).config.id;
    rt.manager.sendMessage(id, 'first', { origin: 'user' });
    await until(() => stateOf(rt, id) === 'waiting');
    const firstPid = rt.manager.inspect(id).pid;
    const sessionId = rt.manager.getAgent(id).status.sessionId;

    rt.manager.updateAgent(id, { model: 'claude-sonnet-5-5', effort: 'high', fallbackModel: 'claude-haiku-5-5' });
    expect(rt.manager.inspect(id).pid).toBe(firstPid); // nothing happens until a message arrives

    rt.manager.sendMessage(id, 'second', { origin: 'user' });
    await until(() => texts(rt, id).includes('echo: second') && stateOf(rt, id) === 'waiting');

    expect(rt.manager.inspect(id).pid).not.toBe(firstPid);
    expect(argOf(rt, id, '--resume')).toBe(sessionId);
    expect(rt.manager.inspect(id).launch!.args).not.toContain('--session-id');
    expect(argOf(rt, id, '--model')).toBe('claude-sonnet-5-5');
    expect(argOf(rt, id, '--effort')).toBe('high');
    expect(argOf(rt, id, '--fallback-model')).toBe('claude-haiku-5-5');
    expect(rt.manager.getAgent(id).status.sessionId).toBe(sessionId);
    // never shown as stopped, and an unchanged config does not restart again
    expect(statesOf(rt.messages, id)).not.toContain('stopped');
    const pid = rt.manager.inspect(id).pid;
    rt.manager.sendMessage(id, 'third', { origin: 'user' });
    await until(() => texts(rt, id).includes('echo: third'));
    expect(rt.manager.inspect(id).pid).toBe(pid);
  });

  it('a change made mid-turn applies after the turn; messages sent meanwhile wait and use the new flags', async () => {
    const rt = setup();
    const id = rt.manager.createAgent({ name: 'w', model: 'claude-haiku-5-5' }).config.id;
    rt.manager.sendMessage(id, 'slow', { origin: 'user' });
    await until(() => stateOf(rt, id) === 'working' && rt.manager.getAgent(id).status.queued === 0); // taken up
    const firstPid = rt.manager.inspect(id).pid;

    rt.manager.updateAgent(id, { model: 'claude-sonnet-5-5' });
    // Stored, not written to the old process: it waits for the turn to end.
    expect(rt.manager.sendMessage(id, 'after-change', { origin: 'user' }).queued).toBe(true);
    expect(rt.manager.getAgent(id).status).toMatchObject({ queued: 1, work: 'working' });
    expect(argOf(rt, id, '--model')).toBe('claude-haiku-5-5');

    await until(() => texts(rt, id).includes('echo: after-change') && stateOf(rt, id) === 'waiting');
    expect(texts(rt, id)).toContain('echo: slow'); // the current turn finished on the old process
    expect(rt.manager.inspect(id).pid).not.toBe(firstPid);
    expect(argOf(rt, id, '--model')).toBe('claude-sonnet-5-5');
    expect(rt.manager.getAgent(id).status.queued).toBe(0);
  });

  it('does not restart for name, sprite or threshold changes', async () => {
    const rt = setup();
    const id = rt.manager.createAgent({ name: 'w', model: 'claude-haiku-5-5' }).config.id;
    rt.manager.sendMessage(id, 'a', { origin: 'user' });
    await until(() => stateOf(rt, id) === 'waiting');
    const pid = rt.manager.inspect(id).pid;
    expect(rt.manager.updateAgent(id, { name: 'n2', sprite: 'wizard', handoffThreshold: 60_000 }).appliesOnNextMessage).toBe(false);
    rt.manager.sendMessage(id, 'b', { origin: 'user' });
    await until(() => texts(rt, id).includes('echo: b'));
    expect(rt.manager.inspect(id).pid).toBe(pid);
  });

  it('stopping while a restart is pending cancels it and drops the held message', async () => {
    const rt = setup();
    const id = rt.manager.createAgent({ name: 'w', model: 'claude-haiku-5-5' }).config.id;
    rt.manager.sendMessage(id, 'slow', { origin: 'user' });
    await until(() => stateOf(rt, id) === 'working');
    rt.manager.updateAgent(id, { model: 'claude-sonnet-5-5' });
    rt.manager.sendMessage(id, 'held', { origin: 'user' });
    await rt.manager.stop(id);
    await new Promise((r) => setTimeout(r, 300));
    expect(stateOf(rt, id)).toBe('stopped');
    expect(rt.manager.inspect(id).pid).toBeUndefined();
    expect(texts(rt, id)).not.toContain('echo: held');
  });

  it('fast mode, fallback model and the role prompt count as launch fields; name does not', async () => {
    const rt = setup();
    const id = rt.manager.createAgent({ name: 'o', role: 'orchestrator', model: 'claude-opus-5-5' }).config.id;
    rt.manager.sendMessage(id, 'a', { origin: 'user' });
    await until(() => stateOf(rt, id) === 'waiting');
    expect(rt.manager.updateAgent(id, { fastMode: true }).appliesOnNextMessage).toBe(true);
    expect(rt.manager.updateAgent(id, { fastMode: false }).appliesOnNextMessage).toBe(false);
    expect(rt.manager.updateAgent(id, { systemPrompt: 'custom' }).appliesOnNextMessage).toBe(true);
    expect(rt.manager.updateAgent(id, { systemPrompt: '' }).appliesOnNextMessage).toBe(false);
    expect(rt.manager.updateAgent(id, { fallbackModel: 'claude-sonnet-5-5' }).appliesOnNextMessage).toBe(true);
  });
});

describe('launch settings and role prompts', () => {
  it('writes fastMode into the agent settings only for models that support it', async () => {
    const rt = setup();
    const settingsOf = (id: string) => {
      const i = rt.manager.inspect(id).launch!.args.indexOf('--settings');
      return i === -1 ? null : (JSON.parse(fs.readFileSync(rt.manager.inspect(id).launch!.args[i + 1]!, 'utf8')) as { fastMode?: boolean });
    };
    const opus = rt.manager.createAgent({ name: 'opus', model: 'claude-opus-5-5', mode: 'off', fastMode: true }).config.id;
    const sonnet = rt.manager.createAgent({ name: 'sonnet', model: 'claude-sonnet-5-5', mode: 'off', fastMode: true }).config.id;
    rt.manager.sendMessage(opus, 'x', { origin: 'user' });
    rt.manager.sendMessage(sonnet, 'x', { origin: 'user' });
    await until(() => stateOf(rt, opus) === 'waiting' && stateOf(rt, sonnet) === 'waiting');
    expect(settingsOf(opus)?.fastMode).toBe(true); // off mode: the settings file holds fastMode alone
    expect(settingsOf(sonnet)).not.toHaveProperty('fastMode'); // off mode: only the finish-stop hook
  });

  it('uses the role default prompt when the prompt is empty, and the typed prompt when set', async () => {
    const rt = setup();
    const w = rt.manager.createAgent({ name: 'w', role: 'worker' }).config.id;
    const r = rt.manager.createAgent({ name: 'r', role: 'reviewer', systemPrompt: 'Mine.' }).config.id;
    const n = rt.manager.createAgent({ name: 'n', role: 'none', customRole: 'Scribe' }).config.id;
    for (const id of [w, r, n]) rt.manager.sendMessage(id, 'x', { origin: 'user' });
    await until(() => [w, r, n].every((id) => stateOf(rt, id) === 'waiting'));
    expect(argOf(rt, w, '--append-system-prompt')).toContain('check every requirement');
    expect(argOf(rt, r, '--append-system-prompt')).toMatch(/^Mine\.\n\nConsole tools/);
    // no role prompt: the console protocol note alone
    expect(argOf(rt, n, '--append-system-prompt')).toMatch(/^Console tools/);
    expect(rt.manager.getAgent(n).config).toMatchObject({ role: 'none', customRole: 'Scribe' });
  });

  it('customRole is only accepted for role none', () => {
    const rt = setup();
    expect(() => rt.manager.createAgent({ name: 'x', role: 'worker', customRole: 'Scribe' })).toThrow(/role "none"/);
    const w = rt.manager.createAgent({ name: 'w', role: 'worker' }).config.id;
    expect(() => rt.manager.updateAgent(w, { customRole: 'Scribe' })).toThrow(/role "none"/);
    const n = rt.manager.createAgent({ name: 'n', role: 'none' }).config.id;
    expect(rt.manager.updateAgent(n, { customRole: 'Scribe' }).agent.config.customRole).toBe('Scribe');
    expect(rt.manager.updateAgent(n, { customRole: null }).agent.config.customRole).toBeNull();
  });
});

describe('pauseAll', () => {
  it('stops working agents and keeps their stored messages, returns their names; idle agents are left alone', async () => {
    const rt = setup();
    rt.manager.updateSettings({ maxConcurrentAgents: 1 });
    const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator' }).config.id;
    const c = rt.manager.createAgent({ name: 'gamma' }).config.id;
    const a = rt.manager.spawnSubagent(boss, { name: 'alpha', task: 'hang', owns: [] }).config.id;
    const b = rt.manager.spawnSubagent(boss, { name: 'beta', task: 'hello', owns: [] }).config.id;
    await until(() => stateOf(rt, a) === 'working');
    expect(rt.manager.getAgent(b).status.queued).toBe(1); // no free worker slot

    const res = await rt.manager.pauseAll();
    expect(res).toEqual({ stopped: 1, names: ['alpha'] });
    expect(rt.manager.getAgent(a).status).toMatchObject({ state: 'stopped', interrupted: 'pause', queued: 1 }); // 'hang' was never taken up
    expect(rt.manager.getAgent(b).status).toMatchObject({ state: 'idle', queued: 1, work: 'paused' });
    expect(stateOf(rt, c)).toBe('idle');
    await new Promise((r) => setTimeout(r, 200));
    expect(stateOf(rt, b)).toBe('idle'); // kept, not run

    expect(await rt.manager.pauseAll()).toEqual({ stopped: 0, names: [] });
  });
});
