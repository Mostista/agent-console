import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { REQUEST_HEADING } from './service.js';
import { USER_REQUESTS_MAX, USER_REQUEST_FIRST_MAX, addUserRequest } from '../agent/manager.js';

// The user's request appended to every brief, through the service and the real manager (fake CLI: a worker answers "echo: <its message>").

const runtimes: TestRuntime[] = [];
afterEach(async () => {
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
const idOf = (rt: TestRuntime, name: string) => rt.manager.listAgents().find((a) => a.config.name === name)!.config.id;
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const taskOf = async (rt: TestRuntime, name: string): Promise<string> => {
  const id = idOf(rt, name);
  await until(() => userTexts(rt, id).length > 0);
  return userTexts(rt, id)[0]!;
};
/** The user's own chat message to the boss, waited for until it is in the transcript. */
const userSays = async (rt: TestRuntime, boss: string, text: string): Promise<void> => {
  rt.manager.sendMessage(boss, text, { origin: 'user' });
  await until(() => userTexts(rt, boss).includes(text));
};

describe("the user's request in every brief", () => {
  it("the user's request is appended after the brief, word for word", async () => {
    const { rt, svc, boss } = setup();
    await userSays(rt, boss, 'Build a tip calculator.');
    expect(svc.spawn(boss, { owns: [], name: 'w', task: 'Write app.js' })).toMatch(/^Started w\./);
    const task = await taskOf(rt, 'w');
    expect(task).toBe('Write app.js' + REQUEST_HEADING + 'Build a tip calculator.');
    expect(task.endsWith(REQUEST_HEADING + 'Build a tip calculator.')).toBe(true);
  });

  it('the boss has only console-written messages: nothing is appended', async () => {
    const { rt, svc, boss } = setup();
    rt.manager.sendMessage(boss, '[console] a note from the console', { origin: 'console' });
    rt.manager.sendMessage(boss, '[result from x]\nDone: something', { origin: 'console' });
    await until(() => userTexts(rt, boss).length >= 2);
    expect(rt.manager.lastUserRequest(boss)).toBeNull();
    svc.spawn(boss, { owns: [], name: 'w', task: 'Write app.js' });
    expect(await taskOf(rt, 'w')).toBe('Write app.js');
  });

  it("collects every message the user sent, oldest first, joined by a blank line; console and agent lines and the CLI's own task notifications never count", async () => {
    const { rt, svc, boss } = setup();
    await userSays(rt, boss, 'First request.');
    rt.manager.sendMessage(boss, '[console] later note', { origin: 'console' });
    rt.manager.sendMessage(boss, 'plain text from a peer', { origin: 'agent' });
    await userSays(rt, boss, 'Second request.');
    // a task notification is a user message the CLI writes itself: it is in the transcript but was never sent by the user
    rt.store.appendItems(boss, '', [{ kind: 'user_message', ts: new Date().toISOString(), text: 'Background command finished with exit code 0' }]);
    expect(rt.manager.lastUserRequest(boss)).toBe('First request.\n\nSecond request.');
    expect(rt.store.getAgent(boss)!.userRequests).toEqual(['First request.', 'Second request.']); // persisted
    svc.spawn(boss, { owns: [], name: 'w', task: 'Write app.js' });
    expect(await taskOf(rt, 'w')).toBe('Write app.js' + REQUEST_HEADING + 'First request.\n\nSecond request.');
  });

  it('the first message is kept whole up to 4,000 characters; later ones are added while the total stays under 6,000', async () => {
    const { rt, svc, boss } = setup();
    await userSays(rt, boss, 'a'.repeat(5000));
    await userSays(rt, boss, 'b'.repeat(1500));
    await userSays(rt, boss, 'c'.repeat(600)); // 4,000 + 1,500 + 600 is over: dropped
    await userSays(rt, boss, 'd'.repeat(300)); // a shorter one still fits
    expect(rt.store.getAgent(boss)!.userRequests.map((r) => [r[0], r.length])).toEqual([['a', 4000], ['b', 1500], ['d', 300]]);
    svc.spawn(boss, { owns: [], name: 'w', task: 'Write app.js' });
    const task = await taskOf(rt, 'w');
    const attached = task.slice(task.indexOf(REQUEST_HEADING) + REQUEST_HEADING.length);
    expect(attached).toBe(`${'a'.repeat(4000)}\n\n${'b'.repeat(1500)}\n\n${'d'.repeat(300)}`);
  });

  it('cleared when the agent delivers (or is finished): the next round collects the next requests', async () => {
    const { rt, svc, boss } = setup();
    await userSays(rt, boss, 'Old request.');
    await until(() => rt.manager.getAgent(boss).status.state === 'waiting');
    expect(await svc.deliver(boss, { outcome: 'done', next: [] })).toMatch(/^ok/);
    await until(() => rt.manager.getAgent(boss).delivered != null);
    expect(rt.manager.lastUserRequest(boss)).toBeNull();
    expect(rt.store.getAgent(boss)!.userRequests).toEqual([]);
    await userSays(rt, boss, 'New request.'); // the next round
    expect(rt.manager.lastUserRequest(boss)).toBe('New request.');
  });
});

describe('addUserRequest', () => {
  it('keeps the first whole up to 4,000, adds later ones while the total with separators stays under 6,000, skips empty ones', () => {
    expect(addUserRequest([], '  hi  ')).toEqual(['hi']);
    expect(addUserRequest([], 'x'.repeat(4500))).toEqual(['x'.repeat(USER_REQUEST_FIRST_MAX)]);
    const list = ['a'.repeat(4000)];
    expect(addUserRequest(list, '   ')).toBe(list);
    expect(addUserRequest(list, 'b'.repeat(1997))).toEqual([list[0], 'b'.repeat(1997)]); // 4,000 + 2 + 1,997 = 5,999
    expect(addUserRequest(list, 'b'.repeat(1998))).toBe(list); // 6,000 is not under the cap
    expect(USER_REQUESTS_MAX).toBe(6000);
  });
});
