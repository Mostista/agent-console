import { describe, expect, it } from 'vitest';
import type { AgentSummary, ChangedFile, FileEdit, PageCheck } from '@console/shared';
import { changedBy, checkLine, checkNeedsUser, filesHeadline, lineCounts, partTitle, scopeIds, scopeStamp } from './changes';

function agent(id: string, spawnedBy: string | null = null, status: Partial<AgentSummary['status']> = {}): AgentSummary {
  return {
    config: { id, name: id, role: 'worker', customRole: null, fallbackModel: null, fastMode: false, model: 'claude-haiku-5-5', effort: 'medium', mode: 'lean', handoffThreshold: 100_000, sprite: 'knight', systemPrompt: '', reportsTo: null, cwd: null, spawnedBy },
    status: {
      agentId: id, state: 'waiting', generation: 1, sessionId: 's', contextTokens: 10, contextWindow: null, handoffThreshold: 100_000, tokensUsedTotal: 0, tokensThisGen: 0, costUsd: 0,
      fastMode: null, queued: 0, paused: false, work: 'ready', interrupted: null, board: null, error: null, updatedAt: 't', ...status,
    },
  };
}

const edit = (agentName: string, over: Partial<FileEdit> = {}): FileEdit => ({ agentId: agentName, agentName, at: '2026-11-18T10:00:00Z', tool: 'Edit', created: false, added: 1, removed: 0, ...over });
const file = (edits: FileEdit[]): ChangedFile => ({ path: 'C:\\w\\a.ts', label: 'a.ts', created: false, added: 1, removed: 0, edits, lastAt: '2026-11-18T10:00:00Z' });
const check = (over: Partial<PageCheck>): PageCheck => ({ path: 'C:\\w\\index.html', label: 'index.html', ok: true, mode: 'playwright', errors: [], found: 0, ...over });

describe('lineCounts', () => {
  it('uses + and the real minus sign, and leaves out a zero side', () => {
    expect(lineCounts(12, 3)).toBe('+12 \u22123');
    expect(lineCounts(12, 0)).toBe('+12');
    expect(lineCounts(0, 3)).toBe('\u22123');
    expect(lineCounts(0, 3)).not.toContain('-');
    expect(lineCounts(0, 0)).toBe('');
  });
});

describe('changedBy', () => {
  it('lists each agent once, in first-seen order', () => {
    expect(changedBy(file([edit('lead'), edit('builder'), edit('lead'), edit('tester')]))).toEqual(['lead', 'builder', 'tester']);
    expect(changedBy(file([]))).toEqual([]);
  });
});

describe('filesHeadline', () => {
  it('singular and plural', () => {
    expect(filesHeadline(1)).toBe('1 file changed');
    expect(filesHeadline(3)).toBe('3 files changed');
  });
});

describe('checkLine and checkNeedsUser', () => {
  it('a page that loaded in a browser', () => {
    const c = check({});
    expect(checkLine(c)).toBe('loads with no errors');
    expect(checkNeedsUser(c)).toBe(false);
  });

  it('only syntax-checked: says no browser is installed', () => {
    const c = check({ mode: 'syntax-only' });
    expect(checkLine(c)).toBe('scripts parse; not opened, no headless browser is installed (npm run setup)');
    expect(checkNeedsUser(c)).toBe(false);
  });

  it('could not be checked: with and without a reason, and it does not need the user', () => {
    expect(checkLine(check({ ok: false, mode: 'none', errors: ['timed out'] }))).toBe('could not be checked: timed out');
    expect(checkLine(check({ ok: false, mode: 'none' }))).toBe('could not be checked');
    expect(checkNeedsUser(check({ ok: false, mode: 'none' }))).toBe(false);
  });

  it('errors found: counted, singular and plural, and they need the user', () => {
    const one = check({ ok: false, errors: ['ReferenceError: x is not defined'], found: 1 });
    expect(checkLine(one)).toBe('1 error');
    expect(checkNeedsUser(one)).toBe(true);
    const two = check({ ok: false, mode: 'syntax-only', errors: ['a', 'b'], found: 2 });
    expect(checkLine(two)).toBe('2 errors');
    expect(checkNeedsUser(two)).toBe(true);
    // the count is every error the page raised, not only the few that are listed
    expect(checkLine(check({ ok: false, errors: ['a', 'b', 'c', 'd', 'e'], found: 9 }))).toBe('9 errors');
  });
});

describe('scopeIds and scopeStamp', () => {
  it('an agent without workers is alone in its scope', () => {
    const agents = { a: agent('a'), b: agent('b') };
    expect(scopeIds(agents, 'a')).toEqual(['a']);
  });

  it('takes the agent and the agents it spawned, not their workers or others', () => {
    const agents = { lead: agent('lead'), w1: agent('w1', 'lead'), w2: agent('w2', 'lead'), other: agent('other'), sub: agent('sub', 'w1') };
    expect(scopeIds(agents, 'lead')).toEqual(['lead', 'w1', 'w2']);
  });

  it('the stamp changes when anyone in scope works, uses tokens or starts a tool call, and not for others', () => {
    const agents = { lead: agent('lead'), w1: agent('w1', 'lead'), other: agent('other') };
    const ids = scopeIds(agents, 'lead');
    const before = scopeStamp(agents, ids);
    expect(before).toBe('lead:ready:0: w1:ready:0:');
    expect(scopeStamp({ ...agents, other: agent('other', null, { tokensUsedTotal: 50 }) }, ids)).toBe(before);
    expect(scopeStamp({ ...agents, w1: agent('w1', 'lead', { tokensUsedTotal: 50 }) }, ids)).not.toBe(before);
    expect(scopeStamp({ ...agents, lead: agent('lead', null, { work: 'working' }) }, ids)).not.toBe(before);
    // inside one turn only the activity moves: a new tool call must refresh the list
    expect(scopeStamp(agents, ids, { w1: 'editing app.js' })).not.toBe(before);
    expect(scopeStamp(agents, ids, { other: 'editing app.js' })).toBe(before);
  });
});

describe('partTitle', () => {
  it('names the agent and the tool, and for a Write whether it made the file', () => {
    expect(partTitle({ agentName: 'builder', tool: 'Edit', created: false })).toBe('builder · Edit');
    expect(partTitle({ agentName: 'builder', tool: 'Write', created: true })).toBe('builder · Write (new file)');
    expect(partTitle({ agentName: 'builder', tool: 'Write', created: false })).toBe('builder · Write (replaced the file)');
  });
});
