import type { ResolveInboxRequest } from '@console/shared';
import { describe, expect, it } from 'vitest';
import { SimulatedUser, decide, defaultReply, toResolve, type RunEvents, type UserScript } from './user.js';
import { at } from './testkit.js';
import { inboxItem } from './testkit-interaction.js';

const NONE: RunEvents = { spawn: false, milestones: false, files: false };
const question = (id: string, title: string, options: string[] | null = ['warm', 'cool', 'mono'], over = {}) => inboxItem(id, 'o', { title, options, ...over });
const prompt = (id: string, detail: string) => inboxItem(id, 'o', { kind: 'approval', blocking: true, tool: 'Bash', title: 'Bash', detail });

describe('decide', () => {
  const script: Pick<UserScript, 'delaySec' | 'rules'> = {
    delaySec: 4,
    rules: [
      { name: 'colour', when: { kind: 'question', text: /colou?r/i }, reply: { do: 'text', text: 'burgundy' }, applied: /burgundy/ },
      { name: 'second other', when: { kind: 'question', nth: 2 }, reply: { do: 'skip' }, delaySec: 30 },
      { name: 'rest', when: { kind: 'question', from: 3 }, reply: { do: 'option', index: 2 } },
    ],
  };
  it('first matching rule wins and carries its delay, pattern and comment', () => {
    const d = decide(question('a', 'Which colour scheme?'), script);
    expect(d).toMatchObject({ rule: 'colour', reply: { do: 'text', text: 'burgundy' }, delaySec: 4 });
    expect(d.applied?.source).toBe('burgundy');
  });
  it('nth and from count the items each rule saw, in arrival order', () => {
    const counters = new Map();
    decide(question('a', 'Which layout?'), script, counters); // 1st question: no rule but default
    expect(decide(question('b', 'Which fonts?'), script, counters)).toMatchObject({ rule: 'second other', reply: { do: 'skip' }, delaySec: 30 });
    expect(decide(question('c', 'Which tone?'), script, counters)).toMatchObject({ rule: 'rest' });
    expect(decide(question('c', 'Which tone?'), script, counters)).toMatchObject({ rule: 'rest' }); // the same item twice is the same ordinal
  });
  it('falls back to the default reply', () => {
    expect(decide(question('a', 'Which layout?'), script)).toMatchObject({ rule: 'default', reply: { do: 'option', index: 0 }, delaySec: 4 });
    expect(decide(prompt('p', 'ls'), script).reply).toEqual({ do: 'approve' });
  });
  it('default replies by item type', () => {
    expect(defaultReply(question('a', 'x'))).toEqual({ do: 'option', index: 0 });
    expect(defaultReply(question('a', 'x', null)).do).toBe('text');
    expect(defaultReply(inboxItem('a', 'o', { kind: 'approval' }))).toEqual({ do: 'accept' });
    expect(defaultReply(inboxItem('a', 'o', { kind: 'suggestion' }))).toEqual({ do: 'accept' });
    expect(defaultReply(inboxItem('a', 'o', { kind: 'system' }))).toEqual({ do: 'ignore' });
  });
  it('matches permission prompts by tool and by command text', () => {
    const rules: UserScript['rules'] = [{ name: 'deny scratch', when: { blocking: true, tool: /^Bash$/, text: /scratch\.tmp/ }, reply: { do: 'deny' }, comment: 'no' }];
    expect(decide(prompt('p', 'rm scratch.tmp'), { delaySec: 2, rules })).toMatchObject({ rule: 'deny scratch', reply: { do: 'deny' }, comment: 'no' });
    expect(decide(prompt('q', 'node --check app.js'), { delaySec: 2, rules }).rule).toBe('default');
  });
});

describe('toResolve', () => {
  const q = { blocking: false, options: ['warm', 'cool'] };
  it('picks an option by index, clamped', () => {
    expect(toResolve(q, { do: 'option', index: 1 })).toEqual({ body: { decision: 'accept', answer: 'cool' }, picked: 1 });
    expect(toResolve(q, { do: 'option', index: 9 })).toEqual({ body: { decision: 'accept', answer: 'cool' }, picked: 1 });
  });
  it('an option on a question without options degrades to a generic text answer', () => {
    expect(toResolve({ blocking: false, options: null }, { do: 'option', index: 0 })?.body.answer).toMatch(/best/);
  });
  it('free text, skip, accept, veto and a comment', () => {
    expect(toResolve(q, { do: 'text', text: 'teal' })).toEqual({ body: { decision: 'accept', answer: 'teal' } });
    expect(toResolve(q, { do: 'skip' })).toEqual({ body: { decision: 'veto' } });
    expect(toResolve(q, { do: 'accept' }, 'fine')).toEqual({ body: { decision: 'accept', comment: 'fine' } });
    expect(toResolve(q, { do: 'veto' }, 'no')).toEqual({ body: { decision: 'veto', comment: 'no' } });
    expect(toResolve(q, { do: 'ignore' })).toBeNull();
  });
  it('permission prompts use approve and deny', () => {
    const p = { blocking: true, options: null };
    expect(toResolve(p, { do: 'approve' })?.body).toEqual({ decision: 'approve' });
    expect(toResolve(p, { do: 'deny' }, 'no')?.body).toEqual({ decision: 'deny', comment: 'no' });
    expect(toResolve(p, { do: 'veto' })?.body.decision).toBe('deny');
    expect(toResolve(p, { do: 'option', index: 0 })?.body.decision).toBe('approve');
  });
});

describe('SimulatedUser', () => {
  function setup(script: UserScript, inScope: (id: string) => boolean = () => true) {
    let now = Date.parse(at(0));
    const resolved: { id: string; body: ResolveInboxRequest }[] = [];
    const sent: { id: string; text: string }[] = [];
    let failNext: string | null = null;
    const user = new SimulatedUser(
      script,
      {
        resolve: async (id, body) => {
          if (failNext) {
            const m = failNext;
            failNext = null;
            throw new Error(m);
          }
          resolved.push({ id, body });
        },
        send: async (id, text) => void sent.push({ id, text }),
      },
      { primaryId: 'o', inScope },
      () => now,
    );
    return {
      user,
      resolved,
      sent,
      advance: (sec: number) => void (now += sec * 1000),
      fail: (m: string) => void (failNext = m),
    };
  }
  const script: UserScript = {
    delaySec: 4,
    rules: [{ name: 'colour', when: { kind: 'question', text: /colou?r/i }, reply: { do: 'text', text: 'burgundy' }, applied: /burgundy/ }],
    messages: [],
  };

  it('answers after the delay, not before, and records what it did', async () => {
    const s = setup(script);
    s.user.observe(question('q1', 'Which colour scheme?'));
    expect(s.user.busy).toBe(true);
    s.advance(3);
    await s.user.tick(NONE);
    expect(s.resolved).toEqual([]);
    s.advance(1.5);
    await s.user.tick(NONE);
    expect(s.resolved).toEqual([{ id: 'q1', body: { decision: 'accept', answer: 'burgundy' } }]);
    expect(s.user.busy).toBe(false);
    expect(s.user.log).toHaveLength(1);
    expect(s.user.log[0]).toMatchObject({ type: 'resolve', rule: 'colour', itemId: 'q1', agentId: 'o', itemKind: 'question', decision: 'accept', answer: 'burgundy', expect: 'burgundy', sec: 4.5 });
  });
  it('records picked options with their index', async () => {
    const s = setup({ delaySec: 1, rules: [], messages: [] });
    s.user.observe(question('q1', 'Which layout?'));
    s.advance(2);
    await s.user.tick(NONE);
    expect(s.user.log[0]).toMatchObject({ answer: 'warm', picked: 0, options: ['warm', 'cool', 'mono'] });
  });
  it('answers an item once, ignores other agents, handled items and system notes', async () => {
    const s = setup(script, (id) => id === 'o');
    s.user.observe(question('q1', 'Which colour?'));
    s.user.observe(question('q1', 'Which colour?'));
    s.user.observe(inboxItem('x', 'stranger', { title: 'Which colour?' }));
    s.user.observe(inboxItem('d', 'o', { status: 'accepted' }));
    s.user.observe(inboxItem('n', 'o', { kind: 'system' }));
    s.advance(5);
    await s.user.tick(NONE);
    expect(s.resolved.map((r) => r.id)).toEqual(['q1']);
  });
  it('answers permission prompts and denies the scripted one, in the order they are due', async () => {
    const s = setup({
      delaySec: 2,
      rules: [{ name: 'deny scratch', when: { blocking: true, text: /scratch\.tmp/ }, reply: { do: 'deny' }, comment: 'No, keep it.', delaySec: 1 }],
      messages: [],
    });
    s.user.observe(prompt('p1', 'node --check app.js'));
    s.user.observe(prompt('p2', 'rm scratch.tmp'));
    s.advance(3);
    await s.user.tick(NONE);
    expect(s.resolved).toEqual([
      { id: 'p2', body: { decision: 'deny', comment: 'No, keep it.' } },
      { id: 'p1', body: { decision: 'approve' } },
    ]);
    expect(s.user.log.map((a) => [a.tool, a.decision])).toEqual([['Bash', 'deny'], ['Bash', 'approve']]);
  });
  it('a veto is a skip, an ignore leaves the item pending and not busy', async () => {
    const s = setup({
      delaySec: 1,
      rules: [
        { name: 'skip', when: { kind: 'question', nth: 1 }, reply: { do: 'skip' } },
        { name: 'leave', when: { kind: 'question', nth: 2 }, reply: { do: 'ignore' } },
      ],
      messages: [],
    });
    s.user.observe(question('q1', 'First?'));
    s.user.observe(question('q2', 'Second?'));
    s.advance(2);
    await s.user.tick(NONE);
    expect(s.resolved).toEqual([{ id: 'q1', body: { decision: 'veto' } }]);
    expect(s.user.busy).toBe(false);
  });
  it('an API failure is logged on the entry and does not stop the user', async () => {
    const s = setup({ delaySec: 1, rules: [], messages: [] });
    s.user.observe(question('q1', 'First?'));
    s.user.observe(question('q2', 'Second?'));
    s.advance(2);
    s.fail('POST /api/inbox/q1/resolve -> 409 already resolved');
    await s.user.tick(NONE);
    expect(s.user.log.map((a) => [a.itemId, a.error ? 'error' : 'ok'])).toEqual([['q1', 'error'], ['q2', 'ok']]);
    expect(s.user.log[0]?.error).toMatch(/409/);
  });

  describe('scripted chat messages', () => {
    const withMessage = (when: UserScript['messages'][number]['when']): UserScript => ({ delaySec: 4, rules: [], messages: [{ name: 'rounded', text: 'make the buttons rounded', when }] });
    it('after N seconds from the start', async () => {
      const s = setup(withMessage({ event: 'start', delaySec: 20 }));
      await s.user.tick(NONE);
      expect(s.sent).toEqual([]);
      expect(s.user.busy).toBe(true); // the run must not end before the message went out
      s.advance(21);
      await s.user.tick(NONE);
      expect(s.sent).toEqual([{ id: 'o', text: 'make the buttons rounded' }]);
      expect(s.user.busy).toBe(false);
      expect(s.user.log[0]).toMatchObject({ type: 'message', rule: 'rounded', text: 'make the buttons rounded', agentId: 'o', sec: 21 });
      s.advance(60);
      await s.user.tick(NONE);
      expect(s.sent).toHaveLength(1); // only once
    });
    it('after the first spawn, counted from the moment the spawn was seen', async () => {
      const s = setup(withMessage({ event: 'spawn', delaySec: 5 }));
      s.advance(30);
      await s.user.tick(NONE);
      expect(s.sent).toEqual([]);
      await s.user.tick({ ...NONE, spawn: true });
      s.advance(4);
      await s.user.tick({ ...NONE, spawn: true });
      expect(s.sent).toEqual([]);
      s.advance(1.5);
      await s.user.tick({ ...NONE, spawn: true });
      expect(s.sent).toHaveLength(1);
    });
    it('after the first file shows up, or at the fallback time when it never does', async () => {
      const s = setup(withMessage({ event: 'files', delaySec: 2, fallbackSec: 50 }));
      s.advance(10);
      await s.user.tick({ ...NONE, files: true });
      s.advance(2.5);
      await s.user.tick({ ...NONE, files: true });
      expect(s.sent).toHaveLength(1);
      const late = setup(withMessage({ event: 'milestones', delaySec: 2, fallbackSec: 50 }));
      late.advance(49);
      await late.user.tick(NONE);
      expect(late.sent).toEqual([]);
      late.advance(2);
      await late.user.tick(NONE);
      expect(late.sent).toHaveLength(1);
    });
  });
});
