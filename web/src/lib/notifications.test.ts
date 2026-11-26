import { describe, expect, it } from 'vitest';
import { DEFAULT_NOTIFICATIONS } from '@console/shared';
import type { AgentSummary, InboxItem, NotificationSettings, TimelineEvent, UsageLimit, UsageSummary } from '@console/shared';
import { clampEvery, clip, createEngine, decide, isAway, normalizeNotifications, observeAgents, observeInbox, observeTimeline, observeUsage } from './notifications';

const T0 = Date.parse('2026-10-31T12:00:00.000Z');
const iso = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();

function agent(id: string, over: { state?: AgentSummary['status']['state']; error?: string | null; finishedAt?: string; outcome?: string } = {}): AgentSummary {
  return {
    config: { id, name: id.toUpperCase(), role: 'worker', customRole: null, fallbackModel: null, fastMode: false, model: 'claude-haiku-5-5', effort: 'medium', mode: 'lean', handoffThreshold: 100_000, sprite: 'knight', systemPrompt: '', reportsTo: null, cwd: null },
    status: {
      agentId: id, state: over.state ?? 'waiting', generation: 1, sessionId: null, contextTokens: 0, contextWindow: null, handoffThreshold: 100_000, tokensUsedTotal: 0, tokensThisGen: 0,
      costUsd: 0, fastMode: null, queued: 0, paused: false, work: over.state === 'error' ? 'error' : 'ready', interrupted: null, board: null, error: over.error ?? null, updatedAt: iso(0),
    },
    finished: over.finishedAt ? { at: over.finishedAt, durationMs: 1000, tokens: 10, report: { outcome: over.outcome ?? 'Did the thing.', workedWith: [], decisions: [], source: 'agent' } } : null,
  };
}

const map = (...agents: AgentSummary[]): Record<string, AgentSummary> => Object.fromEntries(agents.map((a) => [a.config.id, a]));

function item(id: string, over: Partial<InboxItem> = {}): InboxItem {
  return { id, agentId: 'a', kind: 'approval', title: 'Bash', detail: 'ls', tool: 'Bash', status: 'pending', comment: null, createdAt: iso(500), resolvedAt: null, blocking: true, agentSays: null, longInput: false, deliveryFailed: false, ...over };
}

const settings = (over: Partial<NotificationSettings> = {}): NotificationSettings => ({ ...DEFAULT_NOTIFICATIONS, ...over });

describe('settings', () => {
  it('fills missing or partial settings from the defaults', () => {
    expect(normalizeNotifications(undefined)).toEqual(DEFAULT_NOTIFICATIONS);
    expect(normalizeNotifications(null)).toEqual(DEFAULT_NOTIFICATIONS);
    const n = normalizeNotifications({ finished: { enabled: false } as never, milestones: { every: 12 } as never, when: 'always' });
    expect(n.finished).toEqual({ enabled: false, sound: false });
    expect(n.waiting).toEqual(DEFAULT_NOTIFICATIONS.waiting);
    expect(n.milestones).toEqual({ ...DEFAULT_NOTIFICATIONS.milestones, every: 12 });
    expect(n.when).toBe('always');
  });

  it('rejects bad values instead of passing them on', () => {
    const n = normalizeNotifications({ when: 'sometimes' as never, milestones: { enabled: true, sound: false, every: 0, scope: 'galaxy' as never } });
    expect(n.when).toBe('away');
    expect(n.milestones).toEqual({ enabled: true, sound: false, every: 1, scope: 'team' });
  });

  it('clamps "every" to 1..100 as a whole number', () => {
    expect(clampEvery(0)).toBe(1);
    expect(clampEvery(250)).toBe(100);
    expect(clampEvery(7.6)).toBe(8);
    expect(clampEvery('12')).toBe(12);
    expect(clampEvery(Number.NaN)).toBe(5);
    expect(clampEvery('')).toBe(1); // Number('') is 0
  });
});

describe('isAway / decide', () => {
  const cand = (kind: 'waiting' | 'finished' | 'anyRequest' | 'errors' | 'milestones') => ({ key: kind, kind, title: kind, body: '', target: { kind: 'none' } as const });

  it('away means a hidden tab or a window without focus', () => {
    expect(isAway({ hidden: false, focused: true })).toBe(false);
    expect(isAway({ hidden: true, focused: true })).toBe(true);
    expect(isAway({ hidden: false, focused: false })).toBe(true);
  });

  it('with When = away, nothing shows while the console is in view', () => {
    expect(decide([cand('waiting')], settings(), false)).toEqual([]);
    expect(decide([cand('waiting')], settings(), true)).toHaveLength(1);
  });

  it('with When = always it shows while in view too', () => {
    expect(decide([cand('waiting')], settings({ when: 'always' }), false)).toHaveLength(1);
  });

  it('drops rules that are off and carries each rule\'s own sound flag', () => {
    const s = settings({ when: 'always', waiting: { enabled: true, sound: true }, finished: { enabled: true, sound: false }, anyRequest: { enabled: false, sound: true }, errors: { enabled: false, sound: false } });
    const out = decide([cand('waiting'), cand('finished'), cand('anyRequest'), cand('errors')], s, true);
    expect(out.map((n) => [n.kind, n.sound])).toEqual([
      ['waiting', true],
      ['finished', false],
    ]);
  });
});

describe('clip', () => {
  it('collapses whitespace and cuts long text at a word with an ellipsis', () => {
    expect(clip('  a\n\nb   c ')).toBe('a b c');
    const out = clip('word '.repeat(60));
    expect(out.length).toBeLessThanOrEqual(121);
    expect(out.endsWith('…')).toBe(true);
    expect(out).not.toMatch(/wor…$/);
  });
  it('cuts a long unbroken string hard', () => {
    expect(clip('x'.repeat(300))).toBe(`${'x'.repeat(120)}…`);
  });
});

describe('observeInbox', () => {
  const agents = map(agent('a'));

  it('a new blocking item is a "waiting" candidate with the agent\'s own description', () => {
    const e = createEngine(T0);
    const out = observeInbox(e, { i1: item('i1', { agentSays: 'Create the folder' }) }, agents);
    expect(out).toEqual([{ key: 'inbox:i1', kind: 'waiting', title: 'A is waiting on you', body: 'Create the folder', target: { kind: 'inbox' } }]);
  });

  it('a new non-blocking item is an "anyRequest" candidate', () => {
    const e = createEngine(T0);
    const out = observeInbox(e, { q: item('q', { kind: 'question', blocking: false, title: 'Use tabs or spaces?' }) }, agents);
    expect(out).toMatchObject([{ kind: 'anyRequest', title: 'A asks', body: 'Use tabs or spaces?' }]);
  });

  it('never reports the same item twice, however often the inbox is replayed', () => {
    const e = createEngine(T0);
    const inbox = { i1: item('i1') };
    expect(observeInbox(e, inbox, agents)).toHaveLength(1);
    expect(observeInbox(e, inbox, agents)).toHaveLength(0);
    expect(observeInbox(e, { ...inbox, i1: { ...inbox.i1 } }, agents)).toHaveLength(0); // reconnect: same item, new object
  });

  it('items that were already there when the page opened do not notify', () => {
    const e = createEngine(T0);
    expect(observeInbox(e, { old: item('old', { createdAt: iso(-60_000) }) }, agents)).toEqual([]);
    // and they stay quiet when the same item is replayed later
    expect(observeInbox(e, { old: item('old', { createdAt: iso(-60_000) }) }, agents)).toEqual([]);
  });

  it('items that are already answered, and console notes, never notify', () => {
    const e = createEngine(T0);
    const inbox = { done: item('done', { status: 'approved' }), note: item('note', { kind: 'system', blocking: false, status: 'pending' }) };
    expect(observeInbox(e, inbox, agents)).toEqual([]);
  });

  it('an item that arrives pending after being seen resolved is not reported when it resolves', () => {
    const e = createEngine(T0);
    observeInbox(e, { i1: item('i1') }, agents);
    expect(observeInbox(e, { i1: item('i1', { status: 'approved', resolvedAt: iso(900) }) }, agents)).toEqual([]);
  });
});

describe('observeAgents: finished', () => {
  it('reports an agent whose finished becomes set, with the first ~120 characters of its outcome', () => {
    const e = createEngine(T0);
    observeAgents(e, map(agent('a'), agent('b')));
    const long = 'Wrote the migration and ran it against staging. '.repeat(6);
    const out = observeAgents(e, map(agent('a', { finishedAt: iso(1000), outcome: long }), agent('b')));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'finished', title: 'A finished', target: { kind: 'agent', agentId: 'a' } });
    expect(out[0]!.body.length).toBeLessThanOrEqual(121);
    expect(out[0]!.body.startsWith('Wrote the migration')).toBe(true);
  });

  it('does not report agents that were already finished when first seen (page load, reconnect of a new agent)', () => {
    const e = createEngine(T0);
    expect(observeAgents(e, map(agent('a', { finishedAt: iso(-5000) })))).toEqual([]);
    expect(observeAgents(e, map(agent('a', { finishedAt: iso(-5000) })))).toEqual([]);
  });

  it('does not report twice for the same finish, but does for a revive and a second finish', () => {
    const e = createEngine(T0);
    observeAgents(e, map(agent('a')));
    expect(observeAgents(e, map(agent('a', { finishedAt: iso(1000) })))).toHaveLength(1);
    expect(observeAgents(e, map(agent('a', { finishedAt: iso(1000) })))).toHaveLength(0);
    expect(observeAgents(e, map(agent('a')))).toHaveLength(0); // revived
    expect(observeAgents(e, map(agent('a', { finishedAt: iso(9000) })))).toHaveLength(1);
  });

  it('a finish that happened while the page was disconnected is reported once, on the resync', () => {
    const e = createEngine(T0);
    observeAgents(e, map(agent('a')));
    // (offline) ... resync brings the agent back finished
    expect(observeAgents(e, map(agent('a', { finishedAt: iso(30_000) })))).toHaveLength(1);
  });

  it('uses a plain line when the outcome is empty', () => {
    const e = createEngine(T0);
    observeAgents(e, map(agent('a')));
    expect(observeAgents(e, map(agent('a', { finishedAt: iso(1), outcome: '  ' })))[0]!.body).toBe('Marked as finished.');
  });
});

describe('observeAgents: delivered', () => {
  const delivered = (id: string, at: string, over: { outcome?: string; selfRound?: number; work?: AgentSummary['status']['work']; continued?: boolean } = {}): AgentSummary => {
    const a = agent(id);
    a.delivered = { at, durationMs: 1000, tokens: 10, report: { outcome: over.outcome ?? 'Shipped the page.', workedWith: [], decisions: [], source: 'agent' }, ...(over.continued ? { continued: true } : {}) };
    a.selfRound = over.selfRound ?? 0;
    a.status.work = over.work ?? 'delivered';
    return a;
  };

  it('a new delivery the agent rests on notifies under the finished rule', () => {
    const e = createEngine(T0);
    observeAgents(e, map(agent('a')));
    const out = observeAgents(e, map(delivered('a', iso(1000))));
    expect(out).toEqual([{ key: `delivered:a:${iso(1000)}`, kind: 'finished', title: 'A delivered', body: 'Shipped the page.', target: { kind: 'agent', agentId: 'a' } }]);
    expect(observeAgents(e, map(delivered('a', iso(1000))))).toEqual([]);
    expect(observeAgents(e, map(delivered('a', iso(5000))))).toHaveLength(1); // the next round's delivery
    expect(observeAgents(e, map(delivered('a', iso(9000), { outcome: ' ' })))[0]!.body).toBe('Handed in its report.');
  });

  it('is skipped when the console sent the agent on from it, and not reported later', () => {
    const e = createEngine(T0);
    observeAgents(e, map(agent('a')));
    expect(observeAgents(e, map(delivered('a', iso(1000), { selfRound: 1, work: 'working', continued: true })))).toEqual([]);
    expect(observeAgents(e, map(delivered('a', iso(1000), { selfRound: 1, work: 'delivered', continued: true })))).toEqual([]);
  });

  it('the last delivery of a chain notifies although the agent is still seen working in a round of its own', () => {
    const e = createEngine(T0);
    observeAgents(e, map(agent('a')));
    // the server announces it from inside the turn end: the state is still "working" and the count is at its limit
    expect(observeAgents(e, map(delivered('a', iso(2000), { selfRound: 3, work: 'working' })))).toHaveLength(1);
  });

  it('a delivery already there on first look stays silent', () => {
    const e = createEngine(T0);
    expect(observeAgents(e, map(delivered('a', iso(-5000))))).toEqual([]);
    expect(observeAgents(e, map(delivered('a', iso(-5000))))).toEqual([]);
  });
});

describe('observeAgents: errors', () => {
  it('reports an agent that enters the error state, with the first line of the error', () => {
    const e = createEngine(T0);
    observeAgents(e, map(agent('a', { state: 'working' })));
    const out = observeAgents(e, map(agent('a', { state: 'error', error: 'claude exited with code 1\nstack...' })));
    expect(out).toMatchObject([{ kind: 'errors', title: 'A hit an error', body: 'claude exited with code 1' }]);
  });

  it('reports once per crash, not on every update while it stays in error', () => {
    const e = createEngine(T0);
    observeAgents(e, map(agent('a', { state: 'working' })));
    expect(observeAgents(e, map(agent('a', { state: 'error' })))).toHaveLength(1);
    expect(observeAgents(e, map(agent('a', { state: 'error' })))).toHaveLength(0);
    observeAgents(e, map(agent('a', { state: 'working' })));
    expect(observeAgents(e, map(agent('a', { state: 'error' })))).toHaveLength(1); // crashed again
  });

  it('an agent that is already in error when first seen stays quiet', () => {
    const e = createEngine(T0);
    expect(observeAgents(e, map(agent('a', { state: 'error' })))).toEqual([]);
  });
});

describe('observeUsage', () => {
  const usage = (five: number | null, seven: number | null = 0.1, fiveResets = iso(3_600_000), sevenResets = iso(86_400_000)): UsageSummary => ({
    pastHourTokens: 0,
    windows: {
      fiveHour: five === null ? null : { utilization: five, resetsAt: fiveResets },
      sevenDay: seven === null ? null : { utilization: seven, resetsAt: sevenResets },
      updatedAt: iso(0),
    },
    perAgent: [],
    limit: null,
    teamPaused: false,
    resumeAfterRestart: null,
  });

  it('fires when the 5-hour window crosses 90%, once', () => {
    const e = createEngine(T0);
    expect(observeUsage(e, usage(0.5))).toEqual([]);
    const out = observeUsage(e, usage(0.91));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'errors', target: { kind: 'none' } });
    expect(out[0]!.body).toMatch(/^91% of the 5-hour limit used/);
    expect(observeUsage(e, usage(0.93))).toEqual([]);
    expect(observeUsage(e, usage(0.99))).toEqual([]);
  });

  it('the weekly window is tracked on its own', () => {
    const e = createEngine(T0);
    observeUsage(e, usage(0.5, 0.5));
    const out = observeUsage(e, usage(0.5, 0.92));
    expect(out).toHaveLength(1);
    expect(out[0]!.body).toMatch(/weekly limit/);
  });

  it('a window that is already above 90% when first seen is not news', () => {
    const e = createEngine(T0);
    expect(observeUsage(e, usage(0.95))).toEqual([]);
    expect(observeUsage(e, usage(0.96))).toEqual([]);
  });

  it('jitter around the line does not repeat, but a new window warns again', () => {
    const e = createEngine(T0);
    observeUsage(e, usage(0.5));
    expect(observeUsage(e, usage(0.91))).toHaveLength(1);
    expect(observeUsage(e, usage(0.89))).toEqual([]);
    expect(observeUsage(e, usage(0.91))).toEqual([]); // 89 -> 91 is the same window
    // the window resets: low usage, later reset time
    expect(observeUsage(e, usage(0.05, 0.1, iso(5 * 3_600_000)))).toEqual([]);
    expect(observeUsage(e, usage(0.92, 0.1, iso(5 * 3_600_000)))).toHaveLength(1);
  });

  it('a reset time that moves forward starts a new window even if usage stayed high', () => {
    const e = createEngine(T0);
    observeUsage(e, usage(0.5));
    expect(observeUsage(e, usage(0.9))).toHaveLength(1);
    expect(observeUsage(e, usage(0.9, 0.1, iso(6 * 3_600_000)))).toHaveLength(1);
  });

  it('handles missing data', () => {
    const e = createEngine(T0);
    expect(observeUsage(e, null)).toEqual([]);
    expect(observeUsage(e, usage(null, null))).toEqual([]);
  });

  describe('signed out', () => {
    const out = (kind: UsageLimit['kind'] | null, since = iso(1000)): UsageSummary => ({ ...usage(0.1), limit: kind === null ? null : { kind, since, resetsAt: iso(31_000) } });

    it('fires once on entering, not again while it lasts, again after it left and came back', () => {
      const e = createEngine(T0);
      expect(observeUsage(e, out(null))).toEqual([]);
      const first = observeUsage(e, out('signed_out'));
      expect(first).toEqual([
        { key: `signed_out:${iso(1000)}`, kind: 'errors', title: 'Claude is signed out', body: 'Run claude auth login in a terminal. Everything waits until then.', target: { kind: 'none' } },
      ]);
      expect(observeUsage(e, out('signed_out'))).toEqual([]);
      expect(observeUsage(e, out(null))).toEqual([]);
      expect(observeUsage(e, out('signed_out', iso(90_000)))).toMatchObject([{ key: `signed_out:${iso(90_000)}`, title: 'Claude is signed out' }]);
    });

    it('a sign-out already in force at the first look is not news', () => {
      const e = createEngine(T0);
      expect(observeUsage(e, out('signed_out'))).toEqual([]);
      expect(observeUsage(e, out('signed_out'))).toEqual([]);
    });

    it('a lost connection never notifies, and going from offline to signed out does', () => {
      const e = createEngine(T0);
      observeUsage(e, out(null));
      expect(observeUsage(e, out('offline'))).toEqual([]);
      expect(observeUsage(e, out('signed_out', iso(5000)))).toHaveLength(1);
    });
  });
});

describe('observeTimeline: board items done', () => {
  const agents = map(agent('a'), agent('b'));
  let n = 0;
  const ms = (agentId: string, over: Partial<TimelineEvent> = {}): TimelineEvent => ({ id: `m${++n}`, agentId, at: iso(1000), kind: 'milestone', text: `Done ${n} of 9: item ${n}`, ...over });
  const team = (every: number): NotificationSettings => settings({ milestones: { enabled: true, sound: false, every, scope: 'team' } });
  const per = (every: number): NotificationSettings => settings({ milestones: { enabled: true, sound: false, every, scope: 'agent' } });

  it('team-wide: fires every X done items across all agents', () => {
    const e = createEngine(T0);
    const s = team(3);
    expect(observeTimeline(e, ms('a'), s, agents)).toEqual([]);
    expect(observeTimeline(e, ms('b'), s, agents)).toEqual([]);
    const out = observeTimeline(e, ms('a'), s, agents);
    expect(out).toMatchObject([{ kind: 'milestones', title: '3 more board items done', target: { kind: 'agent', agentId: 'a' } }]);
    expect(observeTimeline(e, ms('b'), s, agents)).toEqual([]);
    expect(observeTimeline(e, ms('b'), s, agents)).toEqual([]);
    expect(observeTimeline(e, ms('b'), s, agents)).toHaveLength(1);
  });

  it('per agent: each agent has its own count', () => {
    const e = createEngine(T0);
    const s = per(2);
    expect(observeTimeline(e, ms('a'), s, agents)).toEqual([]);
    expect(observeTimeline(e, ms('b'), s, agents)).toEqual([]);
    const out = observeTimeline(e, ms('a'), s, agents);
    expect(out).toMatchObject([{ title: 'A marked 2 more board items done', target: { kind: 'agent', agentId: 'a' } }]);
    expect(observeTimeline(e, ms('b'), s, agents)).toHaveLength(1);
  });

  it('every = 1 notifies on each done item', () => {
    const e = createEngine(T0);
    expect(observeTimeline(e, ms('a'), team(1), agents)).toMatchObject([{ title: 'Board item done' }]);
    expect(observeTimeline(e, ms('a'), per(1), agents)).toMatchObject([{ title: 'A marked a board item done' }]);
  });

  it('counts an event once, even if it arrives twice', () => {
    const e = createEngine(T0);
    const s = team(2);
    const first = ms('a');
    expect(observeTimeline(e, first, s, agents)).toEqual([]);
    expect(observeTimeline(e, first, s, agents)).toEqual([]); // duplicate delivery
    expect(observeTimeline(e, ms('a'), s, agents)).toHaveLength(1);
  });

  it('ignores other kinds and history older than the page', () => {
    const e = createEngine(T0);
    const s = team(1);
    expect(observeTimeline(e, ms('a', { kind: 'message_sent' }), s, agents)).toEqual([]);
    expect(observeTimeline(e, ms('a', { at: iso(-3_600_000) }), s, agents)).toEqual([]);
  });

  it('keeps counting while these notifications are off (decide drops them), so turning them on is not a restart', () => {
    const e = createEngine(T0);
    const off = settings({ milestones: { enabled: false, sound: false, every: 2, scope: 'team' } });
    expect(observeTimeline(e, ms('a'), off, agents)).toEqual([]);
    const out = observeTimeline(e, ms('a'), off, agents);
    expect(out).toHaveLength(1);
    expect(decide(out, { ...off, when: 'always' }, true)).toEqual([]);
  });

  it('a changed "every" takes effect from the current count', () => {
    const e = createEngine(T0);
    observeTimeline(e, ms('a'), team(5), agents);
    observeTimeline(e, ms('a'), team(5), agents);
    expect(observeTimeline(e, ms('a'), team(3), agents)).toHaveLength(1); // 3 counted, new limit is 3
  });
});
