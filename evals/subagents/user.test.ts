import type { ResolveInboxRequest } from '@console/shared';
import { describe, expect, it } from 'vitest';
import { answerTokens } from './interaction.js';
import { DEFAULT_ANSWER_TEXT, SimulatedUser, decide, defaultReply, toResolve, type ItemMatch, type RunEvents, type UserScript } from './user.js';
import { at } from './testkit.js';
import { inboxItem } from './testkit-interaction.js';

const NONE: RunEvents = { spawn: false, milestones: false, files: false };
const question = (id: string, title: string, options: string[] | null = ['warm', 'cool', 'mono'], over = {}) => inboxItem(id, 'o', { title, options, ...over });
const prompt = (id: string, detail: string) => inboxItem(id, 'o', { kind: 'approval', blocking: true, tool: 'Bash', title: 'Bash', detail });

/** Whether one rule's condition matches an item (through decide, so it is the real matching). */
const matches = (item: ReturnType<typeof question>, when: ItemMatch): boolean => decide(item, { delaySec: 1, rules: [{ name: 'r', when, reply: { do: 'skip' } }] }).rule === 'r';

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
  it('H1: a rule matches the TITLE only, not the detail or the options', () => {
    // The harness bug: "Which sections? I suggest a hero with name and tagline" got the colour answer because the detail said "colo".
    const sections = question('a', 'Which sections should the page have?', ['hero with name and tagline', 'colourful gallery', 'plain text'], { detail: 'I suggest a hero with name, tagline and colour accents' });
    expect(matches(sections, { kind: 'question', text: /colou?r/i })).toBe(false);
    expect(matches(sections, { kind: 'question', text: /\bname\b/i })).toBe(false);
    expect(matches(sections, { kind: 'question', text: /sections/i })).toBe(true);
    const bakery: UserScript = {
      delaySec: 4,
      rules: [
        { name: 'colour', when: { kind: 'question', text: /colou?r|palette/i }, reply: { do: 'text', text: 'burgundy' } },
        { name: 'name', when: { kind: 'question', text: /\bname\b/i }, reply: { do: 'text', text: 'Crumb & Co' } },
        { name: 'rest', when: { kind: 'question' }, reply: { do: 'text', text: 'a menu with prices' } },
      ],
      messages: [],
    };
    expect(decide(sections, bakery).rule).toBe('rest');
    expect(decide(question('b', 'Do you have the bakery name and tagline?', null, { detail: 'placeholder text and colours?' }), bakery).rule).toBe('name');
  });
  it('H1: textIn "all" opts in to the detail and options (permission prompts carry the command in the detail)', () => {
    const rm = prompt('p', 'rm scratch.tmp');
    expect(matches(rm, { blocking: true, text: /scratch\.tmp/ })).toBe(false);
    expect(matches(rm, { blocking: true, text: /scratch\.tmp/, textIn: 'all' })).toBe(true);
    expect(matches(question('a', 'Pick one', ['x', 'scratch.tmp']), { text: /scratch\.tmp/, textIn: 'all' })).toBe(true);
  });
  it('default replies by item type', () => {
    expect(defaultReply(question('a', 'x'))).toEqual({ do: 'option', index: 0, otherwise: DEFAULT_ANSWER_TEXT });
    expect(defaultReply(question('a', 'x', null)).do).toBe('text');
    expect(defaultReply(inboxItem('a', 'o', { kind: 'approval' }))).toEqual({ do: 'accept' });
    expect(defaultReply(inboxItem('a', 'o', { kind: 'suggestion' }))).toEqual({ do: 'accept' });
    expect(defaultReply(inboxItem('a', 'o', { kind: 'system' }))).toEqual({ do: 'ignore' });
  });
  it('matches permission prompts by tool and by command text', () => {
    const rules: UserScript['rules'] = [{ name: 'deny scratch', when: { blocking: true, tool: /^Bash$/, text: /scratch\.tmp/, textIn: 'all' }, reply: { do: 'deny' }, comment: 'no' }];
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
  it('an option on a question without options answers in words that carry content, never "whatever you think"', () => {
    const none = { blocking: false, options: null };
    const generic = toResolve(none, { do: 'option', index: 0 });
    expect(generic?.body.answer).toBe(DEFAULT_ANSWER_TEXT);
    expect(answerTokens(DEFAULT_ANSWER_TEXT).length).toBeGreaterThan(1);
    expect(generic?.fallback).toEqual({ applied: undefined });
    const scripted = toResolve(none, { do: 'option', index: 0, otherwise: 'Call it Bean There', otherwiseApplied: /bean there/ });
    expect(scripted).toMatchObject({ body: { decision: 'accept', answer: 'Call it Bean There' }, fallback: { applied: /bean there/ } });
  });
  it('match / avoid pick the option that means what the user wants, else the words', () => {
    const q = { blocking: false, options: ['Overwrite the files', 'Keep the old files, use new names', 'Ask me later'] };
    const refuse = { do: 'option', index: 0, match: /\b(keep|new|no)\b/i, avoid: /^overwrite/i, otherwise: 'Do not overwrite anything.' } as const;
    expect(toResolve(q, refuse)).toEqual({ body: { decision: 'accept', answer: 'Keep the old files, use new names' }, picked: 1 });
    const agree = { do: 'option', index: 0, match: /\boverwrite\b/i, avoid: /keep/i, otherwise: 'Yes, overwrite them.' } as const;
    expect(toResolve(q, agree)).toMatchObject({ body: { answer: 'Overwrite the files' }, picked: 0 });
    // none of the options is what the user wants: answer in words
    expect(toResolve({ blocking: false, options: ['Maybe', 'Later'] }, refuse)).toMatchObject({ body: { answer: 'Do not overwrite anything.' } });
    expect(toResolve({ blocking: false, options: null }, refuse)).toMatchObject({ body: { answer: 'Do not overwrite anything.' } });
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
  it('records the rule intent, and the pattern of a spoken fallback instead of the picked-option words', async () => {
    const s = setup({
      delaySec: 1,
      rules: [
        { name: 'no thanks', when: { kind: 'question', nth: 1 }, reply: { do: 'option', index: 0, match: /keep/i, otherwise: 'Do not overwrite anything.', otherwiseApplied: /overwrite/ }, intent: 'refuse' },
        { name: 'yes please', when: { kind: 'question', nth: 2 }, reply: { do: 'option', index: 0, otherwise: 'Yes.' }, intent: 'agree' },
      ],
      messages: [],
    });
    s.user.observe(question('q1', 'Overwrite index.html?', ['Overwrite', 'Maybe']));
    s.user.observe(question('q2', 'Go on?', ['Go']));
    s.advance(2);
    await s.user.tick(NONE);
    expect(s.user.log[0]).toMatchObject({ intent: 'refuse', answer: 'Do not overwrite anything.', expect: 'overwrite' });
    expect(s.user.log[0]?.picked).toBeUndefined();
    expect(s.user.log[1]).toMatchObject({ intent: 'agree', answer: 'Go', picked: 0 });
    expect(s.user.log[1]?.expect).toBeUndefined();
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
      rules: [{ name: 'deny scratch', when: { blocking: true, text: /scratch\.tmp/, textIn: 'all' }, reply: { do: 'deny' }, comment: 'No, keep it.', delaySec: 1 }],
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
