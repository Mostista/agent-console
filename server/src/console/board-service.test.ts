import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, makeRuntime, type TestRuntime } from '../../test/helpers.js';

/** The `board` tool through the service and the HTTP route (docs/looping-plan.md 3.1, T8). The pure rules are in board.test.ts. */

const runtimes: TestRuntime[] = [];
const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close().catch(() => undefined)));
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup() {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  rt.manager.updateSettings({ maxConcurrentAgents: 12 });
  const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  return { rt, svc: rt.console, boss };
}

function spawn(rt: TestRuntime, parent: string, name: string): string {
  const reply = rt.console.spawn(parent, { name, task: 'hang' });
  expect(reply).toMatch(/^Started /);
  return rt.manager.listAgents().find((a) => a.config.name === name)!.config.id;
}

const board = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status.board;
const statuses = (rt: TestRuntime, id: string) => board(rt, id)!.items.map((i) => `${i.id}:${i.status}`);
const timelineTexts = (rt: TestRuntime, id: string) => rt.manager.timeline(id, 50).map((e) => e.text);

describe('board tool: an agent on its own board', () => {
  it('adds items any time, updates status/owner/note, drops, orders; the reply is one short line with ids', () => {
    const { rt, svc, boss } = setup();
    expect(svc.board(boss, { add: ['Plan', 'Build', 'Test'] })).toBe('ok 0/3, open: b1 Plan; b2 Build; b3 Test');
    expect(svc.board(boss, { update: [{ id: 'b1', status: 'done' }, { id: 'b2', status: 'doing' }] })).toBe('ok 1/3, open: b2 Build; b3 Test');
    expect(svc.board(boss, { add: ['Ship', 'Write docs'] })).toBe('ok 1/5, open: b2 Build; b3 Test; b4 Ship; b5 Write docs'); // the total grows
    expect(svc.board(boss, { update: { id: 'b3', status: 'blocked', note: 'no fixture for the API yet' } })).toBe(
      'ok 1/5, 1 blocked: b3 Test (no fixture for the API yet), open: b2 Build; b4 Ship; b5 Write docs',
    );
    expect(svc.board(boss, { drop: 'b5', order: ['b4', 'b2'] })).toBe('ok 1/4, 1 blocked: b3 Test (no fixture for the API yet), open: b4 Ship; b2 Build');
    expect(statuses(rt, boss)).toEqual(['b4:todo', 'b2:doing', 'b1:done', 'b3:blocked', 'b5:dropped']);
    expect(board(rt, boss)!.items.find((i) => i.id === 'b3')!.note).toBe('no fixture for the API yet');
    // persisted and broadcast
    expect(rt.store.listAgents().find((a) => a.config.id === boss)!.board).toEqual(board(rt, boss));
    const last = [...rt.messages].reverse().find((m) => m.type === 'agent.updated' && m.agent.config.id === boss);
    expect(last?.type === 'agent.updated' && last.agent.status.board?.items.length).toBe(5);
  });

  it('answers a bad call with a short error and changes nothing', () => {
    const { rt, svc, boss } = setup();
    expect(svc.board(boss, { add: ['a', 'b'] })).toBe('ok 0/2, open: b1 a; b2 b');
    expect(svc.board(boss, { update: { id: 'b7', status: 'done' } })).toBe('error: update: no item b7 (ids are b1, b2, ...)');
    expect(svc.board(boss, { update: { id: 'b1', owner: 'nobody' } })).toBe('error: owner: no agent named nobody');
    expect(svc.board(boss, {})).toBe('error: give add, update, drop or order');
    expect(statuses(rt, boss)).toEqual(['b1:todo', 'b2:todo']);
  });

  it('journals every item newly done as a milestone reached (position among the active items over the total)', () => {
    const { rt, svc, boss } = setup();
    svc.board(boss, { add: ['Plan', 'Build', 'Test'] });
    svc.board(boss, { update: [{ id: 'b2', status: 'done' }] });
    svc.board(boss, { update: [{ id: 'b2', status: 'done' }, { id: 'b1', status: 'blocked', note: 'x' }] }); // b2 again is no new event
    svc.board(boss, { add: ['Ship'], update: { id: 'b3', status: 'done' } });
    expect(timelineTexts(rt, boss).filter((t) => t.startsWith('Reached'))).toEqual(['Reached milestone 3 of 4: Test', 'Reached milestone 2 of 3: Build']);
  });

  it('the milestones alias and the board tool work on the same board', () => {
    const { rt, svc, boss } = setup();
    expect(svc.milestones(boss, { set: ['a', 'b', 'c'] })).toBe('ok 0/3, open: a; b; c');
    expect(svc.board(boss, { add: ['d'], update: { id: 'b2', status: 'blocked', note: 'waits for d' } })).toBe('ok 0/4, 1 blocked: b2 b (waits for d), open: b1 a; b3 c; b4 d');
    expect(svc.milestones(boss, { completed: 1 })).toBe('ok 1/4, 1 blocked: b (waits for d), open: c; d');
    expect(statuses(rt, boss)).toEqual(['b1:done', 'b2:blocked', 'b3:doing', 'b4:todo']);
    expect(svc.milestones(boss, { done: [1] })).toBe('ok 2/4, open: c; d'); // the alias can finish a blocked item by index
  });

  it('finish closes open and blocked items alike and leaves dropped ones out of the count', () => {
    const { rt, svc, boss } = setup();
    svc.board(boss, { add: ['a', 'b', 'c', 'd'], update: [{ id: 'b1', status: 'done' }, { id: 'b2', status: 'blocked', note: 'n' }], drop: 'b4' });
    expect(svc.finish(boss, { outcome: 'Done' })).toBe('Marked 2 open milestones done. ok: you are finished. Reply with one short closing line.');
    expect(board(rt, boss)!.items.map((i) => [i.status, i.closedAtFinish ?? false])).toEqual([['done', false], ['done', true], ['done', true], ['dropped', false]]);
    expect(timelineTexts(rt, boss)).toContain('Milestone 2 of 3 closed at finish: b');
    expect(timelineTexts(rt, boss)).toContain('Milestone 3 of 3 closed at finish: c');
  });
});

describe('board tool: a worker on its parent\'s board (the owner rule)', () => {
  it('may update the status and note of the items it owns, and nothing else', () => {
    const { rt, svc, boss } = setup();
    const scout = spawn(rt, boss, 'scout');
    expect(svc.board(boss, { add: [{ title: 'Scrape the list', owner: 'scout' }, 'Review it'] })).toBe('ok 0/2, open: b1 Scrape the list; b2 Review it');
    expect(svc.board(scout, { update: { id: 'b1', status: 'blocked', note: 'the site needs a login' } })).toBe('ok 0/2, 1 blocked: b1 Scrape the list (the site needs a login), open: b2 Review it');
    expect(board(rt, boss)!.items[0]).toEqual({ id: 'b1', title: 'Scrape the list', status: 'blocked', owner: 'scout', note: 'the site needs a login' });
    expect(board(rt, scout)).toBeNull(); // the worker has no board of its own
    expect(svc.board(scout, { update: { id: 'b2', status: 'done' } })).toBe('error: update: b2 is not yours (owner: none)');
    expect(svc.board(scout, { update: { id: 'b1', owner: 'boss' } })).toBe('error: workers cannot reassign items: ask your parent');
    expect(svc.board(scout, { add: ['mine'] })).toBe('error: workers may only update the items they own (update: {id, status, note})');
    expect(svc.board(scout, { drop: 'b1' })).toMatch(/^error: workers may only update/);
    expect(svc.milestones(scout, { set: ['a', 'b', 'c'] })).toBe('error: subagents have no console tools');
    expect(svc.board(scout, { update: { id: 'b1', status: 'done' } })).toBe('ok 1/2, open: b2 Review it');
    expect(timelineTexts(rt, boss)).toContain('Reached milestone 1 of 2: Scrape the list'); // journaled on the parent
  });

  it('a worker whose parent was deleted has no board to update', async () => {
    const { rt, svc, boss } = setup();
    const scout = spawn(rt, boss, 'scout');
    svc.board(boss, { add: [{ title: 'a', owner: 'scout' }] });
    await rt.manager.archiveAgent(boss);
    expect(svc.board(scout, { update: { id: 'b1', status: 'done' } })).toBe('error: subagents have no console tools');
  });
});

describe('board tool over HTTP', () => {
  it('POST /api/console/board with the agent token; the user secret alone is refused', async () => {
    const { rt, svc, boss } = setup();
    const app = await buildTestApp(rt);
    apps.push(app);
    const headers = { 'x-agent-id': boss, 'x-agent-token': svc.tokenFor(boss) };
    const res = await app.inject({ method: 'POST', url: '/api/console/board', headers, payload: { add: ['a', 'b'] } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ text: 'ok 0/2, open: b1 a; b2 b' });
    expect((await app.inject({ method: 'POST', url: '/api/console/board', headers: { ...headers, 'x-agent-token': 'nope' }, payload: { add: ['x'] } })).statusCode).toBe(401);
    expect(statuses(rt, boss)).toEqual(['b1:todo', 'b2:todo']);
  });
});
