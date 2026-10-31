import { describe, expect, it } from 'vitest';
import type { AgentSummary } from '@console/shared';
import { present } from './agentView';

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
