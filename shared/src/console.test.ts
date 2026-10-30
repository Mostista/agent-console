import { describe, expect, it } from 'vitest';
import { formatAgentMessage, formatRequestAnswer, formatRoutedRequest, parseConsoleText } from './console.js';

describe('console message text', () => {
  it('round-trips an agent message', () => {
    const t = formatAgentMessage('tester', 'tests pass\nall 12');
    expect(parseConsoleText(t)).toEqual({ kind: 'agent', from: 'tester', body: 'tests pass\nall 12' });
  });

  it('words a request answer with and without a comment', () => {
    expect(formatRequestAnswer('Use Postgres', true, 'fine, but v16')).toBe('[console] Your request "Use Postgres" was ACCEPTED. Comment: fine, but v16');
    expect(formatRequestAnswer('Use Postgres', false, '  ')).toBe('[console] Your request "Use Postgres" was VETOED.');
    expect(parseConsoleText(formatRequestAnswer('x', true, null))).toEqual({ kind: 'console', body: 'Your request "x" was ACCEPTED.' });
  });

  it('shows a routed request as a message from the worker', () => {
    const t = formatRoutedRequest('scraper', 'question', 'Which site first?', 'two candidates');
    expect(parseConsoleText(t)).toEqual({ kind: 'agent', from: 'scraper', body: 'Request (question) Which site first? - two candidates' });
  });

  it('ignores ordinary user text', () => {
    expect(parseConsoleText('hello [message from x] there')).toBeNull();
    expect(parseConsoleText('[console]no space')).toBeNull();
  });
});
