import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { REQUEST_HEADING } from './service.js';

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
    expect(svc.spawn(boss, { name: 'w', task: 'Write app.js' })).toMatch(/^Started w\./);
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
    svc.spawn(boss, { name: 'w', task: 'Write app.js' });
    expect(await taskOf(rt, 'w')).toBe('Write app.js');
  });

  it('takes the most recent user message, skipping later console lines', async () => {
    const { rt, boss } = setup();
    await userSays(rt, boss, 'First request.');
    await userSays(rt, boss, 'Second request.');
    rt.manager.sendMessage(boss, '[console] later note', { origin: 'console' });
    await until(() => userTexts(rt, boss).length >= 3);
    expect(rt.manager.lastUserRequest(boss)).toBe('Second request.');
  });

  it('a request longer than 6,000 characters is cut', async () => {
    const { rt, svc, boss } = setup();
    const long = 'x'.repeat(7000);
    await userSays(rt, boss, long);
    svc.spawn(boss, { name: 'w', task: 'Write app.js' });
    const task = await taskOf(rt, 'w');
    const attached = task.slice(task.indexOf(REQUEST_HEADING) + REQUEST_HEADING.length);
    expect(attached.length).toBe(6000);
    expect(attached.endsWith('…')).toBe(true);
    expect(task.startsWith('Write app.js' + REQUEST_HEADING)).toBe(true);
  });
});
