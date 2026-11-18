import { describe, expect, it } from 'vitest';
import type { AgentConfig, FinishedInfo } from '@console/shared';
import { Store } from './store.js';

// What the store keeps for deliveries: the latest one, the round in progress, the rounds an orchestrator started on its own, and
// the two sums the console reads at a delivery (the team's tokens of the round, the work events since the last report).

const config = (id: string, spawnedBy: string | null = null): AgentConfig => ({
  id, name: id, role: spawnedBy ? 'worker' : 'orchestrator', customRole: null, fallbackModel: null, fastMode: false, model: 'claude-haiku-5-5', effort: 'low',
  mode: 'lean', handoffThreshold: 100000, sprite: 'knight', systemPrompt: '', reportsTo: spawnedBy, cwd: null, spawnedBy, spawned: spawnedBy !== null,
});

const record = (messageId: string, ts: number) => ({ messageId, ts, model: 'm', input: 1, cacheCreation: 10, cacheRead: 100, output: 1000, inputSide: 111, mainLoop: true });

describe('store: deliveries', () => {
  it('a new agent has no delivery, no round and no rounds of its own; each is saved and read back', () => {
    const store = new Store(':memory:');
    store.insertAgent(config('a1'), 't');
    expect(store.getAgent('a1')).toMatchObject({ delivered: null, roundStartedAt: null, selfRounds: 0 });
    const info: FinishedInfo = { at: '2026-11-18T10:00:00.000Z', durationMs: 5000, tokens: 1234, report: { outcome: 'Did it', workedWith: [], decisions: [], source: 'agent', next: ['Review it'] } };
    store.setDelivered('a1', info);
    store.setRoundStartedAt('a1', 1_793_000_000_000);
    store.setSelfRounds('a1', 2);
    expect(store.getAgent('a1')).toMatchObject({ delivered: info, roundStartedAt: 1_793_000_000_000, selfRounds: 2 });
    store.setDelivered('a1', null);
    store.setRoundStartedAt('a1', null);
    expect(store.getAgent('a1')).toMatchObject({ delivered: null, roundStartedAt: null });
    store.close();
  });

  it('tokensOfSince sums all four kinds of the given agents from a time on, or everything', () => {
    const store = new Store(':memory:');
    store.insertAgent(config('boss'), 't');
    store.insertAgent(config('w1', 'boss'), 't');
    store.insertAgent(config('other'), 't');
    store.upsertTokenRecord('boss', 's1', record('m1', 1000));
    store.upsertTokenRecord('w1', 's2', record('m2', 2000));
    store.upsertTokenRecord('w1', 's2', record('m3', 3000));
    store.upsertTokenRecord('other', 's3', record('m4', 3000));
    expect(store.tokensOfSince(['boss', 'w1'], null)).toBe(3 * 1111);
    expect(store.tokensOfSince(['boss', 'w1'], 2000)).toBe(2 * 1111);
    expect(store.tokensOfSince(['boss'], 2000)).toBe(0);
    expect(store.tokensOfSince([], null)).toBe(0);
    store.close();
  });

  it('lastTimelineAt takes several kinds (the later of them); countTimelineSince counts the kinds after a time', () => {
    const store = new Store(':memory:');
    store.insertAgent(config('a1'), 't');
    const ev = (id: string, at: string, kind: 'finished' | 'delivered' | 'spawned' | 'message_sent' | 'started') =>
      store.insertTimelineEvent({ id, agentId: 'a1', at, kind, text: kind });
    expect(store.lastTimelineAt('a1', ['finished', 'delivered'])).toBeNull();
    ev('e1', '2026-11-18T10:00:00.000Z', 'spawned');
    ev('e2', '2026-11-18T10:01:00.000Z', 'finished');
    ev('e3', '2026-11-18T10:02:00.000Z', 'message_sent');
    ev('e4', '2026-11-18T10:03:00.000Z', 'delivered');
    ev('e5', '2026-11-18T10:04:00.000Z', 'started');
    expect(store.lastTimelineAt('a1', 'finished')).toBe('2026-11-18T10:01:00.000Z');
    expect(store.lastTimelineAt('a1', ['finished', 'delivered'])).toBe('2026-11-18T10:03:00.000Z');
    expect(store.countTimelineSince('a1', ['spawned', 'message_sent'], null)).toBe(2);
    expect(store.countTimelineSince('a1', ['spawned', 'message_sent'], '2026-11-18T10:01:00.000Z')).toBe(1);
    expect(store.countTimelineSince('a1', ['spawned', 'message_sent'], '2026-11-18T10:03:00.000Z')).toBe(0);
    store.close();
  });
});
