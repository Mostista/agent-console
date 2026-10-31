import { useEffect, useLayoutEffect, useRef, useState, type RefObject, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { AgentSummary } from '@console/shared';
import { isBusy, present, reportsLabel } from '../lib/agentView';
import { hasBlockingPending } from '../lib/inbox';
import { formatTokens, shortModel } from '../lib/format';
import {
  PANEL_W_DEFAULT,
  TOP_H_DEFAULT,
  TOP_H_FULL,
  TOP_H_MIN,
  clampPanelWidth,
  clampTopHeight,
  fitWidths,
  inboxFootprint,
  isCompactTop,
  maxPanelWidth,
  setLayoutPrefs,
  snapTopHeight,
  stepTopHeight,
  useLayoutPrefs,
  useViewportWidth,
} from '../lib/layoutPrefs';
import { beginDrag } from '../lib/dragResize';
import { roleName } from '../lib/models';
import { useMenu } from '../state/menuStore';
import { useStore } from '../state/store';
import { Composer } from './chat/Composer';
import { FinishedBar } from './FinishedBar';
import { Transcript } from './chat/Transcript';
import { Icon } from './Icon';
import { MilestonesPane } from './MilestonesPane';
import { RequestsPane } from './RequestsPane';
import { SettingsPane } from './SettingsPane';
import { Sprite } from './Sprite';
import { TimelinePane } from './TimelinePane';

type PaneTab = 'chat' | 'requests' | 'milestones' | 'timeline' | 'settings';

interface AgentPanelProps {
  agent: AgentSummary;
  /** "slide": the 520px slide-over on the Graph tab. "tab": the agent's own tab, wider layout. */
  variant: 'slide' | 'tab';
  onClose?: () => void;
  onOpenInTab?: () => void;
}

function ContextMeter({ agent }: { agent: AgentSummary }) {
  const s = agent.status;
  if (agent.config.external) {
    return (
      <div className="ctx">
        <div className="ctx-row">
          <span>
            context <b>n/a</b> (external agent)
          </span>
        </div>
        <div className="ctx-used">
          used so far <span>n/a</span>
        </div>
      </div>
    );
  }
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

/** Drag handle on the slide-over's left edge. Double-click (or Home) resets the width; arrow keys nudge it. `inboxW` is the room the expanded inbox takes beside it. */
function WidthHandle({ width, vw, inboxW }: { width: number; vw: number; inboxW: number }) {
  const onPointerDown = (e: ReactPointerEvent) => {
    const start = width;
    beginDrag(
      e,
      'col-resize',
      (dx) => setLayoutPrefs({ panelW: clampPanelWidth(start - dx, vw, inboxW) }, { persist: false }),
      () => setLayoutPrefs({}),
    );
  };
  const nudge = (to: number) => setLayoutPrefs({ panelW: clampPanelWidth(to, vw, inboxW) });
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const step = e.shiftKey ? 80 : 20;
    if (e.key === 'ArrowLeft') nudge(width + step);
    else if (e.key === 'ArrowRight') nudge(width - step);
    else if (e.key === 'Home') nudge(PANEL_W_DEFAULT);
    else return;
    e.preventDefault();
  };
  return (
    <div
      className="p-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize panel (double-click to reset)"
      aria-valuemin={clampPanelWidth(0, vw, inboxW)}
      aria-valuemax={maxPanelWidth(vw, inboxW)}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onDoubleClick={() => nudge(PANEL_W_DEFAULT)}
      onKeyDown={onKeyDown}
    />
  );
}

/** Horizontal splitter between the header / context meter and the tabs: dragging it down shows more of the header, up gives the chat room. */
function TopSplitter({ topRef, height }: { topRef: RefObject<HTMLDivElement | null>; height: number }) {
  const onPointerDown = (e: ReactPointerEvent) => {
    const start = topRef.current?.offsetHeight ?? height;
    beginDrag(
      e,
      'row-resize',
      (_dx, dy) => setLayoutPrefs({ topH: snapTopHeight(start + dy) }, { persist: false }),
      () => setLayoutPrefs({}),
    );
  };
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'ArrowDown') setLayoutPrefs({ topH: stepTopHeight(height, 1) });
    else if (e.key === 'ArrowUp') setLayoutPrefs({ topH: stepTopHeight(height, -1) });
    else if (e.key === 'Home') setLayoutPrefs({ topH: TOP_H_DEFAULT });
    else return;
    e.preventDefault();
  };
  return (
    <div
      className="p-split"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize header (double-click to reset)"
      aria-valuemin={TOP_H_MIN}
      aria-valuemax={TOP_H_FULL}
      aria-valuenow={height}
      tabIndex={0}
      title="Drag to give the chat more room · double-click to reset"
      onPointerDown={onPointerDown}
      onDoubleClick={() => setLayoutPrefs({ topH: TOP_H_DEFAULT })}
      onKeyDown={onKeyDown}
    />
  );
}

export function AgentPanel({ agent, variant, onClose, onOpenInTab }: AgentPanelProps) {
  const [tab, setTab] = useState<PaneTab>('chat');
  const prefs = useLayoutPrefs();
  const topRef = useRef<HTMLDivElement>(null);
  const vw = useViewportWidth();
  // The slide-over and an expanded inbox share the window: together they always leave a usable strip of graph.
  const inboxExpanded = useStore((s) => !s.inboxCollapsed);
  const fit = fitWidths({ vw, panelW: prefs.panelW, inboxW: prefs.inboxW, panelOpen: true, inboxExpanded });
  const width = fit.panel;
  const inboxTakes = inboxFootprint(fit.inbox, inboxExpanded);
  const topH = clampTopHeight(prefs.topH);
  const full = topH >= TOP_H_FULL;
  const slideOpen = useStore((s) => s.panel !== null);
  // Publish the slide-over's on-screen width for other components: --panel-w is 0px when no panel is open,
  // --panel-width is the width the aside itself uses (kept while it slides out). Layout effects, so there is no frame at the old width.
  useLayoutEffect(() => {
    if (variant !== 'slide') return;
    document.documentElement.style.setProperty('--panel-width', `${width}px`);
  }, [variant, width]);
  useLayoutEffect(() => {
    if (variant !== 'slide') return;
    document.documentElement.style.setProperty('--panel-w', slideOpen ? `${width}px` : '0px');
  }, [variant, slideOpen, width]);
  useLayoutEffect(() => {
    if (variant !== 'slide') return;
    return () => {
      document.documentElement.style.setProperty('--panel-w', '0px');
    };
  }, [variant]);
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
  const reports = reportsLabel(agent);
  const pending = useStore((s) => Object.values(s.inbox).filter((i) => i.agentId === agent.config.id && i.status === 'pending').length);
  const bossName = useStore((s) => (agent.config.reportsTo ? s.agents[agent.config.reportsTo]?.config.name : undefined));

  return (
    <div className={`agent-panel is-${variant}`}>
      {variant === 'slide' && <WidthHandle width={width} vw={vw} inboxW={inboxTakes} />}
      <div className={`p-top${isCompactTop(topH) ? ' compact' : ''}`} ref={topRef} style={full ? undefined : { height: topH }}>
        <div className="p-head">
          <Sprite sprite={agent.config.sprite} size={32} working={busy} idle={!busy} />
          <div className="p-title">
            <div className="p-name-row">
              <span className="p-name" title={agent.config.name}>
                {agent.config.name}
              </span>
              <span className="gen-pill" title="Generation: increments each time the agent hands off to a fresh session">
                gen {agent.status.generation}
              </span>
            </div>
            {/* Status first in the DOM on purpose: the row is laid out right-to-left and wraps, so when it is too narrow the role, then the model, drop out whole. */}
            <div className="p-sub">
              <span className="p-part p-status">
                <span className={`sdot ${waiting ? 'wait' : p.tone === 'work' ? 'work' : p.tone === 'error' ? 'err' : ''}`} />
                <span className={p.waiting ? 'st-wait' : p.tone === 'error' ? 'st-err' : 'st'}>
                  {p.label}
                  {p.detail && ` · ${p.detail}`}
                  {reports && ` · ${reports}`}
                </span>
              </span>
              <span className="p-part p-model">
                <span className="mono" title={agent.config.model}>
                  {shortModel(agent.config.model)}
                </span>
              </span>
              <span className="p-part p-role">
                <span className="role-tag" title="Role">
                  {roleName(agent.config)}
                </span>
              </span>
            </div>
            {bossName && <div className="p-reports">Reports to {bossName}</div>}
          </div>
          {variant === 'slide' && (
            <div className="p-act">
              <button type="button" className="btn p-open" title="Open in tab" aria-label="Open in tab" onClick={onOpenInTab}>
                <Icon name="external" />
                <span className="p-open-lbl">Open in tab</span>
              </button>
              <button type="button" className="icon-btn" title="Close (Esc)" aria-label="Close" onClick={onClose}>
                <Icon name="x" />
              </button>
            </div>
          )}
        </div>

        <ContextMeter agent={agent} />
      </div>
      <TopSplitter topRef={topRef} height={full ? TOP_H_FULL : topH} />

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
        <button type="button" role="tab" aria-selected={tab === 'timeline'} className={`p-tab${tab === 'timeline' ? ' on' : ''}`} onClick={() => setTab('timeline')}>
          Timeline
        </button>
        <button type="button" role="tab" aria-selected={tab === 'settings'} className={`p-tab${tab === 'settings' ? ' on' : ''}`} onClick={() => setTab('settings')}>
          Settings
        </button>
      </div>

      <div className="p-panes">
        {tab === 'chat' ? (
          <section className="pane chat">
            <Transcript agent={agent} />
            {agent.finished ? <FinishedBar agent={agent} /> : <Composer agent={agent} />}
          </section>
        ) : tab === 'requests' ? (
          <section className="pane">
            <RequestsPane agent={agent} />
          </section>
        ) : tab === 'milestones' ? (
          <section className="pane">
            <MilestonesPane agent={agent} />
          </section>
        ) : tab === 'timeline' ? (
          <section className="pane">
            <TimelinePane agent={agent} />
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
