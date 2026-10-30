import { useEffect, useState } from 'react';
import type { AgentSummary } from '@console/shared';
import { isBusy, present } from '../lib/agentView';
import { hasBlockingPending } from '../lib/inbox';
import { formatTokens, shortModel } from '../lib/format';
import { roleName } from '../lib/models';
import { useMenu } from '../state/menuStore';
import { useStore } from '../state/store';
import { Composer } from './chat/Composer';
import { Transcript } from './chat/Transcript';
import { Icon } from './Icon';
import { MilestonesPane } from './MilestonesPane';
import { RequestsPane } from './RequestsPane';
import { SettingsPane } from './SettingsPane';
import { Sprite } from './Sprite';

type PaneTab = 'chat' | 'requests' | 'milestones' | 'settings';

interface AgentPanelProps {
  agent: AgentSummary;
  /** "slide": the 520px slide-over on the Graph tab. "tab": the agent's own tab, wider layout. */
  variant: 'slide' | 'tab';
  onClose?: () => void;
  onOpenInTab?: () => void;
}

function ContextMeter({ agent }: { agent: AgentSummary }) {
  const s = agent.status;
  const threshold = s.handoffThreshold || agent.config.handoffThreshold;
  const pct = threshold > 0 ? Math.min(100, Math.round((s.contextTokens / threshold) * 100)) : 0;
  return (
    <div className="ctx">
      <div className="ctx-row">
        <span>
          context <b>{formatTokens(s.contextTokens)}</b> / handoff at <b>{formatTokens(threshold)}</b>
        </span>
        <span>{pct}%</span>
      </div>
      <div className="ctx-bar" role="progressbar" aria-label="Context used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <i style={{ width: `${pct}%` }} />
      </div>
      <div className="ctx-used">
        used so far <span>{formatTokens(s.tokensUsedTotal)}</span> tok · this gen <span>{formatTokens(s.tokensThisGen)}</span>
      </div>
    </div>
  );
}

export function AgentPanel({ agent, variant, onClose, onOpenInTab }: AgentPanelProps) {
  const [tab, setTab] = useState<PaneTab>('chat');
  // "Edit role & prompt…" from the right-click menu: open Settings and put the cursor in the prompt.
  const intent = useMenu((s) => s.settingsIntent);
  useEffect(() => {
    if (!intent || intent.agentId !== agent.config.id) return;
    setTab('settings');
    useMenu.getState().setSettingsIntent(null);
    setTimeout(() => {
      const field = document.getElementById(`prompt-${agent.config.id}`);
      field?.scrollIntoView({ block: 'center' });
      field?.focus({ preventScroll: true });
    }, 60);
  }, [intent, agent.config.id]);
  const activity = useStore((s) => s.activity[agent.config.id]);
  const waiting = useStore((s) => hasBlockingPending(Object.values(s.inbox), agent.config.id));
  const p = present(agent, activity, waiting);
  const busy = isBusy(agent.status.state);
  const pending = useStore((s) => Object.values(s.inbox).filter((i) => i.agentId === agent.config.id && i.status === 'pending').length);
  const bossName = useStore((s) => (agent.config.reportsTo ? s.agents[agent.config.reportsTo]?.config.name : undefined));

  return (
    <div className={`agent-panel is-${variant}`}>
      <div className="p-head">
        <Sprite sprite={agent.config.sprite} size={32} working={busy} idle={!busy} />
        <div className="p-title">
          <div className="p-name-row">
            <span className="p-name">{agent.config.name}</span>
            <span className="gen-pill" title="Generation: increments each time the agent hands off to a fresh session">
              gen {agent.status.generation}
            </span>
          </div>
          <div className="p-sub">
            <span className="role-tag" title="Role">
              {roleName(agent.config)}
            </span>
            <span className="sep" />
            <span className="mono" title={agent.config.model}>
              {shortModel(agent.config.model)}
            </span>
            <span className="sep" />
            <span className={`sdot ${waiting ? 'wait' : p.tone === 'work' ? 'work' : p.tone === 'error' ? 'err' : ''}`} />
            <span className={p.waiting ? 'st-wait' : p.tone === 'error' ? 'st-err' : 'st'}>
              {p.label}
              {p.detail && ` · ${p.detail}`}
            </span>
          </div>
          {bossName && <div className="p-reports">Reports to {bossName}</div>}
        </div>
        {variant === 'slide' && (
          <div className="p-act">
            <button type="button" className="btn" title="Open in tab" onClick={onOpenInTab}>
              <Icon name="external" />
              Open in tab
            </button>
            <button type="button" className="icon-btn" title="Close (Esc)" aria-label="Close" onClick={onClose}>
              <Icon name="x" />
            </button>
          </div>
        )}
      </div>

      <ContextMeter agent={agent} />

      <div className="p-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'chat'} className={`p-tab${tab === 'chat' ? ' on' : ''}`} onClick={() => setTab('chat')}>
          Chat
        </button>
        <button type="button" role="tab" aria-selected={tab === 'requests'} className={`p-tab${tab === 'requests' ? ' on' : ''}`} onClick={() => setTab('requests')}>
          Requests
          {pending > 0 && <span className="cnt">{pending}</span>}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'milestones'} className={`p-tab${tab === 'milestones' ? ' on' : ''}`} onClick={() => setTab('milestones')}>
          Milestones
        </button>
        <button type="button" role="tab" aria-selected={tab === 'settings'} className={`p-tab${tab === 'settings' ? ' on' : ''}`} onClick={() => setTab('settings')}>
          Settings
        </button>
      </div>

      <div className="p-panes">
        {tab === 'chat' ? (
          <section className="pane chat">
            <Transcript agent={agent} />
            <Composer agent={agent} />
          </section>
        ) : tab === 'requests' ? (
          <section className="pane">
            <RequestsPane agent={agent} />
          </section>
        ) : tab === 'milestones' ? (
          <section className="pane">
            <MilestonesPane agent={agent} />
          </section>
        ) : (
          <section className="pane">
            <SettingsPane agent={agent} />
          </section>
        )}
      </div>
    </div>
  );
}
