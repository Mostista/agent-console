import { describe, expect, it } from 'vitest';
import { AUTO_ROUNDS_MAX, AUTO_ROUNDS_MIN, DEFAULT_AUTO_ROUNDS, DEFAULT_NOTIFICATIONS } from '@console/shared';
import { parseMessagesQuery, parseNotifications, parseTimelineQuery, parseUpdateAgent, parseUpdateSettings } from './validate.js';

const sprites = ['knight'];
const good = () => structuredClone(DEFAULT_NOTIFICATIONS) as unknown as Record<string, any>;

describe('parseNotifications', () => {
  it('accepts the defaults and a full valid object', () => {
    expect(parseNotifications(good())).toEqual(DEFAULT_NOTIFICATIONS);
    const n = good();
    n.milestones = { enabled: true, sound: true, every: 100, scope: 'agent' };
    n.when = 'always';
    expect(parseNotifications(n)).toEqual(n);
  });

  it('rejects wrong shapes', () => {
    expect(() => parseNotifications(null)).toThrow(/JSON object/);
    expect(() => parseNotifications([])).toThrow(/JSON object/);
    const missing = good();
    delete missing.waiting;
    expect(() => parseNotifications(missing)).toThrow(/waiting is required/);
    expect(() => parseNotifications({ ...good(), extra: 1 })).toThrow(/unknown field "extra"/);
    expect(() => parseNotifications({ ...good(), finished: { enabled: true, sound: false, loud: true } })).toThrow(/unknown field "loud"/);
    expect(() => parseNotifications({ ...good(), finished: 'yes' })).toThrow(/must be an object/);
    expect(() => parseNotifications({ ...good(), finished: { enabled: true } })).toThrow(/finished.sound must be true or false/);
  });

  it('rejects non-booleans', () => {
    expect(() => parseNotifications({ ...good(), waiting: { enabled: 'yes', sound: true } })).toThrow(/waiting.enabled must be true or false/);
    expect(() => parseNotifications({ ...good(), errors: { enabled: true, sound: 1 } })).toThrow(/errors.sound/);
  });

  it('checks every is an integer from 1 to 100, scope and when', () => {
    const withMilestones = (patch: Record<string, unknown>) => ({ ...good(), milestones: { ...good().milestones, ...patch } });
    for (const every of [0, 101, 2.5, '5', null, NaN]) expect(() => parseNotifications(withMilestones({ every }))).toThrow(/every must be an integer between 1 and 100/);
    expect(parseNotifications(withMilestones({ every: 1 })).milestones.every).toBe(1);
    expect(() => parseNotifications(withMilestones({ scope: 'all' }))).toThrow(/scope must be one of: team, agent/);
    expect(() => parseNotifications({ ...good(), when: 'never' })).toThrow(/when must be one of: away, always/);
    const noEvery = good();
    delete noEvery.milestones.every;
    expect(() => parseNotifications(noEvery)).toThrow(/every/);
  });
});

describe('parseUpdateSettings', () => {
  it('accepts notifications alone and validates them', () => {
    expect(parseUpdateSettings({ notifications: good() })).toEqual({ notifications: DEFAULT_NOTIFICATIONS });
    expect(() => parseUpdateSettings({ notifications: { ...good(), when: 'x' } })).toThrow(/when/);
  });

  it('accepts exactly the remaining settings', () => {
    const all = {
      permissionMode: 'manual',
      messagePolicy: 'team',
      workspaceDir: process.cwd(),
      maxConcurrentAgents: 8,
      weeklyCutoff: 0.9,
      workerModel: 'claude-haiku-5-5',
      workerEffort: 'low',
      autoRounds: 2,
      notifications: good(),
    };
    expect(parseUpdateSettings(all)).toMatchObject({ ...all, notifications: DEFAULT_NOTIFICATIONS });
  });

  it('rejects a removed setting like any unknown key', () => {
    for (const key of ['reportBatch', 'briefSchema', 'orchestratorTools', 'tokenTools', 'gate', 'workerMaxTurns', 'teamActions', 'evaluator']) {
      expect(() => parseUpdateSettings({ [key]: true }), key).toThrow(new RegExp(`unknown field "${key}"`));
    }
  });

  it('workerModel must be the id of a known model, workerEffort one of the five levels', () => {
    for (const workerModel of ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5']) expect(parseUpdateSettings({ workerModel })).toEqual({ workerModel });
    for (const workerModel of ['claude-nonsense-9', 'sonnet', 'haiku', 'auto', '', 5]) expect(() => parseUpdateSettings({ workerModel }), String(workerModel)).toThrow(/workerModel must be one of/);
    for (const workerEffort of ['low', 'medium', 'high', 'xhigh', 'max']) expect(parseUpdateSettings({ workerEffort })).toEqual({ workerEffort });
    for (const workerEffort of ['default', 'none', 3]) expect(() => parseUpdateSettings({ workerEffort })).toThrow(/workerEffort must be one of/);
  });

  it('autoRounds is an integer from AUTO_ROUNDS_MIN to AUTO_ROUNDS_MAX', () => {
    for (const autoRounds of [AUTO_ROUNDS_MIN, 1, DEFAULT_AUTO_ROUNDS, AUTO_ROUNDS_MAX]) expect(parseUpdateSettings({ autoRounds })).toEqual({ autoRounds });
    for (const autoRounds of [-1, AUTO_ROUNDS_MAX + 1, 1.5, '3', null, true]) {
      expect(() => parseUpdateSettings({ autoRounds }), String(autoRounds)).toThrow(/autoRounds must be an integer between 0 and 10/);
    }
  });
});

describe('parseUpdateAgent: position', () => {
  it('accepts finite numbers or null, alone or with other fields', () => {
    expect(parseUpdateAgent({ position: { x: 1.5, y: -20 } }, sprites)).toEqual({ position: { x: 1.5, y: -20 } });
    expect(parseUpdateAgent({ position: null }, sprites)).toEqual({ position: null });
    expect(parseUpdateAgent({ name: 'n', position: { x: 0, y: 0 } }, sprites)).toEqual({ name: 'n', position: { x: 0, y: 0 } });
  });

  it('rejects anything else', () => {
    for (const position of [{ x: 1 }, { x: '1', y: 2 }, { x: Infinity, y: 0 }, { x: 1, y: 2, z: 3 }, 'x', [], { x: 1e9, y: 0 }]) {
      expect(() => parseUpdateAgent({ position }, sprites)).toThrow(/position|unknown field/);
    }
    expect(() => parseUpdateAgent({ position: undefined }, sprites)).toThrow(/no fields/);
  });
});

describe('query parsers', () => {
  it('messages: a is required, limit defaults to 50 and caps at 200', () => {
    expect(parseMessagesQuery({ a: 'x', b: 'y' })).toEqual({ a: 'x', b: 'y', limit: 50 });
    expect(parseMessagesQuery({ a: 'x', limit: '200' })).toEqual({ a: 'x', b: null, limit: 200 });
    expect(() => parseMessagesQuery({})).toThrow(/a \(an agent id\)/);
    expect(() => parseMessagesQuery({ a: 'x', limit: '201' })).toThrow(/limit/);
    expect(() => parseMessagesQuery({ a: 'x', limit: '0' })).toThrow(/limit/);
    expect(() => parseMessagesQuery({ a: 'x', b: '' })).toThrow(/b must/);
  });

  it('timeline: limit defaults to 200', () => {
    expect(parseTimelineQuery({})).toEqual({ limit: 200 });
    expect(parseTimelineQuery({ limit: '10' })).toEqual({ limit: 10 });
    expect(() => parseTimelineQuery({ limit: 'many' })).toThrow(/limit/);
  });
});
