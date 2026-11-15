import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSummary, InboxItem, TranscriptItem } from '@console/shared';
import { buildTimeline, emptyTranscript } from '../lib/transcript';
import { resetSessionSecret } from '../lib/api';
import { GRAPH_TAB, SETTINGS_TAB, useStore } from './store';

/** A fetch mock that answers /api/session like the server and everything else with `answer`. */
function serverMock(answer: (url: string, init?: RequestInit) => Response) {
  return vi.fn(async (url: string, init?: RequestInit) => (url === '/api/session' ? new Response(JSON.stringify({ secret: 'ui-secret' }), { status: 200 }) : answer(url, init)));
}

/** Like serverMock, but `answer` may hold its reply back (a pending promise) to control when the request finishes. */
function serverMockAsync(answer: (url: string, init?: RequestInit) => Promise<Response>) {
  return vi.fn((url: string, init?: RequestInit) => (url === '/api/session' ? Promise.resolve(new Response(JSON.stringify({ secret: 'ui-secret' }), { status: 200 })) : answer(url, init)));
}

function agent(id: string, state: AgentSummary['status']['state'] = 'idle'): AgentSummary {
  return {
    config: { id, name: id, role: 'worker', customRole: null, fallbackModel: null, fastMode: false, model: 'claude-haiku-5-5', effort: 'medium', mode: 'lean', handoffThreshold: 100_000, sprite: 'knight', systemPrompt: '', reportsTo: null, cwd: null },
    status: {
      agentId: id, state, generation: 1, sessionId: null, contextTokens: 0, contextWindow: null, handoffThreshold: 100_000,
      tokensUsedTotal: 0, tokensThisGen: 0, costUsd: 0, fastMode: null, queued: 0, paused: false, work: 'ready', interrupted: null, board: null, error: null, updatedAt: '2026-10-30T10:00:00.000Z',
    },
  };
}

const toolCall = (seq: number): TranscriptItem => ({ kind: 'tool_call', seq, ts: '2026-10-30T10:00:00.000Z', toolUseId: 't1', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' }, startedAt: '2026-10-30T10:00:00.000Z' });

beforeEach(() => {
  useStore.setState({ agents: {}, order: [], activity: {}, transcripts: {}, tabs: [], active: GRAPH_TAB, panel: null, loaded: true, inbox: {}, inboxList: [], pendingByAgent: {}, blockingByAgent: {}, pendingCount: 0, flash: {}, answering: {} });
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
    expect(useStore.getState().activity.a).toBe('run the tests');
    // A tool result does not change what the agent is doing.
    handleMessage({ type: 'transcript.appended', agentId: 'a', items: [{ kind: 'tool_result', seq: 2, ts: '2026-10-30T10:00:01.000Z', toolUseId: 't1', ok: true, preview: 'ok', fullLength: 2, durationMs: 5 }] });
    expect(useStore.getState().activity.a).toBe('run the tests');

    useStore.setState({ transcripts: { a: { ...emptyTranscript(), load: 'ready' } } });
    handleMessage({ type: 'transcript.appended', agentId: 'a', items: [toolCall(3)] });
    expect(useStore.getState().transcripts.a?.items.map((i) => i.seq)).toEqual([3]);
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

describe('store: snapshot, batched deltas and the role prompt', () => {
  it('applies a snapshot message in one update: agents, order, inbox, settings and usage', () => {
    const { handleMessage } = useStore.getState();
    useStore.setState({ agents: { gone: agent('gone') }, order: ['gone'], loaded: false });
    let updates = 0;
    const unsubscribe = useStore.subscribe(() => updates++);
    const pending: InboxItem = {
      id: 'i1', agentId: 'a', kind: 'question', title: 'q', detail: '', tool: null, status: 'pending', comment: null, createdAt: '2026-10-30T10:00:00.000Z', resolvedAt: null,
      blocking: false, agentSays: null, longInput: false, deliveryFailed: false, options: null, answer: null, source: null,
    } as InboxItem;
    handleMessage({
      type: 'snapshot',
      agents: [agent('a'), agent('b', 'working')],
      order: ['a', 'b'],
      inbox: [pending],
      settings: { workspaceDir: 'C:/w' } as never,
      usage: { pastHourTokens: 5, perAgent: [], windows: { fiveHour: null, sevenDay: null }, cutoff: null } as never,
    });
    unsubscribe();
    const s = useStore.getState();
    expect(updates).toBe(1);
    expect(s.order).toEqual(['a', 'b']);
    expect(Object.keys(s.agents)).toEqual(['a', 'b']); // the agent the server no longer has is dropped
    expect(s.pendingCount).toBe(1);
    expect(s.pendingByAgent.a).toBeDefined();
    expect(s.settings).toMatchObject({ workspaceDir: 'C:/w' });
    expect(s.usage?.pastHourTokens).toBe(5);
    expect(s.loaded).toBe(true);
  });

  it('applies transcript.deltas as a batch, in order', async () => {
    useStore.setState({ transcripts: { a: { ...emptyTranscript(), load: 'ready' } } });
    const d = (text: string) => ({ messageId: 'm1', blockIndex: 0, kind: 'text' as const, text });
    useStore.getState().handleMessage({ type: 'transcript.deltas', agentId: 'a', deltas: [d('Hel'), d('lo '), d('there')] });
    await vi.waitFor(() => expect(Object.keys(useStore.getState().transcripts.a!.streams)).toHaveLength(1));
    expect(buildTimeline(useStore.getState().transcripts.a!)[0]).toMatchObject({ blocks: [{ text: 'Hello there', streaming: true }] });
    expect(useStore.getState().activity.a).toBe('writing');
  });

  it('keeps the role prompt it has when a live agent.updated leaves it out', () => {
    const { handleMessage } = useStore.getState();
    const full = agent('a');
    full.config.systemPrompt = 'Be brief.';
    handleMessage({ type: 'agent.updated', agent: full });
    const live = agent('a', 'working');
    delete (live.config as { systemPrompt?: string }).systemPrompt;
    handleMessage({ type: 'agent.updated', agent: live });
    expect(useStore.getState().agents.a?.status.state).toBe('working');
    expect(useStore.getState().agents.a?.config.systemPrompt).toBe('Be brief.');
    const edited = agent('a', 'working');
    edited.config.systemPrompt = 'Be very brief.';
    handleMessage({ type: 'agent.updated', agent: edited });
    expect(useStore.getState().agents.a?.config.systemPrompt).toBe('Be very brief.');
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

describe('store: Settings tab', () => {
  it('opens once, sits in the tab list like an agent tab, and closes back to a neighbour', () => {
    const s = useStore.getState();
    s.openTab('a');
    s.openSettings();
    s.openSettings(); // clicking the sliders icon again just switches to it
    expect(useStore.getState()).toMatchObject({ tabs: ['a', SETTINGS_TAB], active: SETTINGS_TAB, panel: null });
    s.activateIndex(3); // Ctrl+3 = second tab after Graph
    expect(useStore.getState().active).toBe(SETTINGS_TAB);
    s.closeTab(SETTINGS_TAB);
    expect(useStore.getState()).toMatchObject({ tabs: ['a'], active: 'a' });
  });

  it('survives boot(), which only drops agent tabs whose agent is gone', async () => {
    vi.stubGlobal('fetch', serverMock((url) => new Response(JSON.stringify(url.startsWith('/api/agents') ? [agent('a')] : url.startsWith('/api/inbox') ? [] : { permissionMode: 'manual', workspaceDir: 'C:/w', maxConcurrentAgents: 4 }), { status: 200 })));
    resetSessionSecret();
    useStore.setState({ tabs: ['gone', SETTINGS_TAB, 'a'], active: SETTINGS_TAB });
    await useStore.getState().boot();
    expect(useStore.getState()).toMatchObject({ tabs: [SETTINGS_TAB, 'a'], active: SETTINGS_TAB });
    vi.unstubAllGlobals();
  });

  it('is remembered across a reload and stays out of the way of a deleted agent', async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) });
    useStore.getState().openTab('a');
    useStore.getState().openSettings();
    expect(JSON.parse(saved.get('console.tabs') ?? 'null')).toEqual({ tabs: ['a', SETTINGS_TAB], active: SETTINGS_TAB });
    vi.resetModules();
    const fresh = await import('./store');
    expect(fresh.useStore.getState()).toMatchObject({ tabs: ['a', SETTINGS_TAB], active: SETTINGS_TAB });
    fresh.useStore.getState().handleMessage({ type: 'agent.removed', agentId: 'a' });
    expect(fresh.useStore.getState()).toMatchObject({ tabs: [SETTINGS_TAB], active: SETTINGS_TAB });
    vi.unstubAllGlobals();
  });

  it('showAgent focuses an open tab, else opens the slide-over on the Graph', () => {
    const { handleMessage } = useStore.getState();
    handleMessage({ type: 'agent.updated', agent: agent('a') });
    handleMessage({ type: 'agent.updated', agent: agent('b') });
    useStore.getState().openTab('a');
    useStore.getState().showAgent('b');
    expect(useStore.getState()).toMatchObject({ active: GRAPH_TAB, panel: 'b' });
    useStore.getState().showAgent('a');
    expect(useStore.getState().active).toBe('a');
    useStore.getState().showAgent('nobody'); // unknown agent: nothing changes
    expect(useStore.getState().active).toBe('a');
  });
});

describe('store: inbox', () => {
  const item = (id: string, over: Partial<InboxItem> = {}): InboxItem => ({
    id, agentId: 'a', kind: 'question', title: id, detail: null, tool: null, status: 'pending', comment: null,
    createdAt: '2026-10-30T10:00:00.000Z', resolvedAt: null, blocking: false, agentSays: null, longInput: false, deliveryFailed: false, ...over,
  });

  it('showInbox expands a collapsed inbox, leaves an agent tab for the graph, and bumps the focus counter each time', () => {
    useStore.setState({ inboxCollapsed: true, active: 'agent-tab', tabs: ['agent-tab'], inboxFocus: 0 });
    useStore.getState().showInbox();
    expect(useStore.getState()).toMatchObject({ inboxCollapsed: false, active: GRAPH_TAB, inboxFocus: 1 });
    useStore.getState().showInbox();
    expect(useStore.getState().inboxFocus).toBe(2);
  });

  it('remembers where the inbox is without needing localStorage', () => {
    useStore.getState().setInboxPos({ side: 'left', top: 80 });
    useStore.getState().setInboxCollapsed(true);
    expect(useStore.getState()).toMatchObject({ inboxPos: { side: 'left', top: 80 }, inboxCollapsed: true });
    useStore.getState().setInboxCollapsed(false);
    expect(useStore.getState().inboxCollapsed).toBe(false);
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
      resetSessionSecret();
      const fetchMock = serverMock(() => new Response(JSON.stringify({ item: answered }), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      useStore.getState().handleMessage({ type: 'inbox.updated', item: item('x') });
      await useStore.getState().resolveInbox('x', 'veto', 'no');
      const [url, init] = fetchMock.mock.calls.find((c) => c[0] !== '/api/session') as unknown as [string, RequestInit];
      expect(url).toBe('/api/inbox/x/resolve');
      expect(JSON.parse(String(init.body))).toEqual({ decision: 'veto', comment: 'no' });
      expect((init.headers as Record<string, string>)['x-console-secret']).toBe('ui-secret');
      expect(useStore.getState().inbox.x?.status).toBe('vetoed');
      expect(useStore.getState().flash.x).toBe(true);
      vi.advanceTimersByTime(2000);
      expect(useStore.getState().flash.x).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('answering a question sends decision accept with the answer, and shows it at once; a skip sends no answer', async () => {
    resetSessionSecret();
    const answered = item('q', { kind: 'question', status: 'accepted', answer: 'warm', resolvedAt: '2026-10-30T10:01:00.000Z' });
    const fetchMock = serverMock(() => new Response(JSON.stringify({ item: answered }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      useStore.getState().handleMessage({ type: 'inbox.updated', item: item('q', { kind: 'question', options: ['warm', 'cool'] }) });
      const done = useStore.getState().resolveInbox('q', 'accept', null, 'warm');
      expect(useStore.getState().answering.q).toEqual({ decision: 'accept', comment: null, answer: 'warm' });
      await done;
      const sends = fetchMock.mock.calls.filter((c) => c[0] !== '/api/session') as unknown as Array<[string, RequestInit]>;
      expect(JSON.parse(String(sends[0]![1].body))).toEqual({ decision: 'accept', answer: 'warm' });
      expect(useStore.getState().inbox.q).toMatchObject({ status: 'accepted', answer: 'warm' });

      useStore.getState().handleMessage({ type: 'inbox.updated', item: item('s', { kind: 'question' }) });
      await useStore.getState().resolveInbox('s', 'veto', null);
      const sends2 = fetchMock.mock.calls.filter((c) => c[0] !== '/api/session') as unknown as Array<[string, RequestInit]>;
      expect(JSON.parse(String(sends2[1]![1].body))).toEqual({ decision: 'veto' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a failed answer throws the server message and leaves the card pending', async () => {
    resetSessionSecret();
    vi.stubGlobal('fetch', serverMock(() => new Response(JSON.stringify({ error: { code: 'already_resolved', message: 'this item is already accepted' } }), { status: 409 })));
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
    resetSessionSecret();
    let respond: ((res: Response) => void) | undefined;
    vi.stubGlobal('fetch', serverMockAsync(() => new Promise<Response>((resolve) => (respond = resolve))));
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

      // Then the HTTP response: same item, nothing removed. (The session secret is fetched first, so wait for the real request.)
      for (let i = 0; i < 50 && !respond; i++) await Promise.resolve();
      if (!respond) throw new Error('the answer was never sent');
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
    resetSessionSecret();
    const fetchMock = serverMock(() => new Response(JSON.stringify({ item: accepted }), { status: 200 }));
    const answers = () => fetchMock.mock.calls.filter((c) => c[0] !== '/api/session').length;
    vi.stubGlobal('fetch', fetchMock);
    try {
      useStore.getState().handleMessage({ type: 'inbox.updated', item: item('x') });
      const first = useStore.getState().resolveInbox('x', 'accept', null);
      const second = useStore.getState().resolveInbox('x', 'accept', null);
      await Promise.all([first, second]);
      expect(answers()).toBe(1);
      await useStore.getState().resolveInbox('x', 'veto', 'late');
      expect(answers()).toBe(1);
      expect(useStore.getState().inbox.x?.status).toBe('accepted');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fetches the session secret once, sends it only on changes, and refetches it when the server restarted', async () => {
    resetSessionSecret();
    let serverSecret = 'first';
    const sent: Array<{ url: string; secret: string | undefined }> = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/session') return new Response(JSON.stringify({ secret: serverSecret }), { status: 200 });
      const secret = (init?.headers as Record<string, string> | undefined)?.['x-console-secret'];
      sent.push({ url, secret });
      if (init?.method === 'POST' && secret !== serverSecret) {
        return new Response(JSON.stringify({ error: { code: 'bad_secret', message: 'wrong' } }), { status: 401 });
      }
      return new Response(JSON.stringify({ item: item('x', { status: 'accepted' }) }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const sessions = () => fetchMock.mock.calls.filter((c) => c[0] === '/api/session').length;
    try {
      useStore.getState().handleMessage({ type: 'inbox.updated', item: item('x') });
      await useStore.getState().resolveInbox('x', 'accept', null);
      expect(sessions()).toBe(1);
      expect(sent).toEqual([{ url: '/api/inbox/x/resolve', secret: 'first' }]);
      await useStore.getState().retryDelivery('x');
      expect(sessions()).toBe(1); // cached

      serverSecret = 'second'; // the server restarted: the cached secret is stale
      await useStore.getState().retryDelivery('x');
      expect(sessions()).toBe(2);
      expect(sent.slice(-2)).toEqual([
        { url: '/api/inbox/x/retry-delivery', secret: 'first' },
        { url: '/api/inbox/x/retry-delivery', secret: 'second' },
      ]);

      // a read never asks for or sends the secret
      await import('../lib/api').then((m) => m.api.listAgents().catch(() => undefined));
      expect(sessions()).toBe(2);
      expect(sent.at(-1)).toEqual({ url: '/api/agents', secret: undefined });
    } finally {
      vi.unstubAllGlobals();
      resetSessionSecret();
    }
  });

  it('a failed delivery stays in the inbox until retried', async () => {
    const failed = item('x', { status: 'accepted', resolvedAt: '2026-10-30T10:01:00.000Z', deliveryFailed: true });
    useStore.getState().handleMessage({ type: 'inbox.updated', item: failed });
    resetSessionSecret();
    const delivered = { ...failed, deliveryFailed: false };
    const fetchMock = serverMock(() => new Response(JSON.stringify({ item: delivered }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      await useStore.getState().retryDelivery('x');
      const call = fetchMock.mock.calls.find((c) => c[0] !== '/api/session')!;
      expect(call[0]).toBe('/api/inbox/x/retry-delivery');
      expect(useStore.getState().inbox.x?.deliveryFailed).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      resetSessionSecret();
    }
  });

  it('renaming returns the server message instead of throwing', async () => {
    useStore.getState().handleMessage({ type: 'agent.updated', agent: agent('a') });
    resetSessionSecret();
    vi.stubGlobal('fetch', serverMock(() => new Response(JSON.stringify({ error: { code: 'name_taken', message: 'an agent named "boss" already exists, pick another name' } }), { status: 409 })));
    try {
      expect(await useStore.getState().renameAgent('a', 'boss')).toMatch(/already exists/);
    } finally {
      vi.unstubAllGlobals();
      resetSessionSecret();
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

describe('store: derived inbox maps', () => {
  const inboxItem = (id: string, over: Partial<InboxItem> = {}): InboxItem => ({
    id, agentId: 'a', kind: 'approval', title: id, detail: null, tool: null, status: 'pending', comment: null,
    createdAt: '2026-10-30T10:00:00.000Z', resolvedAt: null, blocking: false, agentSays: null, longInput: false, deliveryFailed: false, ...over,
  });

  it('recomputes pending counts, the blocking flag and the sorted list on every inbox update', () => {
    const { handleMessage } = useStore.getState();
    handleMessage({ type: 'inbox.updated', item: inboxItem('x', { blocking: true }) });
    handleMessage({ type: 'inbox.updated', item: inboxItem('y', { createdAt: '2026-10-30T11:00:00.000Z' }) });
    let s = useStore.getState();
    expect(s.pendingByAgent).toEqual({ a: 2 });
    expect(s.blockingByAgent).toEqual({ a: true });
    expect(s.pendingCount).toBe(2);
    expect(s.inboxList.map((i) => i.id)).toEqual(['y', 'x']);
    handleMessage({ type: 'inbox.updated', item: inboxItem('x', { blocking: true, status: 'accepted', resolvedAt: '2026-10-30T12:00:00.000Z' }) });
    s = useStore.getState();
    expect(s.pendingByAgent).toEqual({ a: 1 });
    expect(s.blockingByAgent).toEqual({});
    expect(s.pendingCount).toBe(1);
  });

  it('keeps only the newest 50 handled items', () => {
    const { handleMessage } = useStore.getState();
    for (let i = 0; i < 60; i++) {
      const at = new Date(Date.UTC(2026, 9, 30, 10, i)).toISOString();
      handleMessage({ type: 'inbox.updated', item: inboxItem(`h${i}`, { status: 'accepted', createdAt: at, resolvedAt: at }) });
    }
    const s = useStore.getState();
    expect(Object.keys(s.inbox).length).toBe(50);
    expect(s.inbox.h59).toBeDefined();
    expect(s.inbox.h9).toBeUndefined();
    expect(s.inboxList.length).toBe(50);
  });
});

describe('store: boot applies the snapshot in one update', () => {
  it('sets agents, inbox, settings and usage with few store notifications, and removes agents that are gone', async () => {
    const pending: InboxItem = {
      id: 'q', agentId: 'a', kind: 'approval', title: 'q', detail: null, tool: null, status: 'pending', comment: null,
      createdAt: '2026-10-30T10:00:00.000Z', resolvedAt: null, blocking: true, agentSays: null, longInput: false, deliveryFailed: false,
    };
    vi.stubGlobal('fetch', serverMock((url) => new Response(JSON.stringify(url.startsWith('/api/agents') ? [agent('a'), agent('b')] : url.startsWith('/api/inbox') ? [pending] : url.startsWith('/api/usage') ? null : { permissionMode: 'manual', workspaceDir: 'C:/w', maxConcurrentAgents: 4 }), { status: 200 })));
    resetSessionSecret();
    useStore.setState({ loaded: false, agents: { gone: agent('gone') }, order: ['gone'], tabs: ['gone'], active: 'gone', panel: 'gone' });
    let calls = 0;
    const unsub = useStore.subscribe(() => calls++);
    await useStore.getState().boot();
    unsub();
    const s = useStore.getState();
    expect(calls).toBe(2); // the bootError reset, then the whole snapshot
    expect(s.order).toEqual(['a', 'b']);
    expect(Object.keys(s.agents).sort()).toEqual(['a', 'b']);
    expect(s).toMatchObject({ loaded: true, tabs: [], active: GRAPH_TAB, panel: null, pendingCount: 1 });
    expect(s.blockingByAgent).toEqual({ a: true });
    expect(s.settings).toMatchObject({ workspaceDir: 'C:/w' });
  });
});
