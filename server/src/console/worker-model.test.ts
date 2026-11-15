import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { parseUpdateSettings } from '../validate.js';

// Setting workerModel (cycle 5): 'auto' keeps the orchestrator's choice; 'sonnet' or 'haiku' forces the model of build and tests workers.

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
/** The `--model` the worker's process was launched with. */
async function launchedModel(rt: TestRuntime, name: string): Promise<string> {
  const id = idOf(rt, name);
  await until(() => rt.manager.inspect(id).launch != null);
  const args = rt.manager.inspect(id).launch!.args;
  return args[args.indexOf('--model') + 1]!;
}
const started = (name: string) => `Started ${name}. Its result will arrive as a message "[result from ${name}]".`;
const NOTE = (model: string) => ` (model: ${model}, set in Settings)`;

describe('workerModel auto (default)', () => {
  it("the orchestrator's model wins, Sonnet when it names none, and the replies carry no note", async () => {
    const { rt, svc, boss } = setup();
    expect(svc.spawn(boss, { name: 'h', task: 'hang', model: 'haiku' })).toBe(started('h'));
    expect(svc.spawn(boss, { name: 's', task: 'hang' })).toBe(started('s'));
    expect(await launchedModel(rt, 'h')).toBe('claude-haiku-5-5');
    expect(await launchedModel(rt, 's')).toBe('claude-sonnet-5-5');
    expect(rt.manager.getAgent(idOf(rt, 'h')).config.effort).toBe('low');
  });
});

describe('workerModel haiku', () => {
  it('forces Haiku (at low effort, like a chosen Haiku worker); the note only when the orchestrator asked for another model', async () => {
    const { rt, svc, boss } = setup({ workerModel: 'haiku' });
    expect(svc.spawn(boss, { name: 'a', task: 'hang', model: 'sonnet' })).toBe(started('a') + NOTE('haiku'));
    expect(svc.spawn(boss, { name: 'b', task: 'hang' })).toBe(started('b'));
    expect(svc.spawn(boss, { name: 'c', task: 'hang', model: 'haiku' })).toBe(started('c'));
    for (const n of ['a', 'b', 'c']) {
      expect(await launchedModel(rt, n)).toBe('claude-haiku-5-5');
      expect(rt.manager.getAgent(idOf(rt, n)).config).toMatchObject({ model: 'claude-haiku-5-5', effort: 'low' });
    }
  });

  it('applies to test writers too', async () => {
    const { rt, svc, boss } = setup({ workerModel: 'haiku', testWriter: true });
    expect(svc.spawn(boss, { name: 't', task: 'hang', kind: 'tests', model: 'sonnet' })).toBe(started('t') + NOTE('haiku'));
    expect(await launchedModel(rt, 't')).toBe('claude-haiku-5-5');
  });
});

describe('workerModel sonnet', () => {
  it('forces Sonnet over a Haiku request, with the note; the worker gets what a chosen Sonnet worker gets', async () => {
    const { rt, svc, boss } = setup({ workerModel: 'sonnet' });
    expect(svc.spawn(boss, { name: 'a', task: 'hang', model: 'haiku' })).toBe(started('a') + NOTE('sonnet'));
    expect(svc.spawn(boss, { name: 'b', task: 'hang', model: 'sonnet' })).toBe(started('b'));
    expect(await launchedModel(rt, 'a')).toBe('claude-sonnet-5-5');
    expect(rt.manager.getAgent(idOf(rt, 'a')).config).toMatchObject({ model: 'claude-sonnet-5-5', effort: null });
    expect(rt.manager.getAgent(idOf(rt, 'b')).config).toMatchObject({ model: 'claude-sonnet-5-5', effort: null });
  });
});

describe('workerModel and the rest of spawn', () => {
  it('an invalid model from the orchestrator is still refused under every setting', () => {
    for (const workerModel of ['auto', 'sonnet', 'haiku']) {
      const { rt, svc, boss } = setup({ workerModel });
      expect(svc.spawn(boss, { name: 'x', task: 'hang', model: 'opus' })).toBe('error: model must be one of haiku, sonnet');
      expect(rt.manager.listAgents().map((a) => a.config.name)).toEqual(['boss']);
    }
  });

  it("a review worker keeps the orchestrator's choice (Sonnet when none), with no note", async () => {
    for (const workerModel of ['haiku', 'sonnet'] as const) {
      const { rt, svc, boss } = setup({ workerModel, reviewWorkers: true });
      const other = workerModel === 'haiku' ? 'sonnet' : 'haiku';
      expect(svc.spawn(boss, { name: 'r1', task: 'hang', kind: 'review', model: other })).toBe(started('r1'));
      expect(svc.spawn(boss, { name: 'r2', task: 'hang', kind: 'review' })).toBe(started('r2'));
      expect(await launchedModel(rt, 'r1')).toBe(`claude-${other}-5-5`);
      expect(await launchedModel(rt, 'r2')).toBe('claude-sonnet-5-5');
    }
  });
});

describe('workerModel setting', () => {
  it('parseUpdateSettings accepts the three values and rejects others', () => {
    for (const v of ['auto', 'sonnet', 'haiku']) expect(parseUpdateSettings({ workerModel: v })).toEqual({ workerModel: v });
    for (const v of ['opus', '', null, 1, 'Haiku']) expect(() => parseUpdateSettings({ workerModel: v })).toThrow(/workerModel/);
  });

  it("defaults to 'auto', is read back and passed to the console, and an invalid stored value reads as 'auto'", () => {
    const { rt } = setup();
    expect(rt.manager.getSettings().workerModel).toBe('auto');
    expect(rt.manager.qualitySettings().workerModel).toBe('auto');
    rt.manager.updateSettings(parseUpdateSettings({ workerModel: 'haiku' }));
    expect(rt.manager.getSettings().workerModel).toBe('haiku');
    expect(rt.manager.qualitySettings().workerModel).toBe('haiku');
    rt.store.setSetting('workerModel', 'opus');
    expect(rt.manager.getSettings().workerModel).toBe('auto');
  });

  it('a stored value survives a new runtime on the same data dir', async () => {
    process.env.LOG_LEVEL = 'silent';
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-worker-model-'));
    const dbFile = path.join(dataDir, 'console.db');
    const first = makeRuntime({ dbFile, dataDir });
    first.manager.updateSettings({ workerModel: 'sonnet' });
    await first.manager.shutdown();
    first.store.close();
    const again = makeRuntime({ dbFile, dataDir });
    runtimes.push(again); // its cleanup removes the shared data dir
    expect(again.manager.getSettings().workerModel).toBe('sonnet');
  });
});
