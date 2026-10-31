import { describe, expect, it } from 'vitest';
import { MAX_REQUEST_OPTIONS, type InboxItem } from '@console/shared';
import { answerQuote, isQuestionCard, optionForKey, questionOptions, questionOutcome, sendsOnEnter, statusTag, typedAnswer } from './inbox';

const q = (over: Partial<InboxItem> = {}): InboxItem => ({
  id: 'q1',
  agentId: 'a1',
  kind: 'question',
  title: 'Which colour scheme?',
  detail: null,
  tool: null,
  status: 'pending',
  comment: null,
  createdAt: '2026-01-01T10:00:00.000Z',
  resolvedAt: null,
  blocking: false,
  agentSays: null,
  longInput: false,
  deliveryFailed: false,
  ...over,
});

describe('question cards', () => {
  it('only a plain question gets the options card; approvals, suggestions and permission prompts keep Accept / Veto', () => {
    expect(isQuestionCard(q())).toBe(true);
    expect(isQuestionCard(q({ kind: 'approval' }))).toBe(false);
    expect(isQuestionCard(q({ kind: 'suggestion' }))).toBe(false);
    expect(isQuestionCard(q({ blocking: true, tool: 'Bash' }))).toBe(false);
    expect(isQuestionCard(q({ tool: 'Bash' }))).toBe(false);
  });

  it('options: trimmed, no blanks, no repeats, at most MAX_REQUEST_OPTIONS; none means free text', () => {
    expect(questionOptions(q())).toEqual([]);
    expect(questionOptions(q({ options: null }))).toEqual([]);
    expect(questionOptions(q({ options: [' warm ', 'cool', '', '  ', 'warm', 'mono'] }))).toEqual(['warm', 'cool', 'mono']);
    const many = Array.from({ length: 9 }, (_, i) => `o${i}`);
    expect(questionOptions(q({ options: many }))).toEqual(many.slice(0, MAX_REQUEST_OPTIONS));
  });

  it('number keys pick that option; anything else does not', () => {
    const o = ['warm', 'cool', 'mono'];
    expect(optionForKey('1', o)).toBe('warm');
    expect(optionForKey('3', o)).toBe('mono');
    expect(optionForKey('4', o)).toBeNull();
    expect(optionForKey('0', o)).toBeNull();
    expect(optionForKey('a', o)).toBeNull();
    expect(optionForKey('Enter', o)).toBeNull();
    expect(optionForKey('12', o)).toBeNull();
    expect(optionForKey('1', o, { ctrlKey: true })).toBeNull();
    expect(optionForKey('1', o, { metaKey: true })).toBeNull();
    expect(optionForKey('1', o, { altKey: true })).toBeNull();
    expect(optionForKey('1', [])).toBeNull();
  });

  it('typed answers are trimmed; blank is nothing', () => {
    expect(typedAnswer('  teal and cream \n')).toBe('teal and cream');
    expect(typedAnswer(' \n\t ')).toBeNull();
    expect(typedAnswer('')).toBeNull();
  });

  it('Enter sends; Shift+Enter is a new line; Enter while composing is left to the input method', () => {
    expect(sendsOnEnter({ key: 'Enter', shiftKey: false })).toBe(true);
    expect(sendsOnEnter({ key: 'Enter', shiftKey: true })).toBe(false);
    expect(sendsOnEnter({ key: 'Enter', shiftKey: false, isComposing: true })).toBe(false);
    expect(sendsOnEnter({ key: 'a', shiftKey: false })).toBe(false);
  });

  it('answered / skipped wording for History', () => {
    expect(questionOutcome('accepted')).toBe('answered');
    expect(questionOutcome('vetoed')).toBe('skipped');
    expect(questionOutcome('expired')).toBeNull();
    expect(statusTag({ kind: 'question', status: 'accepted' })).toEqual({ label: 'Answered', tone: 'ok' });
    expect(statusTag({ kind: 'question', status: 'vetoed' })).toEqual({ label: 'Skipped', tone: 'muted' });
    expect(statusTag({ kind: 'question', status: 'accepted', deliveryFailed: true }).label).toBe('Delivery failed');
    // other kinds keep their words
    expect(statusTag({ kind: 'approval', status: 'accepted' })).toEqual({ label: 'Accepted', tone: 'ok' });
    expect(statusTag({ kind: 'suggestion', status: 'vetoed' })).toEqual({ label: 'Vetoed', tone: 'no' });
  });

  it('History quotes the answer only for an answered question', () => {
    expect(answerQuote(q({ status: 'accepted', answer: 'warm' }))).toBe('warm');
    expect(answerQuote(q({ status: 'vetoed', answer: null }))).toBeNull();
    expect(answerQuote(q({ status: 'accepted', answer: null }))).toBeNull();
    expect(answerQuote(q({ kind: 'approval', status: 'accepted', answer: 'x' }))).toBeNull();
  });
});
