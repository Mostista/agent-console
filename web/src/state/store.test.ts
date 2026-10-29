import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSummary, TranscriptItem } from '@console/shared';
import { buildTimeline, emptyTranscript } from '../lib/transcript';
import { GRAPH_TAB, useStore } from './store';

function agent(id: string, state: AgentSummary['status']['state'] = 'idle'): AgentSummary {
  return {
    config: { id, name: id, role: 'worker', model: 'claude-haiku-5-5', effort: 'medium', mode: 'lean', handoffThreshold: 100_000, sprite: 'knight', systemPrompt: '' },
    status: {
      agentId: id, state, generation: 1, sessionId: null, contextTokens: 0, contextWindow: null, handoffThreshold: 100_000,
      tokensUsedTotal: 0, tokensThisGen: 0, costUsd: 0, queued: 0, error: null, updatedAt: '2026-10-30T10:00:00.000Z',
    },
  };
}

const toolCall = (seq: number): TranscriptItem => ({ kind: 'tool_call', seq, ts: '2026-10-30T10:00:00.000Z', toolUseId: 't1', name: 'Bash', input: {}, startedAt: '2026-10-30T10:00:00.000Z' });

beforeEach(() => {
  useStore.setState({ agents: {}, order: [], activity: {}, transcripts: {}, tabs: [], active: GRAPH_TAB, panel: null, loaded: true });
});

describe('store: live messages', () => {
  it('upserts agents in first-seen order', () => {
    const { handleMessage } = useStore.getState();
    handleMessage({ type: 'agent.updated', agent: agent('a') });
    handleMessage({ type: 'agent.updated', agent: agent('b') });
    handleMessage({ type: 'agent.updated', agent: agent('a', 'working') });
    const s = useStore.getState();
    expect(s.order).toEqual(['a', 'b']);
    expect(s.agents.a?.status.state).toBe('working');
  });

  it('only keeps transcript items for transcripts that were opened, and tracks what the agent is doing', () => {
    const { handleMessage } = useStore.getState();
    handleMessage({ type: 'transcript.appended', agentId: 'a', items: [toolCall(1)] });
    expect(useStore.getState().transcripts.a).toBeUndefined();
    expect(useStore.getState().activity.a).toBe('running Bash');

    useStore.setState({ transcripts: { a: { ...emptyTranscript(), load: 'ready' } } });
    handleMessage({ type: 'transcript.appended', agentId: 'a', items: [toolCall(2)] });
    expect(useStore.getState().transcripts.a?.items.map((i) => i.seq)).toEqual([2]);
  });

  it('batches streamed deltas and replaces them with the final item', async () => {
    useStore.setState({ transcripts: { a: { ...emptyTranscript(), load: 'ready' } } });
    const { handleMessage } = useStore.getState();
    handleMessage({ type: 'transcript.delta', agentId: 'a', delta: { messageId: 'm1', blockIndex: 0, kind: 'text', text: 'Hel' } });
    handleMessage({ type: 'transcript.delta', agentId: 'a', delta: { messageId: 'm1', blockIndex: 0, kind: 'text', text: 'lo' } });
    await vi.waitFor(() => expect(Object.keys(useStore.getState().transcripts.a!.streams)).toHaveLength(1));
    expect(buildTimeline(useStore.getState().transcripts.a!)[0]).toMatchObject({ blocks: [{ text: 'Hello', streaming: true }] });
    expect(useStore.getState().activity.a).toBe('writing');

    handleMessage({
      type: 'transcript.appended',
      agentId: 'a',
      items: [{ kind: 'assistant_text', seq: 1, ts: '2026-10-30T10:00:01.000Z', messageId: 'm1', blockIndex: 0, text: 'Hello!' }],
    });
    const t = useStore.getState().transcripts.a!;
    expect(t.streams).toEqual({});
    expect(buildTimeline(t)).toHaveLength(1);
  });
});

describe('store: tabs', () => {
  it('opens, switches by index and closes tabs, falling back to a neighbour', () => {
    const s = useStore.getState();
    s.openTab('a');
    s.openTab('b');
    s.openTab('c');
    expect(useStore.getState()).toMatchObject({ tabs: ['a', 'b', 'c'], active: 'c', panel: null });
    s.activateIndex(1);
    expect(useStore.getState().active).toBe(GRAPH_TAB);
    s.activateIndex(3); // Ctrl+3 = second agent tab
    expect(useStore.getState().active).toBe('b');
    s.activateIndex(9); // no such tab: unchanged
    expect(useStore.getState().active).toBe('b');
    s.closeTab('b');
    expect(useStore.getState()).toMatchObject({ tabs: ['a', 'c'], active: 'a' });
    s.closeTab('a');
    s.closeTab('c');
    expect(useStore.getState()).toMatchObject({ tabs: [], active: GRAPH_TAB });
  });

  it('does not open the same tab twice', () => {
    const s = useStore.getState();
    s.openTab('a');
    s.openTab('a');
    expect(useStore.getState().tabs).toEqual(['a']);
  });
});
