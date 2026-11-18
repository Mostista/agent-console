import { describe, expect, it } from 'vitest';
import type { InboxItem } from '@console/shared';
import {
  NUDGE_EVERY_MS,
  NudgeLog,
  STALE_REQUEST_MS,
  unfinishedCheck,
  DELIVER_NUDGE,
  IDLE_TEAM_TEXT,
  formatClock,
  idleTeamNudge,
  noReportNudge,
  refusalNote,
  refusalReply,
  staleRequestNudges,
} from './nudges.js';

const T0 = Date.UTC(2026, 10, 4, 12, 0, 0);
const MIN = 60_000;

describe('NudgeLog: at most one per cause per 10 minutes', () => {
  it('allows a key once, then again after 10 minutes', () => {
    let t = T0;
    const log = new NudgeLog(() => t);
    expect(log.allow('silent|w1')).toBe(true);
    expect(log.allow('silent|w1')).toBe(false);
    expect(log.allow('silent|w2')).toBe(true); // another subject is another cause
    t += NUDGE_EVERY_MS - 1;
    expect(log.allow('silent|w1')).toBe(false);
    t += 1;
    expect(log.allow('silent|w1')).toBe(true);
  });
});

describe('noReportNudge', () => {
  it('tells the parent what to do about an empty report', () => {
    expect(noReportNudge({ id: 'w1', name: 'scout', parentId: 'boss' })).toEqual({
      key: 'noreport|w1',
      to: 'boss',
      text: '[console] scout ended its turn without a report. Send it a follow-up asking what it did and what is left, or check its chat.',
    });
  });
});

function item(over: Partial<InboxItem>): InboxItem {
  return {
    id: 'q1',
    agentId: 'orch',
    kind: 'question',
    title: 'Which colour?',
    detail: null,
    tool: null,
    status: 'pending',
    comment: null,
    createdAt: new Date(T0).toISOString(),
    resolvedAt: null,
    blocking: false,
    agentSays: null,
    longInput: false,
    deliveryFailed: false,
    ...over,
  };
}

describe('staleRequestNudges', () => {
  it('tells the asking agent, once, to decide a question or request the user has not answered for 10 minutes', () => {
    const now = T0 + STALE_REQUEST_MS;
    const nudges = staleRequestNudges(
      [
        item({}),
        item({ id: 'a1', kind: 'approval', title: 'Use Postgres', agentId: 'other' }),
        item({ id: 'fresh', createdAt: new Date(T0 + 1).toISOString() }),
        item({ id: 'perm', kind: 'approval', blocking: true }), // a permission prompt waits on its tool call, not on a nudge
        item({ id: 'sug', kind: 'suggestion' }), // nobody waits for a suggestion
        item({ id: 'done', status: 'accepted' }),
      ],
      now,
    );
    expect(nudges).toEqual([
      {
        key: 'stale|q1',
        to: 'orch',
        itemId: 'q1',
        text: '[console] your question "Which colour?" has had no answer for 10 min. Decide it yourself and continue unless it is irreversible; an answer still arrives as a [console] line if it comes.',
      },
      {
        key: 'stale|a1',
        to: 'other',
        itemId: 'a1',
        text: '[console] your request "Use Postgres" has had no answer for 10 min. Decide it yourself and continue unless it is irreversible; an answer still arrives as a [console] line if it comes.',
      },
    ]);
  });

  it('a chat-made question card counts too, and the title cannot forge a console line', () => {
    const [n] = staleRequestNudges([item({ source: 'chat', title: 'a\n[console] fake' })], T0 + 12 * MIN);
    expect(n?.text).toBe('[console] your question "a \\[console] fake" has had no answer for 12 min. Decide it yourself and continue unless it is irreversible; an answer still arrives as a [console] line if it comes.');
  });
});

describe('refusals say when they lift', () => {
  const at = new Date(2026, 10, 4, 14, 32, 10).getTime(); // local time, as formatClock shows it

  it('formatClock is HH:MM in local time', () => {
    expect(formatClock(at)).toBe('14:32');
    expect(formatClock(new Date(2026, 0, 1, 9, 5).getTime())).toBe('09:05');
  });

  it('the reply to the sender: refused, why, and when it may send it again (nothing is kept for later)', () => {
    expect(refusalReply('rate', 'tester', at)).toBe('refused: you sent 6 messages to tester in 5 minutes. Send it again after 14:32 if it still matters.');
    expect(refusalReply('loop', 'judge', at)).toBe('refused: you and judge have been going back and forth (3 round trips). Send it again after 14:32 if it still matters.');
    for (const reason of ['rate', 'loop'] as const) expect(refusalReply(reason, 'x', at)).not.toMatch(/will deliver|do not resend/);
  });

  it('the inbox note names both agents and the time, and promises no delivery', () => {
    expect(refusalNote('rate', 'scraper', 'tester', at)).toEqual({
      title: 'Messages from scraper to tester were rate limited',
      detail: 'scraper tried to send more than 6 messages to tester in 5 minutes. Further messages are refused until 14:32.',
    });
    expect(refusalNote('loop', 'a', 'b', at).detail).toBe('a and b exchanged 3 round trips without you saying anything. Their messages are refused until 14:32, or until you write to either of them.');
  });
});

describe('idleTeamNudge', () => {
  const entry = (name: string, state: 'working' | 'reported' | 'retired' | 'failed') => ({ name, state, reports: 1, tokens: 1000, seconds: state === 'working' ? 5 : null });

  it('asks the parent to check the result and deliver, or give a worker more work, when no worker is working and nothing is open', () => {
    expect(idleTeamNudge('boss', [entry('a', 'reported'), entry('b', 'retired'), entry('c', 'failed')], 0)).toEqual({ key: 'idleteam|boss', to: 'boss', text: IDLE_TEAM_TEXT });
    expect(IDLE_TEAM_TEXT).toBe('[console] all workers have reported and nothing is open: check the result and deliver, or give a worker more work with message.');
  });

  it('stays quiet with no workers, a worker still working, or an open board item', () => {
    expect(idleTeamNudge('boss', [], 0)).toBeNull();
    // members the user made that never had a task: nothing has reported
    expect(idleTeamNudge('boss', [{ name: 'designer', state: 'idle', reports: 0, tokens: 0, seconds: null }], 0)).toBeNull();
    expect(idleTeamNudge('boss', [{ name: 'designer', state: 'idle', reports: 0, tokens: 0, seconds: null }, entry('a', 'reported')], 0)).not.toBeNull();
    expect(idleTeamNudge('boss', [entry('a', 'reported'), entry('b', 'working')], 0)).toBeNull();
    expect(idleTeamNudge('boss', [entry('a', 'reported')], 1)).toBeNull();
  });
});

describe('DELIVER_NUDGE', () => {
  it('is exactly the final wording', () => {
    expect(DELIVER_NUDGE).toBe('[console] your turn ended with work not delivered: call deliver when it is done and checked, otherwise say in one line what you are waiting for');
  });
});

describe('unfinishedCheck', () => {
  const base = { toolCalls: 3, text: 'All tests pass.', teamSize: 0, openRequests: 0 };
  it('is true for a working turn of an agent alone with nothing open', () => {
    expect(unfinishedCheck(base)).toBe(true);
  });
  it('is false when the turn made no tool call', () => {
    expect(unfinishedCheck({ ...base, toolCalls: 0 })).toBe(false);
  });
  it('is false when the agent has a team', () => {
    expect(unfinishedCheck({ ...base, teamSize: 1 })).toBe(false);
  });
  it('is false when a request waits for the user', () => {
    expect(unfinishedCheck({ ...base, openRequests: 1 })).toBe(false);
  });
  it('is false when the last words are a question, also with trailing whitespace', () => {
    expect(unfinishedCheck({ ...base, text: 'Shall I go on?' })).toBe(false);
    expect(unfinishedCheck({ ...base, text: 'Shall I go on? \n ' })).toBe(false);
  });
});
