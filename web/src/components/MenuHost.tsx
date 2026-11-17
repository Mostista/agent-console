import { useShallow } from 'zustand/react/shallow';
import type { AgentSummary } from '@console/shared';
import { menuActions } from '../lib/agentActions';
import { buildAgentMenu, buildBatchMenu, buildCanvasMenu, commonValue, type ConfigPanel, type Entry } from '../lib/menuDefs';
import { useMenu } from '../state/menuStore';
import { useStore } from '../state/store';
import { EffortMenuBody, ModeMenuBody, ModelMenuBody } from './ConfigMenus';
import { ContextMenu } from './ContextMenu';
import { DialogHost } from './MenuDialogs';
import { FloatingBubbles } from './NodeExtras';

/** The composer's own model / effort / mode menus, acting on the agents the menu is about. */
function ConfigContent({ panel, close }: { panel: ConfigPanel; close: () => void }) {
  const picked = useStore(useShallow((s) => panel.ids.map((id) => s.agents[id]).filter((a): a is AgentSummary => a !== undefined)));
  const ids = panel.ids;
  if (panel.panel === 'model') {
    return (
      <ModelMenuBody
        current={commonValue(picked.map((a) => a.config.model))}
        hasConversation={picked.some((a) => a.status.contextTokens > 0)}
        onPick={(model) => {
          close();
          menuActions.setModel(ids, model);
        }}
      />
    );
  }
  if (panel.panel === 'effort') {
    return (
      <EffortMenuBody
        current={commonValue(picked.map((a) => a.config.effort))}
        onPick={(effort) => {
          close();
          menuActions.setEffort(ids, effort);
        }}
      />
    );
  }
  return (
    <ModeMenuBody
      current={commonValue(picked.map((a) => a.config.mode))}
      onPick={(mode) => {
        close();
        menuActions.setMode(ids, mode);
      }}
    />
  );
}

const NO_AGENTS: Record<string, AgentSummary> = {};
const NO_ORDER: string[] = [];

/** Draws the open right-click menu, the dialogs it opens, and the status bubbles that have no node or tab to sit on. */
export function MenuHost() {
  const menu = useMenu((s) => s.menu);
  const close = useMenu((s) => s.closeMenu);
  // Only follow the agents while a menu is open (it lists them); otherwise agent updates do not touch this component.
  const agents = useStore((s) => (menu ? s.agents : NO_AGENTS));
  const order = useStore((s) => (menu ? s.order : NO_ORDER));
  const teamPaused = useStore((s) => s.usage?.teamPaused ?? false);

  let body: { entries: Entry[]; label: string } | null = null;
  if (menu) {
    const list = order.map((id) => agents[id]).filter((a): a is AgentSummary => a !== undefined);
    if (menu.kind === 'agent') {
      const agent = agents[menu.agentId];
      if (agent) body = { label: `${agent.config.name} actions`, entries: buildAgentMenu({ agent, agents: list, source: menu.source, actions: menuActions }) };
    } else if (menu.kind === 'batch') {
      body = { label: 'Selected agents actions', entries: buildBatchMenu({ ids: menu.ids, agents: list, actions: menuActions }) };
    } else {
      body = { label: 'Graph actions', entries: buildCanvasMenu({ agents: list, actions: menuActions, teamPaused }) };
    }
  }

  return (
    <>
      {menu && body && <ContextMenu key={`${menu.kind}:${menu.x},${menu.y}`} x={menu.x} y={menu.y} label={body.label} entries={body.entries} onClose={close} renderConfig={(panel, done) => <ConfigContent panel={panel} close={done} />} />}
      <DialogHost />
      <FloatingBubbles />
    </>
  );
}
