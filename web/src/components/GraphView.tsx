import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { isBusy } from '../lib/agentView';
import { isFinished } from '../lib/shelfLogic';
import { useMenu } from '../state/menuStore';
import { useShelf } from '../state/shelfStore';
import { useStore } from '../state/store';
import { AgentPanel } from './AgentPanel';
import { CompletedShelf } from './CompletedShelf';
import { GraphCanvas } from './GraphCanvas';
import { Icon } from './Icon';
import { InboxColumn } from './InboxColumn';
import { Sprite } from './Sprite';

/** Counts the agents on the graph (not the finished ones on the shelf) as three numbers, so only a change of a count re-renders the stats. */
function useGraphCounts(): { total: number; working: number; failed: number } {
  const [total, working, failed] = useStore(
    useShallow((st) => {
      let t = 0;
      let w = 0;
      let f = 0;
      for (const id of st.order) {
        const a = st.agents[id];
        if (a === undefined || isFinished(a)) continue;
        t++;
        if (isBusy(a.status.state)) w++;
        else if (a.status.state === 'error') f++;
      }
      return [t, w, f] as const;
    }),
  );
  return { total, working, failed };
}

/** `done` counts the finished agents on the shelf (not part of the agent total). */
function Summary({ done }: { done: number }) {
  const requests = useStore((s) => s.pendingCount);
  const { total, working, failed } = useGraphCounts();
  const idle = total - working - failed;
  const picked = useMenu((s) => s.selected.length);
  const showInbox = useStore((s) => s.showInbox);
  // The total branches like a tree into one row per state; the error row only appears when an agent failed, the done row once something finished.
  const rows = 2 + (failed > 0 ? 1 : 0) + (done > 0 ? 1 : 0);
  const h = rows * 13 + (rows - 1) * 6;
  const ys = Array.from({ length: rows }, (_, i) => 6.5 + i * 19);
  const summary = `${total} ${total === 1 ? 'agent' : 'agents'}: ${working} working, ${idle} idle${failed > 0 ? `, ${failed} ${failed === 1 ? 'error' : 'errors'}` : ''}${done > 0 ? `, ${done} done` : ''}`;
  return (
    <span className="c-stats">
      <span className="c-total">
        <b>{total}</b> {total === 1 ? 'agent' : 'agents'}
      </span>
      {/* Where the top bar is too narrow for the tree, this one token stands in for it (see inbox.css): the total, then the working count. */}
      <span className="c-compact" title={summary}>
        <b>{total}</b>
        <span className="c-cw">
          {' · '}
          <b>{working}</b> working
          {failed > 0 && (
            <span className="bad">
              {' · '}
              <b>{failed}</b> {failed === 1 ? 'error' : 'errors'}
            </span>
          )}
        </span>
      </span>
      <svg className="c-branch" width="22" height={h} viewBox={`0 0 22 ${h}`} aria-hidden="true">
        <path d={`M0 ${h / 2} H8 M8 ${ys[0]} V${ys[rows - 1]}${ys.map((y) => ` M8 ${y} H20`).join('')}`} />
      </svg>
      <span className="c-rows">
        <span>
          <i className="sdot work" />
          <b>{working}</b> working
        </span>
        <span>
          <i className="sdot" />
          <b>{idle}</b> idle
        </span>
        {failed > 0 && (
          <span className="bad">
            <i className="sdot err" />
            <b>{failed}</b> {failed === 1 ? 'error' : 'errors'}
          </span>
        )}
        {done > 0 && (
          <button type="button" className="c-done-row" title="Show the Completed shelf" onClick={() => useShelf.getState().reveal()}>
            <span className="tick">
              <Icon name="check" />
            </span>
            <b>{done}</b> done
          </button>
        )}
      </span>
      {picked > 0 && (
        <span className="sel" title="Press Esc to clear the selection">
          <b>{picked}</b> selected
        </span>
      )}
      <span className="div" />
      <button
        type="button"
        className={`c-req${requests > 0 ? ' amb' : ' none'}`}
        aria-label={requests === 0 ? 'Requests: none pending. Open the inbox' : `Requests: ${requests} pending. Open the inbox`}
        title="Show the inbox"
        onClick={showInbox}
      >
        <b>{requests}</b> {requests === 1 ? 'request' : 'requests'}
      </button>
    </span>
  );
}

function EmptyState({ finished }: { finished: number }) {
  const open = useStore((s) => s.setNewAgentOpen);
  return (
    <div className="empty">
      <Sprite sprite="wizard" size={48} idle />
      <h2>{finished > 0 ? 'Nothing on the graph' : 'No agents yet'}</h2>
      <p>{finished > 0 ? 'Everyone has finished. Revive an agent from Completed below, or create a new one.' : 'Create an agent, then click it to chat with it.'}</p>
      <button type="button" className="btn lg" onClick={() => open(true)}>
        <Icon name="plus" />
        New agent
      </button>
    </div>
  );
}

function SlideOver() {
  const panelId = useStore((s) => s.panel);
  const setPanel = useStore((s) => s.setPanel);
  const openTab = useStore((s) => s.openTab);
  // Keep the last agent mounted while the panel slides out.
  const [shown, setShown] = useState<string | null>(panelId);
  useEffect(() => {
    if (panelId) setShown(panelId);
  }, [panelId]);
  const agent = useStore((s) => (shown ? s.agents[shown] : undefined));
  const open = panelId !== null && agent !== undefined;
  return (
    <aside className={`panel${open ? ' open' : ''}`} aria-label="Agent details" aria-hidden={!open}>
      {agent && <AgentPanel key={agent.config.id} agent={agent} variant="slide" onClose={() => setPanel(null)} onOpenInTab={() => openTab(agent.config.id)} />}
    </aside>
  );
}

export function GraphView() {
  const loaded = useStore((s) => s.loaded);
  const bootError = useStore((s) => s.bootError);
  const boot = useStore((s) => s.boot);
  const setNewAgentOpen = useStore((s) => s.setNewAgentOpen);

  // Stable while only agent contents change, so the graph does not rebuild its nodes on every live delta.
  // Finished agents are on the Completed shelf, not on the graph.
  const ids = useStore(useShallow((st) => st.order.filter((id) => st.agents[id] !== undefined && !isFinished(st.agents[id]))));
  const doneCount = useStore((st) => st.order.filter((id) => isFinished(st.agents[id])).length);
  const hasPanel = useStore((st) => st.panel !== null && st.agents[st.panel] !== undefined);
  // An agent that finished while selected is no longer on the graph: drop it from the selection.
  useEffect(() => {
    const selected = useMenu.getState().selected;
    const agents = useStore.getState().agents;
    const live = selected.filter((id) => !isFinished(agents[id]));
    if (live.length !== selected.length) useMenu.getState().setSelected(live);
  }, [ids, doneCount]);
  const inboxPos = useStore((s) => s.inboxPos);
  const inboxCollapsed = useStore((s) => s.inboxCollapsed);
  // A docked, expanded inbox keeps its column (the graph does not slide under it); a floating or collapsed one overlays the canvas.
  const dock = inboxPos.top === null && !inboxCollapsed ? ` dock-${inboxPos.side}` : '';

  let center;
  if (bootError && !loaded) {
    center = (
      <div className="empty" role="alert">
        <h2>Cannot reach the server</h2>
        <p>{bootError}</p>
        <button type="button" className="btn lg" onClick={() => void boot()}>
          Try again
        </button>
      </div>
    );
  } else if (!loaded) {
    center = <div className="empty dim">Loading agents…</div>;
  } else if (ids.length === 0) {
    center = <EmptyState finished={doneCount} />;
  } else {
    center = <GraphCanvas ids={ids} />;
  }

  return (
    <main className={`main with-inbox${dock}${hasPanel ? ' has-panel' : ''}`}>
      <section className={`canvas${loaded && ids.length > 0 ? ' has-flow' : ''}`} aria-label="Agent graph">
        <div className="c-top">
          <button type="button" className="btn lg c-new" aria-label="New agent" title="New agent" onClick={() => setNewAgentOpen(true)}>
            <Icon name="plus" />
            <span className="c-new-l">New agent</span>
          </button>
          {loaded && (ids.length > 0 || doneCount > 0) && <Summary done={doneCount} />}
        </div>
        <div className="c-stage">
          <div className="c-view">{center}</div>
          {loaded && <CompletedShelf />}
        </div>
      </section>
      <InboxColumn />
      <SlideOver />
    </main>
  );
}
