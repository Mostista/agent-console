import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, type TestRuntime } from '../../test/helpers.js';
import { parseUpdateSettings } from '../validate.js';

const DEFAULTS = {
  orchestratorModel: 'claude-sonnet-5-5',
  finishWaits: true,
  reviewerRuns: true,
  evaluator: 'off',
  advisorPrompt: false,
  workerEffort: 'default',
};

describe('cycle 3 settings: parseUpdateSettings', () => {
  it('accepts every valid value', () => {
    const all = { orchestratorModel: 'claude-sonnet-5-5', finishWaits: false, reviewerRuns: false, evaluator: 'firstFinish', advisorPrompt: true, workerEffort: 'low' };
    expect(parseUpdateSettings(all)).toEqual(all);
    expect(parseUpdateSettings({ orchestratorModel: 'claude-opus-5-5' })).toEqual({ orchestratorModel: 'claude-opus-5-5' });
    expect(parseUpdateSettings({ workerEffort: 'medium' })).toEqual({ workerEffort: 'medium' });
    expect(parseUpdateSettings({ evaluator: 'off' })).toEqual({ evaluator: 'off' });
  });

  it('rejects a wrong enum value', () => {
    expect(() => parseUpdateSettings({ orchestratorModel: 'opus' })).toThrow(/orchestratorModel/);
    expect(() => parseUpdateSettings({ orchestratorModel: 'claude-haiku-5-5' })).toThrow(/orchestratorModel/);
    expect(() => parseUpdateSettings({ evaluator: 'always' })).toThrow(/evaluator/);
    expect(() => parseUpdateSettings({ workerEffort: 'high' })).toThrow(/workerEffort/);
  });

  it('rejects a flag that is not a boolean', () => {
    for (const key of ['finishWaits', 'reviewerRuns', 'advisorPrompt']) {
      expect(() => parseUpdateSettings({ [key]: 'yes' })).toThrow(new RegExp(key));
      expect(() => parseUpdateSettings({ [key]: 0 })).toThrow(new RegExp(key));
    }
  });
});

describe('cycle 3 settings: manager', () => {
  const runtimes: TestRuntime[] = [];
  afterEach(async () => {
    await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
  });
  const setup = (productDefaults = true) => {
    const rt = makeRuntime({ productDefaults });
    runtimes.push(rt);
    return rt;
  };

  it('product defaults, and the test helper pins the true ones off', () => {
    expect(setup().manager.getSettings()).toMatchObject(DEFAULTS);
    expect(setup(false).manager.getSettings()).toMatchObject({ ...DEFAULTS, finishWaits: false, reviewerRuns: false });
  });

  it('stores and reads each setting back; an invalid stored value falls back to the default', () => {
    const rt = setup();
    const patch = { orchestratorModel: 'claude-sonnet-5-5', finishWaits: false, reviewerRuns: false, evaluator: 'firstFinish', advisorPrompt: true, workerEffort: 'medium' } as const;
    rt.manager.updateSettings(parseUpdateSettings(patch));
    expect(rt.manager.getSettings()).toMatchObject(patch);
    rt.store.setSetting('orchestratorModel', 'gpt');
    rt.store.setSetting('evaluator', 'x');
    rt.store.setSetting('workerEffort', 'x');
    expect(rt.manager.getSettings()).toMatchObject({ orchestratorModel: 'claude-sonnet-5-5', evaluator: 'off', workerEffort: 'default' });
  });
});
