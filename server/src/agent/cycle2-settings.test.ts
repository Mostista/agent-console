import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, type TestRuntime } from '../../test/helpers.js';
import { parseUpdateSettings } from '../validate.js';

const DEFAULTS = {
  orchestratorCacheTtl: '1h',
  orchestratorEffort: 'default',
  orchestratorAdvisor: 'off',
  boardAuto: true,
  textFirstChecks: true,
  briefLimit: 0,
  briefSchema: true,
  gate: 'report',
  gateCommand: '',
  ownership: 'block',
  reviewWorkers: false,
  testWriter: false,
  stallRule: true,
  claimGuard: true,
  teamShapes: false,
};

describe('cycle 2 settings: parseUpdateSettings', () => {
  it('accepts every valid value', () => {
    const all = {
      orchestratorCacheTtl: '5m',
      orchestratorEffort: 'low',
      orchestratorAdvisor: 'opus',
      boardAuto: true,
      textFirstChecks: true,
      briefLimit: 300,
      briefSchema: true,
      gate: 'report+finish',
      gateCommand: 'npm test',
      ownership: 'block',
      reviewWorkers: true,
      testWriter: true,
      stallRule: true,
      claimGuard: true,
      teamShapes: true,
    };
    expect(parseUpdateSettings(all)).toEqual(all);
    expect(parseUpdateSettings({ orchestratorEffort: 'medium' })).toEqual({ orchestratorEffort: 'medium' });
    expect(parseUpdateSettings({ gate: 'report' })).toEqual({ gate: 'report' });
    expect(parseUpdateSettings({ ownership: 'warn' })).toEqual({ ownership: 'warn' });
    expect(parseUpdateSettings({ briefLimit: 0 })).toEqual({ briefLimit: 0 });
    expect(parseUpdateSettings({ briefLimit: 4000 })).toEqual({ briefLimit: 4000 });
    expect(parseUpdateSettings({ gateCommand: '  npm test  ' })).toEqual({ gateCommand: 'npm test' });
    expect(parseUpdateSettings({ gateCommand: '' })).toEqual({ gateCommand: '' });
    expect(parseUpdateSettings({ gateCommand: 'x'.repeat(500) })).toEqual({ gateCommand: 'x'.repeat(500) });
  });

  it('rejects a wrong enum value', () => {
    expect(() => parseUpdateSettings({ orchestratorCacheTtl: '2h' })).toThrow(/orchestratorCacheTtl/);
    expect(() => parseUpdateSettings({ orchestratorEffort: 'high' })).toThrow(/orchestratorEffort/);
    expect(() => parseUpdateSettings({ orchestratorAdvisor: 'sonnet' })).toThrow(/orchestratorAdvisor/);
    expect(() => parseUpdateSettings({ gate: 'finish' })).toThrow(/gate/);
    expect(() => parseUpdateSettings({ ownership: 'deny' })).toThrow(/ownership/);
  });

  it('rejects a briefLimit that is neither 0 nor 300..4000', () => {
    for (const n of [100, 299, 4001, -1, 350.5, '500', null, NaN]) expect(() => parseUpdateSettings({ briefLimit: n })).toThrow(/briefLimit/);
  });

  it('rejects a gateCommand over 500 characters or not a string', () => {
    expect(() => parseUpdateSettings({ gateCommand: 'x'.repeat(600) })).toThrow(/gateCommand/);
    expect(() => parseUpdateSettings({ gateCommand: 5 })).toThrow(/gateCommand/);
  });

  it('rejects a flag that is not a boolean', () => {
    for (const key of ['boardAuto', 'textFirstChecks', 'briefSchema', 'reviewWorkers', 'testWriter', 'stallRule', 'claimGuard', 'teamShapes']) {
      expect(() => parseUpdateSettings({ [key]: 'yes' })).toThrow(new RegExp(key));
      expect(() => parseUpdateSettings({ [key]: 1 })).toThrow(new RegExp(key));
    }
  });
});

describe('cycle 2 settings: manager', () => {
  const runtimes: TestRuntime[] = [];
  afterEach(async () => {
    await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
  });
  const setup = () => {
    const rt = makeRuntime({ productDefaults: true });
    runtimes.push(rt);
    return rt;
  };

  it('defaults of every new setting (cycle 2 decisions: the seven winners are on), and each can be switched off again', () => {
    const s = setup().manager.getSettings();
    expect(s).toMatchObject(DEFAULTS);
    expect(s.orchestratorTools).toBe('coordinator');
    expect(s.workerCacheTtl).toBe('5m');
    const rt = setup();
    rt.manager.updateSettings(parseUpdateSettings({ boardAuto: false, textFirstChecks: false, briefSchema: false, gate: 'off', ownership: 'off', stallRule: false, claimGuard: false }));
    expect(rt.manager.getSettings()).toMatchObject({ boardAuto: false, textFirstChecks: false, briefSchema: false, gate: 'off', ownership: 'off', stallRule: false, claimGuard: false });
  });

  it('stores and reads each setting back', () => {
    const rt = setup();
    const patch = {
      orchestratorCacheTtl: '5m',
      orchestratorEffort: 'low',
      orchestratorAdvisor: 'opus',
      boardAuto: true,
      textFirstChecks: true,
      briefLimit: 1200,
      briefSchema: true,
      gate: 'report+finish',
      gateCommand: 'npm run typecheck',
      ownership: 'warn',
      reviewWorkers: true,
      testWriter: true,
      stallRule: true,
      claimGuard: true,
      teamShapes: true,
    } as const;
    rt.manager.updateSettings(parseUpdateSettings(patch));
    expect(rt.manager.getSettings()).toMatchObject(patch);
    rt.manager.updateSettings(parseUpdateSettings({ boardAuto: false, briefLimit: 0, gateCommand: '' }));
    expect(rt.manager.getSettings()).toMatchObject({ boardAuto: false, briefLimit: 0, gateCommand: '' });
  });
});
