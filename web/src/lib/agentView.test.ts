import { describe, expect, it } from 'vitest';
import type { AgentSummary } from '@console/shared';
import { present, reportsLabel } from './agentView';

function agent(state: AgentSummary['status']['state'], queued = 0): AgentSummary {
  return {
    config: { id: 'a', name: 'a', role: 'worker', customRole: null, fallbackModel: null, fastMode: false, model: 'claude-haiku-5-5', effort: 'medium', mode: 'lean', handoffThreshold: 100_000, sprite: 'knight', systemPrompt: '', reportsTo: null, cwd: null },
    status: {
      agentId: 'a', state, generation: 1, sessionId: null, contextTokens: 0, contextWindow: null, handoffThreshold: 100_000,
      tokensUsedTotal: 0, tokensThisGen: 0, costUsd: 0, fastMode: null, queued, paused: false, milestones: null, error: null, updatedAt: '2026-10-30T10:00:00.000Z',
    },
  };
}

describe('present', () => {
  it('an idle external agent reads "External" and shows its unfetched messages', () => {
    const ext = agent('idle');
    ext.config.external = true;
    expect(present(ext, undefined)).toEqual({ tone: 'idle', label: 'External', detail: '', waiting: false });
    ext.status.queued = 2;
    expect(present(ext, undefined)).toMatchObject({ label: 'External', detail: '2 queued' });
  });

  it('a working agent reads "Working" with what it is doing, and no waiting flag', () => {
    expect(present(agent('working'), 'running Bash')).toEqual({ tone: 'work', label: 'Working', detail: 'running Bash', waiting: false });
  });

  it('a pending blocking approval reads "Waiting for you" and drops the activity detail', () => {
    expect(present(agent('working'), 'running Bash', true)).toEqual({ tone: 'work', label: 'Waiting for you', detail: '', waiting: true });
  });

  it('keeps the queued count next to the waiting label', () => {
    expect(present(agent('working', 2), undefined, true)).toMatchObject({ label: 'Waiting for you', detail: '2 queued' });
  });
});

describe('reported workers', () => {
  const reported = (state: AgentSummary['status']['state'], reports = 1, extra: Partial<AgentSummary> = {}): AgentSummary => ({ ...agent(state), reported: true, reports, ...extra });

  it('an idle worker that delivered a result reads "Reported" in the idle tone', () => {
    expect(present(reported('waiting'), undefined)).toEqual({ tone: 'idle', label: 'Reported', detail: '', waiting: false });
    expect(present(reported('idle'), undefined).label).toBe('Reported');
  });
  it('is not reported while it works on a follow-up, nor after an error, a pause or finishing', () => {
    expect(present(reported('working', 1, { reported: false }), 'thinking').label).toBe('Working');
    expect(present(reported('working'), 'thinking').label).toBe('Working');
    expect(present(reported('error'), undefined).label).toBe('Error');
    const paused = reported('waiting');
    paused.status.paused = true;
    expect(present(paused, undefined).label).toBe('Paused');
    expect(present({ ...reported('waiting'), finished: { at: '', durationMs: 0, tokens: 0, report: { outcome: '', workedWith: [], decisions: [], source: 'agent' } } }, undefined).label).toBe('Finished');
  });
  it('keeps the queued count and a pending approval wins over the label', () => {
    expect(present(reported('waiting'), undefined).detail).toBe('');
    const q = reported('waiting');
    q.status.queued = 2;
    expect(present(q, undefined).detail).toBe('2 queued');
    expect(present(reported('waiting'), undefined, true).label).toBe('Waiting for you');
  });
  it('an agent without the new fields behaves as before', () => {
    expect(present(agent('waiting'), undefined)).toEqual({ tone: 'idle', label: 'Idle', detail: 'ready', waiting: false });
  });
  it('reportsLabel counts results', () => {
    expect(reportsLabel(agent('waiting'))).toBe('');
    expect(reportsLabel(reported('waiting', 1))).toBe('1 report');
    expect(reportsLabel(reported('working', 3))).toBe('3 reports');
  });
});
