import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentSummary, ServerMessage } from '@console/shared';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';

const runtimes: TestRuntime[] = [];
const setup = (options: Parameters<typeof makeRuntime>[0] = {}): TestRuntime => {
  const rt = makeRuntime(options);
  runtimes.push(rt);
  return rt;
};
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

const updates = (rt: TestRuntime, id: string): AgentSummary[] =>
  rt.messages.filter((m): m is Extract<ServerMessage, { type: 'agent.updated' }> => m.type === 'agent.updated' && m.agent.config.id === id).map((m) => m.agent);

describe('agent.updated and the role prompt', () => {
  it('carries systemPrompt on the first broadcast and after an edit, not on every status change', async () => {
    const rt = setup();
    const { config } = rt.manager.createAgent({ name: 'w', systemPrompt: 'Be brief.' });
    const afterCreate = updates(rt, config.id);
    expect(afterCreate.length).toBeGreaterThan(0);
    expect(afterCreate[0]!.config.systemPrompt).toBe('Be brief.');

    rt.messages.length = 0;
    rt.manager.sendMessage(config.id, 'hello', { origin: 'user' });
    await until(() => rt.manager.getAgent(config.id).status.state === 'waiting');
    const live = updates(rt, config.id);
    expect(live.length).toBeGreaterThan(1);
    for (const a of live) expect('systemPrompt' in a.config).toBe(false);

    rt.messages.length = 0;
    rt.manager.updateAgent(config.id, { systemPrompt: 'Be very brief.' });
    const edited = updates(rt, config.id);
    expect(edited.some((a) => a.config.systemPrompt === 'Be very brief.')).toBe(true);

    // The REST reads always have it.
    expect(rt.manager.getAgent(config.id).config.systemPrompt).toBe('Be very brief.');
    expect(rt.manager.listAgents().find((a) => a.config.id === config.id)!.config.systemPrompt).toBe('Be very brief.');
  });
});

describe('cached totals and usage', () => {
  it('status() never queries the database for totals once an agent is loaded, and the totals match the store', async () => {
    const rt = setup();
    const { config } = rt.manager.createAgent({ name: 'w' });
    rt.manager.sendMessage(config.id, 'one', { origin: 'user' });
    await until(() => rt.manager.getAgent(config.id).status.state === 'waiting');
    rt.manager.sendMessage(config.id, 'two', { origin: 'user' });
    await until(() => rt.manager.getAgent(config.id).status.tokensUsedTotal > 0 && rt.store.agentTotals(config.id).tokensUsed === rt.manager.getAgent(config.id).status.tokensUsedTotal && rt.manager.getAgent(config.id).status.state === 'waiting');

    const spy = vi.spyOn(rt.store, 'agentTotals');
    for (let i = 0; i < 25; i++) rt.manager.getAgent(config.id);
    rt.manager.usage();
    rt.manager.listAgents();
    expect(spy).not.toHaveBeenCalled();
    const status = rt.manager.getAgent(config.id).status;
    const db = rt.store.agentTotals(config.id);
    expect(status.tokensUsedTotal).toBe(db.tokensUsed);
    expect(status.costUsd).toBeCloseTo(db.costUsd, 6);
  });

  it('usage() recomputes the past-hour sum only for an agent whose tokens changed', async () => {
    let clock = 1_800_000_000_000;
    const rt = setup({ now: () => clock });
    const a = rt.manager.createAgent({ name: 'a' }).config;
    const b = rt.manager.createAgent({ name: 'b' }).config;
    rt.manager.sendMessage(a.id, 'hi', { origin: 'user' });
    rt.manager.sendMessage(b.id, 'hi', { origin: 'user' });
    await until(() => rt.manager.getAgent(a.id).status.state === 'waiting' && rt.manager.getAgent(b.id).status.state === 'waiting');
    rt.manager.usage(); // fills the cache
    const spy = vi.spyOn(rt.store, 'tokensSince');
    clock += 1000;
    rt.manager.usage();
    rt.manager.usage();
    expect(spy).not.toHaveBeenCalled();

    rt.manager.sendMessage(a.id, 'again', { origin: 'user' });
    await until(() => spy.mock.calls.length > 0 && rt.manager.getAgent(a.id).status.state === 'waiting');
    rt.manager.usage();
    const agentsQueried = new Set(spy.mock.calls.map((c) => c[1] ?? '*'));
    expect(agentsQueried.has(b.id)).toBe(false);
    expect(agentsQueried.has(a.id)).toBe(true);
    // And the value is right: it equals a fresh query.
    const perAgent = rt.manager.usage().perAgent.find((p) => p.agentId === a.id)!;
    expect(perAgent.pastHourTokens).toBe(rt.store.tokensSince(clock - 3_600_000, a.id));
    expect(perAgent.pastHourTokens).toBeGreaterThan(0);

    clock += 60_000; // an old cached value is recomputed
    spy.mockClear();
    rt.manager.usage();
    expect(spy).toHaveBeenCalled();
  });
});

describe('coalesced deltas', () => {
  it('a streamed reply reaches the page as batches ahead of the final item', async () => {
    const rt = setup({ partialMessages: true });
    const { config } = rt.manager.createAgent({ name: 'w' });
    rt.manager.sendMessage(config.id, 'long', { origin: 'user' });
    await until(() => rt.manager.getAgent(config.id).status.state === 'waiting');
    const types = rt.messages.map((m) => m.type);
    const firstDeltas = types.indexOf('transcript.deltas');
    const finalText = rt.messages.findIndex((m) => m.type === 'transcript.appended' && m.items.some((i) => i.kind === 'assistant_text'));
    expect(firstDeltas).toBeGreaterThanOrEqual(0);
    expect(firstDeltas).toBeLessThan(finalText);
    expect(types).not.toContain('transcript.delta');
  });
});
