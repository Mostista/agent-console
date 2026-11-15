import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeRuntime, type TestRuntime } from '../../test/helpers.js';
import { ConsoleService, type ConsoleAgents } from './service.js';

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function team() {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  const m = rt.manager;
  const orch = m.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  const w = m.createAgent({ name: 'scraper', role: 'worker', reportsTo: orch }).config.id;
  const rev = m.createAgent({ name: 'judge', role: 'reviewer' }).config.id;
  return { rt, svc: rt.console, orch, w, rev };
}

describe('the console service reads agents through the cheap accessors', () => {
  it('routing a request and sending a message build no agent summaries', () => {
    const { rt, svc, w, rev } = team();
    const list = vi.spyOn(rt.manager, 'listAgents');
    const status = vi.spyOn(rt.manager, 'getAgent');
    expect(svc.request(w, { title: 'Which db?', kind: 'question' })).toMatch(/^ok /);
    expect(svc.request(rev, { title: 'Ship it?', kind: 'approval' })).toMatch(/^ok /);
    expect(list).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
  });

  it('agentLite and agentLites report what the summaries do', () => {
    const { rt, orch, w } = team();
    const lite = rt.manager.agentLite(w)!;
    const summary = rt.manager.getAgent(w);
    expect(lite).toMatchObject({ id: w, name: 'scraper', role: 'worker', reportsTo: orch, spawnedBy: orch, finished: false, state: summary.status.state });
    expect(lite.board).toEqual(summary.status.board);
    expect(rt.manager.agentLites().map((a) => a.id)).toEqual(rt.manager.listAgents().map((a) => a.config.id));
    expect(rt.manager.agentLite('nope')).toBeUndefined();
  });

  it('without the accessors (a fake ConsoleAgents) it falls back to listAgents and behaves the same', () => {
    const { rt, w, rev } = team();
    const agents: ConsoleAgents = {
      listAgents: () => rt.manager.listAgents(),
      hasAgent: (id) => rt.manager.hasAgent(id),
      setBoard: () => undefined,
      permissionMode: () => rt.manager.permissionMode(),
      sendMessage: (id, text, o) => rt.manager.sendMessage(id, text, o),
    };
    const svc = new ConsoleService({ store: rt.store, agents, broadcast: () => undefined });
    expect(svc.request(w, { title: 'a', kind: 'question' })).toMatch(/^ok /);
    expect(svc.request(rev, { title: 'b', kind: 'question' })).toMatch(/^ok /);
    expect(() => svc.request('missing', { title: 'c', kind: 'question' })).toThrow(/not found/);
  });
});
