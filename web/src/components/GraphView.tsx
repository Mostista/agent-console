import { useEffect, useState } from 'react';
import type { AgentSummary } from '@console/shared';
import { isBusy, present } from '../lib/agentView';
import { formatTokens, shortModel } from '../lib/format';
import { useStore } from '../state/store';
import { AgentPanel } from './AgentPanel';
import { Icon } from './Icon';
import { Sprite } from './Sprite';

function AgentCard({ agent, selected, onOpen }: { agent: AgentSummary; selected: boolean; onOpen: () => void }) {
  const activity = useStore((s) => s.activity[agent.config.id]);
  const p = present(agent, activity);
  const busy = isBusy(agent.status.state);
  const gen = agent.status.generation;
  return (
    <button type="button" className={`node${selected ? ' selected' : ''}`} onClick={onOpen} data-agent={agent.config.id} aria-label={`${agent.config.name}, ${p.label}`}>
      <div className="n-left">
        <Sprite sprite={agent.config.sprite} size={48} working={busy} idle={!busy} />
      </div>
      <div className="n-text">
        <div className="n-name">{agent.config.name}</div>
        <div className="n-meta model" title={agent.config.model}>
          {shortModel(agent.config.model)}
        </div>
        <div className="n-meta row">
          <span>ctx {formatTokens(agent.status.contextTokens)}</span>
          {gen > 1 && (
            <span className="gen" title={`generation ${gen}`}>
              g{gen}
            </span>
          )}
        </div>
      </div>
      <div className="n-status">
        <span className={`sdot ${p.tone === 'work' ? 'work' : p.tone === 'error' ? 'err' : ''}`} />
        <span className={`st${p.tone === 'error' ? ' bad' : ''}`}>{p.label}</span>
        {p.detail && <span className="n-detail">· {p.detail}</span>}
      </div>
    </button>
  );
}

function Summary({ agents }: { agents: AgentSummary[] }) {
  const working = agents.filter((a) => isBusy(a.status.state)).length;
  const failed = agents.filter((a) => a.status.state === 'error').length;
  const idle = agents.length - working - failed;
  return (
    <span className="c-stats">
      <b>{agents.length}</b> {agents.length === 1 ? 'agent' : 'agents'} · <b>{working}</b> working · <b>{idle}</b> idle
      {failed > 0 && (
        <>
          {' '}
          · <span className="bad"><b>{failed}</b> {failed === 1 ? 'error' : 'errors'}</span>
        </>
      )}
    </span>
  );
}

function EmptyState() {
  const open = useStore((s) => s.setNewAgentOpen);
  return (
    <div className="empty">
      <Sprite sprite="wizard" size={48} idle />
      <h2>No agents yet</h2>
      <p>Create an agent, then click it to chat with it.</p>
      <button type="button" className="btn lg" onClick={() => open(true)}>
        <Icon name="plus" />
        New agent
      </button>
    </div>
  );
}

function SlideOver() {
  const panelId = useStore((s) => s.panel);
  const agents = useStore((s) => s.agents);
  const setPanel = useStore((s) => s.setPanel);
  const openTab = useStore((s) => s.openTab);
  // Keep the last agent mounted while the panel slides out.
  const [shown, setShown] = useState<string | null>(panelId);
  useEffect(() => {
    if (panelId) setShown(panelId);
  }, [panelId]);
  const agent = shown ? agents[shown] : undefined;
  const open = panelId !== null && agent !== undefined;
  return (
    <aside className={`panel${open ? ' open' : ''}`} aria-label="Agent details" aria-hidden={!open}>
      {agent && <AgentPanel key={agent.config.id} agent={agent} variant="slide" onClose={() => setPanel(null)} onOpenInTab={() => openTab(agent.config.id)} />}
    </aside>
  );
}

export function GraphView() {
  const agents = useStore((s) => s.agents);
  const order = useStore((s) => s.order);
  const loaded = useStore((s) => s.loaded);
  const bootError = useStore((s) => s.bootError);
  const boot = useStore((s) => s.boot);
  const panel = useStore((s) => s.panel);
  const setPanel = useStore((s) => s.setPanel);
  const setNewAgentOpen = useStore((s) => s.setNewAgentOpen);

  const list = order.map((id) => agents[id]).filter((a): a is AgentSummary => a !== undefined);
  const hasPanel = panel !== null && agents[panel] !== undefined;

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
  } else if (list.length === 0) {
    center = <EmptyState />;
  } else {
    center = (
      <div className="cards">
        {list.map((a) => (
          <AgentCard key={a.config.id} agent={a} selected={panel === a.config.id} onOpen={() => setPanel(a.config.id)} />
        ))}
      </div>
    );
  }

  return (
    <main className={`main${hasPanel ? ' has-panel' : ''}`}>
      <section className="canvas" aria-label="Agent graph">
        <div className="c-top">
          <button type="button" className="btn lg" onClick={() => setNewAgentOpen(true)}>
            <Icon name="plus" />
            New agent
          </button>
          {loaded && list.length > 0 && <Summary agents={list} />}
        </div>
        {center}
      </section>
      <SlideOver />
    </main>
  );
}
