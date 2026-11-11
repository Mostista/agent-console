import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { REQUEST_HEADING } from './service.js';

// Settings briefAttach and workerCheckHint, through the service and the real manager (fake CLI: a worker answers "echo: <its message>").

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup(settings: Record<string, unknown> = {}) {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  rt.manager.updateSettings({ rosterReminders: false, maxConcurrentAgents: 12, ...settings } as never);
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
  rt.manager.sendMessage(boss, text);
  await until(() => userTexts(rt, boss).includes(text));
};

describe('briefAttach', () => {
  it('off: the worker task is exactly the brief', async () => {
    const { rt, svc, boss } = setup();
    await userSays(rt, boss, 'Build a tip calculator.');
    expect(svc.spawn(boss, { name: 'w', task: 'Write app.js' })).toMatch(/^Started w\./);
    expect(await taskOf(rt, 'w')).toBe('Write app.js');
  });

  it("on: the user's request is appended after the brief, word for word", async () => {
    const { rt, svc, boss } = setup({ briefAttach: true });
    await userSays(rt, boss, 'Build a tip calculator.');
    expect(svc.spawn(boss, { name: 'w', task: 'Write app.js' })).toMatch(/^Started w\./);
    const task = await taskOf(rt, 'w');
    expect(task).toBe('Write app.js' + REQUEST_HEADING + 'Build a tip calculator.');
    expect(task.endsWith(REQUEST_HEADING + 'Build a tip calculator.')).toBe(true);
  });

  it('on, but the boss has only console-written messages: nothing is appended', async () => {
    const { rt, svc, boss } = setup({ briefAttach: true });
    rt.manager.sendMessage(boss, '[console] a note from the console', { automated: true });
    rt.manager.sendMessage(boss, '[result from x]\nDone: something', { automated: true });
    await until(() => userTexts(rt, boss).length >= 2);
    expect(rt.manager.lastUserRequest(boss)).toBeNull();
    svc.spawn(boss, { name: 'w', task: 'Write app.js' });
    expect(await taskOf(rt, 'w')).toBe('Write app.js');
  });

  it('takes the most recent user message, skipping later console lines', async () => {
    const { rt, boss } = setup({ briefAttach: true });
    await userSays(rt, boss, 'First request.');
    await userSays(rt, boss, 'Second request.');
    rt.manager.sendMessage(boss, '[console] later note', { automated: true });
    await until(() => userTexts(rt, boss).length >= 3);
    expect(rt.manager.lastUserRequest(boss)).toBe('Second request.');
  });

  it('a request longer than 6,000 characters is cut', async () => {
    const { rt, svc, boss } = setup({ briefAttach: true });
    const long = 'x'.repeat(7000);
    await userSays(rt, boss, long);
    svc.spawn(boss, { name: 'w', task: 'Write app.js' });
    const task = await taskOf(rt, 'w');
    const attached = task.slice(task.indexOf(REQUEST_HEADING) + REQUEST_HEADING.length);
    expect(attached.length).toBe(6000);
    expect(attached.endsWith('…')).toBe(true);
    expect(task.startsWith('Write app.js' + REQUEST_HEADING)).toBe(true);
  });

  it('briefLimit counts only what the orchestrator wrote, not the attached request', async () => {
    const { rt, svc, boss } = setup({ briefAttach: true, briefLimit: 500 });
    await userSays(rt, boss, 'y'.repeat(3000));
    const reply = svc.spawn(boss, { name: 'w', task: 'Write app.js' }) as string;
    expect(reply).toMatch(/^Started w\./);
    expect(reply).not.toContain('brief was');
    expect((await taskOf(rt, 'w')).length).toBeGreaterThan(3000);
  });
});

describe('workerCheckHint: the check helper in the work folder', () => {
  const folderOf = (rt: TestRuntime, boss: string): string => {
    const folder = path.join(rt.dataDir, 'work');
    fs.mkdirSync(folder, { recursive: true });
    rt.manager.setCwd(boss, folder);
    return folder;
  };

  it('on: a build worker spawn writes it', () => {
    const { rt, svc, boss } = setup({ workerCheckHint: true });
    const folder = folderOf(rt, boss);
    expect(svc.spawn(boss, { name: 'b', task: 'hang' })).toMatch(/^Started b\./);
    expect(fs.existsSync(path.join(folder, 'console-check.mjs'))).toBe(true);
  });

  it('off: a build worker spawn does not', () => {
    const { rt, svc, boss } = setup({ workerCheckHint: false });
    const folder = folderOf(rt, boss);
    expect(svc.spawn(boss, { name: 'b', task: 'hang' })).toMatch(/^Started b\./);
    expect(fs.existsSync(path.join(folder, 'console-check.mjs'))).toBe(false);
  });

  it('a reviewer with reviewerRuns gets it whether workerCheckHint is on or off', () => {
    for (const workerCheckHint of [false, true]) {
      const { rt, svc, boss } = setup({ reviewWorkers: true, reviewerRuns: true, workerCheckHint });
      const folder = folderOf(rt, boss);
      expect(svc.spawn(boss, { name: 'rev', task: 'hang', kind: 'review' })).toMatch(/^Started rev\./);
      expect(fs.existsSync(path.join(folder, 'console-check.mjs'))).toBe(true);
    }
  });
});
