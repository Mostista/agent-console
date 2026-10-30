import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSummary, InboxItem, TranscriptItem } from '@console/shared';
import { buildTimeline, emptyTranscript } from '../lib/transcript';
import { GRAPH_TAB, useStore } from './store';

function agent(id: string, state: AgentSummary['status']['state'] = 'idle'): AgentSummary {
  return {
    config: { id, name: id, role: 'worker', customRole: null, fallbackModel: null, fastMode: false, model: 'claude-haiku-5-5', effort: 'medium', mode: 'lean', handoffThreshold: 100_000, sprite: 'knight', systemPrompt: '', reportsTo: null },
    status: {
      agentId: id, state, generation: 1, sessionId: null, contextTokens: 0, contextWindow: null, handoffThreshold: 100_000,
      tokensUsedTotal: 0, tokensThisGen: 0, costUsd: 0, fastMode: null, queued: 0, milestones: null, error: null, updatedAt: '2026-10-30T10:00:00.000Z',
    },
  };
}

const toolCall = (seq: number): TranscriptItem => ({ kind: 'tool_call', seq, ts: '2026-10-30T10:00:00.000Z', toolUseId: 't1', name: 'Bash', input: {}, startedAt: '2026-10-30T10:00:00.000Z' });

beforeEach(() => {
  useStore.setState({ agents: {}, order: [], activity: {}, transcripts: {}, tabs: [], active: GRAPH_TAB, panel: null, loaded: true, inbox: {}, flash: {}, answering: {} });
});

describe('store: agent updates', () => {
  it('keeps the newest version when an older response arrives late', () => {
    const { handleMessage } = useStore.getState();
    const newer = agent('a');
    newer.config.model = 'claude-opus-5-5';
    newer.status.updatedAt = '2026-10-30T10:00:02.000Z';
    const older = agent('a');
    older.status.updatedAt = '2026-10-30T10:00:01.000Z';
    handleMessage({ type: 'agent.updated', agent: newer });
    handleMessage({ type: 'agent.updated', agent: older }); // e.g. the HTTP response of an earlier PATCH
    expect(useStore.getState().agents.a?.config.model).toBe('claude-opus-5-5');
    handleMessage({ type: 'agent.updated', agent: { ...older, status: { ...older.status, updatedAt: '2026-10-30T10:00:02.000Z' } } });
    expect(useStore.getState().agents.a?.config.model).toBe('claude-haiku-5-5'); // equal timestamps: the later arrival is taken
  });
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

describe('store: inbox', () => {
  const item = (id: string, over: Partial<InboxItem> = {}): InboxItem => ({
    id, agentId: 'a', kind: 'question', title: id, detail: null, tool: null, status: 'pending', comment: null,
    createdAt: '2026-10-30T10:00:00.000Z', resolvedAt: null, blocking: false, ...over,
  });

  it('keeps items from inbox.updated, replacing an item by id', () => {
    const { handleMessage } = useStore.getState();
    handleMessage({ type: 'inbox.updated', item: item('x') });
    handleMessage({ type: 'inbox.updated', item: item('y') });
    handleMessage({ type: 'inbox.updated', item: item('x', { status: 'accepted', comment: 'ok', resolvedAt: '2026-10-30T10:01:00.000Z' }) });
    const { inbox } = useStore.getState();
    expect(Object.keys(inbox).sort()).toEqual(['x', 'y']);
    expect(inbox.x).toMatchObject({ status: 'accepted', comment: 'ok' });
  });

  it('answering a card posts the decision and comment, then shows it as a compact card for a moment', async () => {
    vi.useFakeTimers();
    try {
      const answered = item('x', { status: 'vetoed', comment: 'no', resolvedAt: '2026-10-30T10:01:00.000Z' });
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ item: answered }), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      useStore.getState().handleMessage({ type: 'inbox.updated', item: item('x') });
      await useStore.getState().resolveInbox('x', 'veto', 'no');
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe('/api/inbox/x/resolve');
      expect(JSON.parse(String(init.body))).toEqual({ decision: 'veto', comment: 'no' });
      expect(useStore.getState().inbox.x?.status).toBe('vetoed');
      expect(useStore.getState().flash.x).toBe(true);
      vi.advanceTimersByTime(2000);
      expect(useStore.getState().flash.x).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('a failed answer throws the server message and leaves the card pending', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'already_resolved', message: 'this item is already accepted' } }), { status: 409 })));
    try {
      useStore.getState().handleMessage({ type: 'inbox.updated', item: item('x') });
      await expect(useStore.getState().resolveInbox('x', 'accept', null)).rejects.toThrow('already accepted');
      expect(useStore.getState().flash.x).toBeUndefined();
      expect(useStore.getState().answering.x).toBeUndefined();
      expect(useStore.getState().inbox.x?.status).toBe('pending');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows the answer at once, and an inbox.updated that beats the HTTP response does not drop the card', async () => {
    vi.useFakeTimers();
    let respond!: (res: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => (respond = resolve))));
    try {
      const accepted = item('x', { status: 'accepted', comment: 'fine', resolvedAt: '2026-10-30T10:01:00.000Z' });
      useStore.getState().handleMessage({ type: 'inbox.updated', item: item('x') });
      const done = useStore.getState().resolveInbox('x', 'accept', 'fine');
      // Before any reply: flagged as answered, so the card stays mounted in its compact view.
      expect(useStore.getState()).toMatchObject({ flash: { x: true }, answering: { x: { decision: 'accept', comment: 'fine' } } });
      expect(useStore.getState().inbox.x?.status).toBe('pending');

      // The websocket update arrives first.
      useStore.getState().handleMessage({ type: 'inbox.updated', item: accepted });
      expect(useStore.getState().flash.x).toBe(true);
      expect(useStore.getState().inbox.x?.status).toBe('accepted');

      // Then the HTTP response: same item, nothing removed.
      respond(new Response(JSON.stringify({ item: accepted }), { status: 200 }));
      await done;
      expect(useStore.getState().flash.x).toBe(true);
      expect(useStore.getState().answering.x).toBeUndefined();
      expect(useStore.getState().inbox.x).toMatchObject({ status: 'accepted', comment: 'fine' });
      vi.advanceTimersByTime(2000);
      expect(useStore.getState().flash.x).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('answering twice sends once, and answering an item that is already answered sends nothing', async () => {
    const accepted = item('x', { status: 'accepted', resolvedAt: '2026-10-30T10:01:00.000Z' });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ item: accepted }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      useStore.getState().handleMessage({ type: 'inbox.updated', item: item('x') });
      const first = useStore.getState().resolveInbox('x', 'accept', null);
      const second = useStore.getState().resolveInbox('x', 'accept', null);
      await Promise.all([first, second]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await useStore.getState().resolveInbox('x', 'veto', 'late');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(useStore.getState().inbox.x?.status).toBe('accepted');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows a console message from another agent as a note, not as the user', () => {
    const items: TranscriptItem[] = [
      { kind: 'user_message', seq: 1, ts: '2026-10-30T10:00:00.000Z', text: 'hello' },
      { kind: 'user_message', seq: 2, ts: '2026-10-30T10:00:01.000Z', text: '[message from scraper] all 12 fixtures done' },
      { kind: 'user_message', seq: 3, ts: '2026-10-30T10:00:02.000Z', text: '[console] Your request "Use Postgres" was ACCEPTED. Comment: pin v16' },
    ];
    const entries = buildTimeline({ ...emptyTranscript(), items, load: 'ready' });
    expect(entries.map((e) => e.type)).toEqual(['user', 'note', 'note']);
    expect(entries[1]).toMatchObject({ from: 'scraper', body: 'all 12 fixtures done' });
    expect(entries[2]).toMatchObject({ from: null, body: 'Your request "Use Postgres" was ACCEPTED. Comment: pin v16' });
  });
});
