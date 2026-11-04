import type { KeyboardEvent, MouseEvent } from 'react';
import { isBusy, present } from '../lib/agentView';
import { cutoffChip } from '../lib/cutoff';
import { hasBlockingPending } from '../lib/inbox';
import type { PermissionMode } from '@console/shared';
import { switchPermissionOptions } from '../lib/models';
import { useMenu } from '../state/menuStore';
import { GRAPH_TAB, SETTINGS_TAB, useStore } from '../state/store';
import { Icon } from './Icon';
import { InlineName, StatusBubble } from './NodeExtras';
import { Segmented } from './Segmented';
import { Sprite } from './Sprite';

function AgentTab({ id, index }: { id: string; index: number }) {
  const agent = useStore((s) => s.agents[id]);
  const active = useStore((s) => s.active === id);
  const activity = useStore((s) => s.activity[id]);
  // Amber only when the agent's tool call is waiting for the user's approval; nothing else turns the dot amber.
  const waiting = useStore((s) => hasBlockingPending(Object.values(s.inbox), id));
  const setActive = useStore((s) => s.setActive);
  const closeTab = useStore((s) => s.closeTab);
  const graphActive = useStore((s) => s.active === GRAPH_TAB);
  if (!agent) return null;
  const p = present(agent, activity);
  const hint = index < 8 ? `Ctrl+${index + 2}` : undefined;

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setActive(id);
    }
  };
  const onMouseDown = (e: MouseEvent) => {
    if (e.button === 1) e.preventDefault(); // no autoscroll cursor on middle click
  };
  const onAux = (e: MouseEvent) => {
    if (e.button === 1) {
      e.preventDefault();
      closeTab(id);
    }
  };

  return (
    <div
      className={`tab${active ? ' active' : ''}`}
      role="tab"
      tabIndex={0}
      aria-selected={active}
      data-hint={hint}
      data-agent={id}
      onClick={() => setActive(id)}
      onKeyDown={onKey}
      onMouseDown={onMouseDown}
      onAuxClick={onAux}
      onContextMenu={(e) => {
        e.preventDefault();
        useMenu.getState().clearSelection();
        useMenu.getState().openMenu({ kind: 'agent', agentId: id, source: 'tab', x: e.clientX, y: e.clientY });
      }}
    >
      <Sprite sprite={agent.config.sprite} size={16} working={isBusy(agent.status.state)} />
      <InlineName id={id} />
      <span className={`dot ${waiting ? 'wait' : p.tone}`} title={waiting ? 'Waiting for your approval' : p.label} />
      {!graphActive && <StatusBubble id={id} />}
      <button
        type="button"
        className="x"
        aria-label={`Close ${agent.config.name}`}
        title="Close tab"
        onClick={(e) => {
          e.stopPropagation();
          closeTab(id);
        }}
      >
        <Icon name="x" />
      </button>
    </div>
  );
}

function SettingsTab({ index }: { index: number }) {
  const active = useStore((s) => s.active === SETTINGS_TAB);
  const setActive = useStore((s) => s.setActive);
  const closeTab = useStore((s) => s.closeTab);
  const hint = index < 8 ? `Ctrl+${index + 2}` : undefined;
  return (
    <div
      className={`tab page-tab${active ? ' active' : ''}`}
      role="tab"
      tabIndex={0}
      aria-selected={active}
      data-hint={hint}
      data-page="settings"
      onClick={() => setActive(SETTINGS_TAB)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setActive(SETTINGS_TAB);
        }
      }}
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          closeTab(SETTINGS_TAB);
        }
      }}
    >
      <Icon name="sliders" />
      <span>Settings</span>
      <button
        type="button"
        className="x"
        aria-label="Close Settings"
        title="Close tab"
        onClick={(e) => {
          e.stopPropagation();
          closeTab(SETTINGS_TAB);
        }}
      >
        <Icon name="x" />
      </button>
    </div>
  );
}

export function TabStrip() {
  const tabs = useStore((s) => s.tabs);
  const active = useStore((s) => s.active);
  const settings = useStore((s) => s.settings);
  const setActive = useStore((s) => s.setActive);
  const setNewAgentOpen = useStore((s) => s.setNewAgentOpen);
  const updateSettings = useStore((s) => s.updateSettings);
  const openSettings = useStore((s) => s.openSettings);
  const cutoff = useStore((s) => s.usage?.cutoff ?? null);
  const chip = cutoffChip(cutoff);

  return (
    <header className="tabbar">
      <nav className="tabs" role="tablist" aria-label="Open views">
        <button
          type="button"
          role="tab"
          aria-selected={active === GRAPH_TAB}
          className={`tab fixed${active === GRAPH_TAB ? ' active' : ''}`}
          data-hint="Ctrl+1"
          onClick={() => setActive(GRAPH_TAB)}
        >
          <Icon name="grid" />
          <span>Graph</span>
        </button>
        {tabs.map((id, i) => (id === SETTINGS_TAB ? <SettingsTab key={id} index={i} /> : <AgentTab key={id} id={id} index={i} />))}
        <button type="button" className="tab-add" title="New agent" aria-label="New agent" onClick={() => setNewAgentOpen(true)}>
          <Icon name="plus" />
        </button>
      </nav>
      <div className="tabbar-right">
        {chip && (
          <span className="cutoff-chip" role="status" title={chip.title} data-cutoff-chip>
            {chip.text}
          </span>
        )}
        <span className="lbl">Permissions</span>
        <Segmented
          label="Permission mode"
          value={settings?.permissionMode ?? null}
          options={switchPermissionOptions(settings?.permissionMode).map((o) => ({ value: o.mode, label: o.label, hint: o.hint }))}
          onChange={(mode) => void updateSettings({ permissionMode: mode as PermissionMode })}
        />
        <button type="button" className="icon-btn" title="Settings" aria-label="Settings" aria-pressed={active === SETTINGS_TAB} onClick={openSettings}>
          <Icon name="sliders" />
        </button>
      </div>
    </header>
  );
}
