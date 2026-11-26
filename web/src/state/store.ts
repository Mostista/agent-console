import { create } from 'zustand';
import type {
  AgentSummary,
  CreateAgentRequest,
  ImageInput,
  InboxDecision,
  InboxItem,
  PauseAllResponse,
  ServerMessage,
  Settings,
  TranscriptDelta,
  UpdateAgentRequest,
  UpdateAgentResponse,
  UpdateSettingsRequest,
  UsageSummary,
} from '@console/shared';
import { activityFor, isBusy } from '../lib/agentView';
import { heldReason } from '../lib/composer';
import { api, LATEST } from '../lib/api';
import { errText } from '../lib/errText';
import { DEFAULT_INBOX_POS, deriveInbox, parseInboxPos, pruneInbox, type InboxPos } from '../lib/inbox';
import { useMenu } from './menuStore';
import type { ConnectionState } from '../lib/ws';
import {
  addPending,
  applyDeltas,
  emptyTranscript,
  mergeItems,
  removePending,
  updatePending,
  type TranscriptState,
} from '../lib/transcript';

export const GRAPH_TAB = 'graph';
/** The global Settings page lives in the tab list like an agent tab (closable, remembered), under this id. It is not an agent id. */
export const SETTINGS_TAB = 'page:settings';
/** Tab ids that are not agents: boot() and removeAgent() leave them alone. */
const isPageTab = (id: string): boolean => id === SETTINGS_TAB;
const FIRST_PAGE = 200;
const OLDER_PAGE = 100;
const TABS_KEY = 'console.tabs';
const INBOX_POS_KEY = 'console.inbox.pos';
const INBOX_COLLAPSED_KEY = 'console.inbox.collapsed';
/** How long an answered card stays in the inbox as a compact "Accepted" card. */
const FLASH_MS = 1600;

/** Answers this page has sent and not finished: a second answer for the same item joins the first instead of sending again. */
const inFlight = new Map<string, Promise<void>>();

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const out = { ...record };
  delete out[key];
  return out;
}

export interface ConsoleState {
  conn: ConnectionState;
  /** True after the first agent list arrived. */
  loaded: boolean;
  bootError: string | null;
  agents: Record<string, AgentSummary>;
  order: string[];
  /** What each working agent is doing right now, derived from live transcript items. */
  activity: Record<string, string>;
  usage: UsageSummary | null;
  settings: Settings | null;
  /** Ids of agents open as tabs, in tab order. */
  tabs: string[];
  active: string;
  /** Agent shown in the slide-over on the Graph tab. */
  panel: string | null;
  newAgentOpen: boolean;
  transcripts: Record<string, TranscriptState>;
  toast: string | null;
  /** Every inbox item the server has told us about, by id. */
  inbox: Record<string, InboxItem>;
  /** Derived from `inbox` in one place (setInbox), so components read a number or a flag instead of scanning every item on every store update. */
  inboxList: InboxItem[];
  pendingByAgent: Record<string, number>;
  blockingByAgent: Record<string, boolean>;
  /** Items that still need the user (pending, or answered but undelivered). */
  pendingCount: number;
  /** Items the user just answered here: shown as a compact "Accepted" card for a moment before they move to History. */
  flash: Record<string, true>;
  /** Answers sent from this page that the server has not confirmed yet. The card shows them at once. */
  answering: Record<string, { decision: InboxDecision; comment: string | null; answer: string | null }>;
  /** Where the user left the inbox: the side it snaps to and how far from the top (null = docked full height). Remembered in localStorage. */
  inboxPos: InboxPos;
  /** The inbox shows only its header. Remembered in localStorage. */
  inboxCollapsed: boolean;
  /** Bumps each time something asks to bring the inbox forward (the "Requests" button in the stats line). The inbox scrolls to the top and highlights itself. */
  inboxFocus: number;
}

interface Actions {
  boot(): Promise<void>;
  resync(): Promise<void>;
  setConn(conn: ConnectionState): void;
  handleMessage(m: ServerMessage): void;

  setPanel(id: string | null): void;
  openTab(id: string): void;
  /** Opens (or switches to) the global Settings tab. */
  openSettings(): void;
  /** Shows an agent: its own tab when open, else its slide-over on the Graph. Used by notification clicks. */
  showAgent(id: string): void;
  closeTab(id: string): void;
  setActive(tab: string): void;
  activateIndex(n: number): void;
  setNewAgentOpen(open: boolean): void;
  setInboxPos(pos: InboxPos): void;
  setInboxCollapsed(collapsed: boolean): void;
  /** Makes the inbox visible and expanded (from the Graph tab or an agent tab) and asks it to scroll to the pending list and highlight. */
  showInbox(): void;
  showToast(message: string | null): void;

  loadTranscript(id: string): Promise<void>;
  loadOlder(id: string): Promise<void>;
  sendMessage(id: string, text: string, images?: ImageInput[]): Promise<void>;
  retryPending(id: string, localId: string): Promise<void>;
  dismissPending(id: string, localId: string): void;
  stopAgent(id: string): Promise<void>;
  /** Stops every working, starting or queued agent on the server. Throws the server's error. */
  pauseAll(): Promise<PauseAllResponse>;
  /** Ends the wait of a sign-out or a lost connection at once (POST /api/usage/retry) and applies the usage it answers. Throws on failure. */
  retryOutage(): Promise<void>;
  updateAgent(id: string, patch: UpdateAgentRequest): Promise<UpdateAgentResponse | null>;
  createAgent(req: CreateAgentRequest): Promise<AgentSummary>;
  updateSettings(patch: UpdateSettingsRequest): Promise<void>;
  /**
   * Answers an inbox card. The card shows the answer at once; the websocket update or the HTTP response fills in the item,
   * whichever arrives first. Answering an item twice sends once. Throws the server's error message, and then the card goes back to pending.
   */
  /** `answer`: a question's answer (an option or the user's own words), sent with decision 'accept'. */
  resolveInbox(id: string, decision: InboxDecision, comment: string | null, answer?: string | null): Promise<void>;
  /** Hands an accepted or vetoed answer to the agent again after a failed delivery. Throws the server's error message. */
  retryDelivery(id: string): Promise<void>;
  /** Renames an agent. Returns the server's error message (for example a name that is taken), or null when it worked. */
  renameAgent(id: string, name: string): Promise<string | null>;
}

function loadTabs(): { tabs: string[]; active: string } {
  try {
    const raw = JSON.parse(localStorage.getItem(TABS_KEY) ?? 'null') as { tabs?: unknown; active?: unknown } | null;
    const tabs = Array.isArray(raw?.tabs) ? raw.tabs.filter((t): t is string => typeof t === 'string') : [];
    const active = typeof raw?.active === 'string' && (raw.active === GRAPH_TAB || tabs.includes(raw.active)) ? raw.active : GRAPH_TAB;
    return { tabs, active };
  } catch {
    return { tabs: [], active: GRAPH_TAB };
  }
}

function saveTabs(tabs: string[], active: string): void {
  try {
    localStorage.setItem(TABS_KEY, JSON.stringify({ tabs, active }));
  } catch {
    /* storage unavailable: tabs just won't persist */
  }
}


const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `l${Date.now()}${Math.random().toString(36).slice(2)}`;

// Streamed chunks arrive many times a second; apply them once per frame.
let deltaQueue: Array<{ agentId: string; delta: TranscriptDelta }> = [];
let deltaTimer: ReturnType<typeof setTimeout> | number | null = null;

function scheduleFlush(flush: () => void): void {
  if (deltaTimer !== null) return;
  const run = () => {
    deltaTimer = null;
    flush();
  };
  deltaTimer = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : setTimeout(run, 16);
}

function loadInboxPos(): InboxPos {
  try {
    return parseInboxPos(localStorage.getItem(INBOX_POS_KEY));
  } catch {
    return DEFAULT_INBOX_POS;
  }
}

function loadInboxCollapsed(): boolean {
  try {
    return localStorage.getItem(INBOX_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: the inbox just won't remember */
  }
}

const initialTabs = loadTabs();

/** Live agent.updated messages leave out config.systemPrompt unless it changed: the one the page has stays. */
function keepPrompt(existing: AgentSummary | undefined, incoming: AgentSummary): AgentSummary {
  if (typeof incoming.config.systemPrompt === 'string' || !existing) return incoming;
  return { ...incoming, config: { ...incoming.config, systemPrompt: existing.config.systemPrompt } };
}

export const useStore = create<ConsoleState & Actions>((set, get) => {
  const patchTranscript = (id: string, fn: (t: TranscriptState) => TranscriptState) =>
    set((s) => ({ transcripts: { ...s.transcripts, [id]: fn(s.transcripts[id] ?? emptyTranscript()) } }));

  /** Newest wins: a slow PATCH/stop response must not overwrite a websocket update that is already newer. */
  const upsertAgent = (agent: AgentSummary) =>
    set((s) => {
      const existing = s.agents[agent.config.id];
      if (existing && existing.status.updatedAt > agent.status.updatedAt) return s;
      return {
        agents: { ...s.agents, [agent.config.id]: keepPrompt(existing, agent) },
        order: s.order.includes(agent.config.id) ? s.order : [...s.order, agent.config.id],
      };
    });

  /** A deleted (archived) agent leaves the graph, the tabs, the panel and every picker. Its chat history stays on the server. */
  const removeAgent = (id: string) => {
    set((s) => {
      if (!(id in s.agents) && !s.tabs.includes(id)) return s;
      const agents = { ...s.agents };
      delete agents[id];
      const transcripts = { ...s.transcripts };
      delete transcripts[id];
      const tabs = s.tabs.filter((t) => t !== id);
      const active = s.active === id ? GRAPH_TAB : s.active;
      saveTabs(tabs, active);
      return { agents, transcripts, order: s.order.filter((o) => o !== id), tabs, active, panel: s.panel === id ? null : s.panel };
    });
    useMenu.getState().forget(id);
  };

  /** The inbox patch for a new set of items: pruned to the server's snapshot size, with the derived maps recomputed once. */
  const inboxPatch = (items: Record<string, InboxItem>) => {
    const inbox = pruneInbox(items);
    return { inbox, ...deriveInbox(inbox) };
  };
  const upsertInbox = (item: InboxItem) => set((s) => inboxPatch({ ...s.inbox, [item.id]: item }));

  const flushDeltas = () => {
    const queue = deltaQueue;
    deltaQueue = [];
    if (queue.length === 0) return;
    set((s) => {
      const transcripts = { ...s.transcripts };
      const activity = { ...s.activity };
      const byAgent = new Map<string, TranscriptDelta[]>();
      for (const q of queue) byAgent.set(q.agentId, [...(byAgent.get(q.agentId) ?? []), q.delta]);
      for (const [agentId, deltas] of byAgent) {
        activity[agentId] = deltas[deltas.length - 1]!.kind === 'thinking' ? 'thinking' : 'writing';
        const t = transcripts[agentId];
        if (t && t.load !== 'idle') transcripts[agentId] = applyDeltas(t, deltas);
      }
      return { transcripts, activity };
    });
  };

  /** The whole state the page draws from (REST boot or the ws snapshot) in ONE set: one render, one derived-inbox pass. */
  const applySnapshot = (data: {
    agents: AgentSummary[] | { error: string };
    settings?: Settings;
    usage?: UsageSummary;
    inbox?: InboxItem[];
  }) => {
    let gone: string[] = [];
    set((s) => {
      const patch: Partial<ConsoleState> = {};
      if (Array.isArray(data.agents)) {
        const next = { ...s.agents };
        const order = [...s.order];
        const inOrder = new Set(order);
        const known = new Set<string>();
        for (const a of data.agents) {
          const id = a.config.id;
          known.add(id);
          const existing = next[id];
          if (existing && existing.status.updatedAt > a.status.updatedAt) continue; // newest wins, as upsertAgent
          next[id] = keepPrompt(existing, a);
          if (!inOrder.has(id)) {
            inOrder.add(id);
            order.push(id);
          }
        }
        // Agents deleted while we were offline (or from another window).
        gone = Object.keys(next).filter((id) => !known.has(id));
        const transcripts = { ...s.transcripts };
        for (const id of gone) {
          delete next[id];
          delete transcripts[id];
        }
        const tabs = s.tabs.filter((id) => known.has(id) || isPageTab(id));
        const active = s.active === GRAPH_TAB || tabs.includes(s.active) ? s.active : GRAPH_TAB;
        saveTabs(tabs, active);
        Object.assign(patch, {
          agents: next,
          order: order.filter((id) => known.has(id)),
          transcripts,
          tabs,
          active,
          panel: s.panel !== null && gone.includes(s.panel) ? null : s.panel,
          loaded: true,
        });
      } else {
        patch.bootError = data.agents.error;
      }
      if (data.settings) patch.settings = data.settings;
      if (data.usage) patch.usage = data.usage;
      if (data.inbox) {
        const merged = { ...s.inbox };
        for (const item of data.inbox) merged[item.id] = item;
        Object.assign(patch, inboxPatch(merged));
      }
      return patch;
    });
    for (const id of gone) useMenu.getState().forget(id);
  };

  return {
    conn: 'connecting',
    loaded: false,
    bootError: null,
    agents: {},
    order: [],
    activity: {},
    usage: null,
    settings: null,
    tabs: initialTabs.tabs,
    active: initialTabs.active,
    panel: null,
    newAgentOpen: false,
    transcripts: {},
    toast: null,
    inbox: {},
    inboxList: [],
    pendingByAgent: {},
    blockingByAgent: {},
    pendingCount: 0,
    flash: {},
    answering: {},
    inboxPos: loadInboxPos(),
    inboxCollapsed: loadInboxCollapsed(),
    inboxFocus: 0,

    async boot() {
      set({ bootError: null });
      const [agents, settings, usage, inbox] = await Promise.allSettled([api.listAgents(), api.getSettings(), api.usage(), api.inboxSnapshot()]);
      applySnapshot({
        agents: agents.status === 'fulfilled' ? agents.value : { error: errText(agents.reason) },
        settings: settings.status === 'fulfilled' ? settings.value : undefined,
        usage: usage.status === 'fulfilled' ? usage.value : undefined,
        inbox: inbox.status === 'fulfilled' ? inbox.value : undefined,
      });
    },

    /** After a reconnect: refresh snapshots and catch up on transcript items missed while offline. */
    async resync() {
      await get().boot();
      const ready = Object.entries(get().transcripts).filter(([, t]) => t.load === 'ready');
      await Promise.all(
        ready.map(async ([id, t]) => {
          const last = t.items.length > 0 ? t.items[t.items.length - 1]!.seq : 0;
          try {
            const page = await api.transcript(id, { after: last, limit: 1000 });
            patchTranscript(id, (cur) => mergeItems(cur, page.items));
          } catch {
            /* the next reconnect tries again */
          }
        }),
      );
    },

    setConn(conn) {
      set({ conn });
    },

    handleMessage(m) {
      switch (m.type) {
        case 'agent.updated':
          upsertAgent(m.agent);
          break;
        case 'agent.removed':
          removeAgent(m.agentId);
          break;
        case 'transcript.appended': {
          const t = get().transcripts[m.agentId];
          if (t && t.load !== 'idle') patchTranscript(m.agentId, (cur) => mergeItems(cur, m.items));
          let next: string | null | undefined;
          for (const item of m.items) {
            if (item.parentToolUseId) continue;
            const a = item.kind === 'tool_call' ? activityFor(item.kind, item.name, item.input) : activityFor(item.kind);
            if (a !== undefined) next = a;
          }
          if (next !== undefined) {
            set((s) => {
              const activity = { ...s.activity };
              if (next === null) delete activity[m.agentId];
              else activity[m.agentId] = next;
              return { activity };
            });
          }
          break;
        }
        case 'transcript.delta':
          deltaQueue.push({ agentId: m.agentId, delta: m.delta });
          scheduleFlush(flushDeltas);
          break;
        case 'transcript.deltas':
          for (const delta of m.deltas) deltaQueue.push({ agentId: m.agentId, delta });
          scheduleFlush(flushDeltas);
          break;
        case 'snapshot':
          applySnapshot({ agents: m.agents, settings: m.settings, usage: m.usage, inbox: m.inbox });
          break;
        case 'usage.updated':
          set({ usage: m.usage });
          break;
        case 'inbox.updated':
          upsertInbox(m.item);
          break;
        case 'hello':
          break;
        case 'error':
          get().showToast(m.message);
          break;
      }
    },

    setPanel(id) {
      set({ panel: id });
    },

    openTab(id) {
      set((s) => {
        const tabs = s.tabs.includes(id) ? s.tabs : [...s.tabs, id];
        saveTabs(tabs, id);
        return { tabs, active: id, panel: null };
      });
    },

    openSettings() {
      get().openTab(SETTINGS_TAB);
    },

    showAgent(id) {
      const s = get();
      if (!s.agents[id]) return;
      if (s.tabs.includes(id)) s.setActive(id);
      else {
        saveTabs(s.tabs, GRAPH_TAB);
        set({ active: GRAPH_TAB, panel: id });
      }
    },

    closeTab(id) {
      set((s) => {
        const i = s.tabs.indexOf(id);
        if (i < 0) return s;
        const tabs = s.tabs.filter((t) => t !== id);
        const active = s.active === id ? (tabs[i - 1] ?? tabs[i] ?? GRAPH_TAB) : s.active;
        saveTabs(tabs, active);
        return { tabs, active };
      });
    },

    setActive(tab) {
      set((s) => {
        if (tab !== GRAPH_TAB && !s.tabs.includes(tab)) return s;
        saveTabs(s.tabs, tab);
        return { active: tab };
      });
    },

    activateIndex(n) {
      const s = get();
      if (n === 1) s.setActive(GRAPH_TAB);
      else {
        const id = s.tabs[n - 2];
        if (id) s.setActive(id);
      }
    },

    setNewAgentOpen(open) {
      set({ newAgentOpen: open });
    },

    setInboxPos(pos) {
      remember(INBOX_POS_KEY, JSON.stringify(pos));
      set({ inboxPos: pos });
    },

    setInboxCollapsed(collapsed) {
      remember(INBOX_COLLAPSED_KEY, collapsed ? '1' : '0');
      set({ inboxCollapsed: collapsed });
    },

    showInbox() {
      remember(INBOX_COLLAPSED_KEY, '0');
      set((s) => {
        saveTabs(s.tabs, GRAPH_TAB);
        return { active: GRAPH_TAB, inboxCollapsed: false, inboxFocus: s.inboxFocus + 1 };
      });
    },

    showToast(message) {
      set({ toast: message });
    },

    async loadTranscript(id) {
      const cur = get().transcripts[id];
      if (cur && (cur.load === 'loading' || cur.load === 'ready')) return;
      patchTranscript(id, (t) => ({ ...t, load: 'loading', error: null }));
      try {
        const page = await api.transcript(id, { before: LATEST, limit: FIRST_PAGE });
        patchTranscript(id, (t) => {
          const merged = mergeItems(t, page.items, { older: true });
          const first = page.items[0]?.seq ?? 1;
          return { ...merged, load: 'ready', hasMore: page.items.length > 0 && first > 1 };
        });
      } catch (e) {
        patchTranscript(id, (t) => ({ ...t, load: 'error', error: errText(e) }));
      }
    },

    async loadOlder(id) {
      const t = get().transcripts[id];
      if (!t || !t.hasMore || t.loadingMore || t.load !== 'ready') return;
      const oldest = t.items[0]?.seq;
      if (oldest === undefined) return;
      patchTranscript(id, (cur) => ({ ...cur, loadingMore: true }));
      try {
        const page = await api.transcript(id, { before: oldest, limit: OLDER_PAGE });
        patchTranscript(id, (cur) => {
          const merged = mergeItems(cur, page.items, { older: true });
          const first = page.items[0]?.seq ?? 1;
          // `paged`: the user went back through history, so the memory cap stops trimming the front for this agent.
          return { ...merged, loadingMore: false, paged: true, hasMore: page.items.length > 0 && first > 1 };
        });
      } catch {
        patchTranscript(id, (cur) => ({ ...cur, loadingMore: false }));
      }
    },

    async sendMessage(id, text, images) {
      const agent = get().agents[id];
      const localId = newId();
      // The CLI queues a message sent mid-turn, so show it as queued right away.
      patchTranscript(id, (t) => addPending(t, { localId, text, sentAt: Date.now(), queued: agent ? isBusy(agent.status.state) : false, failed: null }));
      try {
        const res = await api.sendMessage(id, text, images);
        upsertAgent(res.agent);
        if (res.queued) patchTranscript(id, (t) => updatePending(t, localId, { queued: true, held: heldReason(res.agent.status.work, get().usage?.limit) }));
      } catch (e) {
        patchTranscript(id, (t) => updatePending(t, localId, { failed: errText(e) }));
      }
    },

    async retryPending(id, localId) {
      const p = get().transcripts[id]?.pending.find((x) => x.localId === localId);
      if (!p) return;
      patchTranscript(id, (t) => removePending(t, localId));
      await get().sendMessage(id, p.text);
    },

    dismissPending(id, localId) {
      patchTranscript(id, (t) => removePending(t, localId));
    },

    async stopAgent(id) {
      try {
        upsertAgent(await api.stop(id));
      } catch (e) {
        get().showToast(`Could not stop the agent: ${errText(e)}`);
      }
    },

    async pauseAll() {
      // Agent states follow over the websocket as each process exits.
      return api.pauseAll();
    },

    async retryOutage() {
      // The answer is the usage after the wait ended; later changes follow over the websocket as `usage.updated`.
      const res = await api.retryUsage();
      set({ usage: res.usage });
    },

    async updateAgent(id, patch) {
      try {
        const res = await api.updateAgent(id, patch);
        upsertAgent(res.agent);
        return res;
      } catch (e) {
        get().showToast(`Could not save: ${errText(e)}`);
        return null;
      }
    },

    /** Throws the server's error message on failure so the form can show it inline. */
    async createAgent(req) {
      const agent = await api.createAgent(req);
      upsertAgent(agent);
      get().openTab(agent.config.id);
      set({ newAgentOpen: false });
      return agent;
    },

    async resolveInbox(id, decision, comment, answer = null) {
      const running = inFlight.get(id);
      if (running) return running;
      // Already answered (by this page or another, as the server reported it): nothing new to send.
      const known = get().inbox[id];
      if (known && known.status !== 'pending') return;

      // Synchronous, before the request: the card switches to its compact "Accepted" view now and stays mounted.
      set((s) => ({ answering: { ...s.answering, [id]: { decision, comment, answer } }, flash: { ...s.flash, [id]: true } }));

      const send = async (): Promise<void> => {
        try {
          const res = await api.resolveInbox(id, decision, comment, answer);
          upsertInbox(res.item);
        } catch (e) {
          set((s) => ({ answering: without(s.answering, id), flash: without(s.flash, id) }));
          throw e;
        } finally {
          inFlight.delete(id);
        }
        set((s) => ({ answering: without(s.answering, id) }));
        setTimeout(() => set((s) => ({ flash: without(s.flash, id) })), FLASH_MS);
      };
      const done = send();
      inFlight.set(id, done);
      return done;
    },

    async retryDelivery(id) {
      const res = await api.retryDelivery(id);
      upsertInbox(res.item);
    },

    async renameAgent(id, name) {
      try {
        upsertAgent((await api.updateAgent(id, { name })).agent);
        return null;
      } catch (e) {
        return errText(e);
      }
    },

    async updateSettings(patch) {
      const before = get().settings;
      if (before) set({ settings: { ...before, ...patch } });
      try {
        set({ settings: await api.updateSettings(patch) });
      } catch (e) {
        if (before) set({ settings: before });
        get().showToast(`Could not save settings: ${errText(e)}`);
      }
    },
  };
});
