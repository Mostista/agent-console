import { useEffect, useRef } from 'react';
import { AgentPanel } from './components/AgentPanel';
import { GlobalSettings } from './components/GlobalSettings';
import { GraphView } from './components/GraphView';
import { MenuHost } from './components/MenuHost';
import { NewAgentModal } from './components/NewAgentModal';
import { TabStrip } from './components/TabStrip';
import { Toast } from './components/Toast';
import { UsageBar } from './components/UsageBar';
import { firstRunPanel } from './lib/agentView';
import { ConsoleSocket } from './lib/socket';
import { useMenu } from './state/menuStore';
import { startNotifications } from './lib/notificationsRuntime';
import { GRAPH_TAB, SETTINGS_TAB, useStore } from './state/store';

const HASH_PREFIX = '#agent=';

function panelFromHash(): string | null {
  const h = window.location.hash;
  return h.startsWith(HASH_PREFIX) ? decodeURIComponent(h.slice(HASH_PREFIX.length)) || null : null;
}

/** Connects the socket, loads the first snapshot, and wires the keyboard and #agent=<id> hash. */
function useAppWiring() {
  const panel = useStore((s) => s.panel);
  const panelMissing = useStore((s) => s.loaded && s.panel !== null && s.agents[s.panel] === undefined);
  const synced = useRef(false);

  useEffect(() => {
    const socket = new ConsoleSocket();
    socket.start();
    void useStore.getState().boot();
    return () => socket.stop();
  }, []);

  // Desktop notifications: watches the store and the websocket stream; never asks the browser for permission by itself.
  useEffect(() => startNotifications(), []);

  // hash -> panel
  useEffect(() => {
    useStore.getState().setPanel(panelFromHash());
    const onHash = () => useStore.getState().setPanel(panelFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // panel -> hash (replaceState: the panel is a view of the Graph, not a history entry)
  useEffect(() => {
    if (!synced.current) {
      synced.current = true;
      if (panel === null) return;
    }
    const want = panel ? `${HASH_PREFIX}${encodeURIComponent(panel)}` : '';
    if (window.location.hash !== want) {
      history.replaceState(null, '', want === '' ? window.location.pathname + window.location.search : want);
    }
  }, [panel]);

  // first run: once the first snapshot is in, a lone agent that was never started opens its panel (once per page load)
  const loaded = useStore((s) => s.loaded);
  const firstRunChecked = useRef(false);
  useEffect(() => {
    if (!loaded || firstRunChecked.current) return;
    firstRunChecked.current = true;
    const s = useStore.getState();
    const id = firstRunPanel(Object.values(s.agents), { urlNamesAgent: panelFromHash() !== null, graphActive: s.active === GRAPH_TAB });
    if (id) s.setPanel(id);
  }, [loaded]);

  // a #agent=<id> that names no agent closes the panel once agents are known
  useEffect(() => {
    if (panelMissing) useStore.getState().setPanel(null);
  }, [panelMissing]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      if (e.key === 'Escape') {
        const m = useMenu.getState();
        // An open menu, dialog or rename field handles its own Esc.
        if (m.menu || m.dialog || m.renaming) return;
        if (s.newAgentOpen) s.setNewAgentOpen(false);
        else if (m.selected.length > 0 && s.active === GRAPH_TAB) m.clearSelection();
        else if (s.panel && s.active === GRAPH_TAB) s.setPanel(null);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && /^[1-9]$/.test(e.key)) {
        e.preventDefault();
        s.activateIndex(Number(e.key));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function ActiveView() {
  const active = useStore((s) => s.active);
  const agent = useStore((s) => s.agents[s.active]);
  const loaded = useStore((s) => s.loaded);
  if (active === GRAPH_TAB) return <GraphView />;
  if (active === SETTINGS_TAB) return <GlobalSettings />;
  if (!agent) {
    return <main className="main">{loaded ? <div className="empty">This agent no longer exists.</div> : <div className="empty dim">Loading…</div>}</main>;
  }
  return (
    <main className="main tab-view">
      <AgentPanel key={agent.config.id} agent={agent} variant="tab" />
    </main>
  );
}

export function App() {
  useAppWiring();
  return (
    <div className="app">
      <TabStrip />
      <ActiveView />
      <UsageBar />
      <NewAgentModal />
      <MenuHost />
      <Toast />
    </div>
  );
}
