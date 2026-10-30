/**
 * What the right-click menus contain. Pure data, no React: the builders turn the current agents into a tree of
 * entries and the menu component draws it. Every behaviour is a callback on `MenuActions`, so tests can check the
 * structure (what is shown, hidden or disabled, and which action each item calls) without a browser.
 */
import type { AgentMode, AgentSummary, EffortLevel } from '@console/shared';
import { isBusy } from './agentView';
import { finishNeedsConfirm, isFinished } from './shelfLogic';

export type EntryId = string;

export interface Separator {
  type: 'sep';
  id: EntryId;
}

/** A group label inside a menu (batch menus use one for "3 agents selected"). */
export interface Heading {
  type: 'heading';
  id: EntryId;
  label: string;
}

/** Submenus whose content is the composer's own chip menu (rows with ids, windows and hints), shared with it. */
export interface ConfigPanel {
  panel: 'model' | 'effort' | 'mode';
  /** Agents the pick applies to. */
  ids: string[];
}

export interface Item {
  type: 'item';
  id: EntryId;
  label: string;
  /** Muted text at the right edge. */
  hint?: string;
  /** Marks the one current choice in a radio-like list. */
  checked?: boolean;
  /** Only Delete uses it. */
  danger?: boolean;
  /** Greyed out, with this text as the reason (tooltip). */
  disabled?: string;
  /** Model ids and other identifiers are set in the mono font. */
  mono?: boolean;
  onSelect?: () => void;
  submenu?: Entry[] | ConfigPanel;
}

export type Entry = Item | Separator | Heading;

export const isItem = (e: Entry): e is Item => e.type === 'item';
export const isConfigPanel = (s: Item['submenu']): s is ConfigPanel => s !== undefined && !Array.isArray(s);

/** Everything a menu item can do. Implemented in agentActions.ts. */
export interface MenuActions {
  openChat(id: string, source: 'node' | 'tab'): void;
  openInTab(id: string): void;
  talk(id: string): void;
  teamMessage(id: string): void;
  askStatus(id: string): void;
  setReportsTo(ids: string[], orchestratorId: string | null): void;
  changeFolder(ids: string[]): void;
  setModel(ids: string[], model: string): void;
  setEffort(ids: string[], effort: EffortLevel): void;
  setMode(ids: string[], mode: AgentMode): void;
  editPrompt(id: string, source: 'node' | 'tab'): void;
  rename(id: string): void;
  changeSprite(id: string): void;
  pause(ids: string[]): void;
  resume(ids: string[]): void;
  freshSession(id: string): void;
  /** Mark as finished: asks first when any of them is working. */
  finish(ids: string[]): void;
  /** A finished agent back on the graph. */
  revive(id: string): void;
  /** Takes finished agents off the shelf. */
  removeFinished(ids: string[]): void;
  duplicate(id: string): void;
  stop(ids: string[]): void;
  remove(ids: string[]): void;
  messageAll(ids: string[]): void;
  newAgent(): void;
  selectAll(): void;
  changeFolderForAll(): void;
  fitView(): void;
}

export interface AgentMenuInput {
  agent: AgentSummary;
  agents: readonly AgentSummary[];
  source: 'node' | 'tab';
  actions: MenuActions;
}

const sep = (id: string): Separator => ({ type: 'sep', id });

/** Orchestrators other than `exceptIds`: the choices for "Reports to". */
export function orchestratorsFor(agents: readonly AgentSummary[], exceptIds: readonly string[]): AgentSummary[] {
  return agents.filter((a) => a.config.role === 'orchestrator' && !exceptIds.includes(a.config.id) && !isFinished(a));
}

/** The value all `values` share, or null when they differ (a batch menu then checks nothing). */
export function commonValue<T>(values: readonly T[]): T | null {
  const first = values[0];
  return values.length > 0 && values.every((v) => v === first) ? (first as T) : null;
}

function reportsToItems(ids: readonly string[], agents: readonly AgentSummary[], actions: MenuActions): Entry[] {
  const values = ids.map((id) => agents.find((a) => a.config.id === id)?.config.reportsTo ?? null);
  // undefined: the selected agents disagree, so nothing is checked.
  const current = values.every((v) => v === values[0]) ? (values[0] ?? null) : undefined;
  const orchestrators = orchestratorsFor(agents, ids);
  const items: Entry[] = [{ type: 'item', id: 'reports-none', label: 'Nobody', checked: current === null, onSelect: () => actions.setReportsTo([...ids], null) }];
  if (orchestrators.length > 0) items.push(sep('reports-sep'));
  for (const o of orchestrators) {
    items.push({ type: 'item', id: `reports-${o.config.id}`, label: o.config.name, checked: current === o.config.id, onSelect: () => actions.setReportsTo([...ids], o.config.id) });
  }
  if (orchestrators.length === 0) items.push({ type: 'item', id: 'reports-empty', label: 'No orchestrators yet', disabled: 'Create an orchestrator agent first' });
  return items;
}

/** The short menu of a finished agent (shelf item or its tab): read the chat, bring it back, or remove it. */
function buildFinishedMenu({ agent, source, actions }: AgentMenuInput): Entry[] {
  const id = agent.config.id;
  return [
    { type: 'item', id: 'open-chat', label: 'Open chat', onSelect: () => actions.openChat(id, source) },
    { type: 'item', id: 'open-tab', label: 'Open in new tab', onSelect: () => actions.openInTab(id) },
    sep('sep-revive'),
    { type: 'item', id: 'revive', label: 'Revive', onSelect: () => actions.revive(id) },
    sep('sep-danger'),
    { type: 'item', id: 'remove-finished', label: 'Remove', danger: true, onSelect: () => actions.removeFinished([id]) },
  ];
}

/** The menu for a right-click on one agent (graph node or tab). */
export function buildAgentMenu(input: AgentMenuInput): Entry[] {
  if (isFinished(input.agent)) return buildFinishedMenu(input);
  const { agent, source, actions } = input;
  const agents = input.agents.filter((a) => !isFinished(a));
  const c = agent.config;
  const ids = [c.id];
  const running = agent.status.state === 'starting' || agent.status.state === 'working' || agent.status.state === 'waiting' || agent.status.queued > 0;
  const team = agents.filter((a) => a.config.reportsTo === c.id);
  const others = agents.filter((a) => a.config.id !== c.id);

  const talk: Entry[] = [
    {
      type: 'item',
      id: 'talk-other',
      label: 'Talk to another agent…',
      disabled: others.length === 0 ? 'There is no other agent' : undefined,
      onSelect: () => actions.talk(c.id),
    },
  ];
  if (c.role === 'orchestrator') {
    talk.push({
      type: 'item',
      id: 'talk-team',
      label: 'Message its team…',
      hint: team.length === 0 ? 'no team' : `${team.length}`,
      disabled: team.length === 0 ? 'No agent reports to this orchestrator yet' : undefined,
      onSelect: () => actions.teamMessage(c.id),
    });
  }
  talk.push({
    type: 'item',
    id: 'talk-status',
    label: 'Ask for a status update',
    hint: 'one cheap turn',
    disabled: agent.status.paused ? 'Resume this agent first' : undefined,
    onSelect: () => actions.askStatus(c.id),
  });

  const organise: Entry[] = [
    { type: 'item', id: 'organise-reports', label: 'Reports to', submenu: reportsToItems(ids, agents, actions) },
    { type: 'item', id: 'organise-folder', label: 'Change working folder…', hint: c.cwd ? 'custom' : undefined, onSelect: () => actions.changeFolder(ids) },
  ];

  const configure: Entry[] = [
    { type: 'item', id: 'config-model', label: 'Model', submenu: { panel: 'model', ids } },
    { type: 'item', id: 'config-effort', label: 'Effort', submenu: { panel: 'effort', ids } },
    { type: 'item', id: 'config-mode', label: 'Mode', submenu: { panel: 'mode', ids } },
    sep('config-sep'),
    { type: 'item', id: 'config-prompt', label: 'Edit role & prompt…', onSelect: () => actions.editPrompt(c.id, source) },
    { type: 'item', id: 'config-rename', label: 'Rename…', onSelect: () => actions.rename(c.id) },
    { type: 'item', id: 'config-sprite', label: 'Change sprite…', onSelect: () => actions.changeSprite(c.id) },
  ];

  const session: Entry[] = [
    agent.status.paused
      ? { type: 'item', id: 'session-resume', label: 'Resume', hint: agent.status.queued > 0 ? `${agent.status.queued} held` : undefined, onSelect: () => actions.resume(ids) }
      : { type: 'item', id: 'session-pause', label: 'Pause', hint: isBusy(agent.status.state) ? 'after this turn' : undefined, onSelect: () => actions.pause(ids) },
    {
      type: 'item',
      id: 'session-fresh',
      label: 'Start fresh session…',
      disabled: agent.status.state === 'idle' && agent.status.contextTokens === 0 ? 'Nothing to clear yet' : undefined,
      onSelect: () => actions.freshSession(c.id),
    },
    {
      type: 'item',
      id: 'session-finish',
      label: 'Mark as finished',
      hint: finishNeedsConfirm(agent) ? 'stops its work' : undefined,
      onSelect: () => actions.finish(ids),
    },
    // PHASE 6: "Hand off now" goes here once handoffs exist.
  ];

  return [
    { type: 'item', id: 'open-chat', label: 'Open chat', onSelect: () => actions.openChat(c.id, source) },
    { type: 'item', id: 'open-tab', label: 'Open in new tab', onSelect: () => actions.openInTab(c.id) },
    sep('sep-open'),
    { type: 'item', id: 'talk', label: 'Talk', submenu: talk },
    { type: 'item', id: 'organise', label: 'Organise', submenu: organise },
    { type: 'item', id: 'configure', label: 'Configure', submenu: configure },
    { type: 'item', id: 'session', label: 'Session', submenu: session },
    sep('sep-danger'),
    { type: 'item', id: 'duplicate', label: 'Duplicate', onSelect: () => actions.duplicate(c.id) },
    { type: 'item', id: 'stop', label: 'Stop', disabled: running ? undefined : 'Not running', onSelect: () => actions.stop(ids) },
    { type: 'item', id: 'delete', label: 'Delete…', danger: true, onSelect: () => actions.remove(ids) },
  ];
}

/** The menu for a right-click on one of several selected agents: acts on all of them. */
export function buildBatchMenu({ ids, agents, actions }: { ids: readonly string[]; agents: readonly AgentSummary[]; actions: MenuActions }): Entry[] {
  const picked = agents.filter((a) => ids.includes(a.config.id) && !isFinished(a));
  const anyPaused = picked.some((a) => a.status.paused);
  const anyRunning = picked.some((a) => a.status.state === 'starting' || a.status.state === 'working' || a.status.state === 'waiting' || a.status.queued > 0);
  const list = [...ids];
  return [
    { type: 'heading', id: 'batch-title', label: `${picked.length} agents selected` },
    { type: 'item', id: 'batch-pause', label: 'Pause all', disabled: picked.every((a) => a.status.paused) ? 'All are paused' : undefined, onSelect: () => actions.pause(list) },
    { type: 'item', id: 'batch-resume', label: 'Resume all', disabled: anyPaused ? undefined : 'None are paused', onSelect: () => actions.resume(list) },
    { type: 'item', id: 'batch-stop', label: 'Stop all', disabled: anyRunning ? undefined : 'None are running', onSelect: () => actions.stop(list) },
    sep('batch-sep-1'),
    { type: 'item', id: 'batch-model', label: 'Model', submenu: { panel: 'model', ids: list } },
    { type: 'item', id: 'batch-effort', label: 'Effort', submenu: { panel: 'effort', ids: list } },
    { type: 'item', id: 'batch-mode', label: 'Mode', submenu: { panel: 'mode', ids: list } },
    { type: 'item', id: 'batch-reports', label: 'Reports to', submenu: reportsToItems(list, agents, actions) },
    { type: 'item', id: 'batch-folder', label: 'Change working folder…', onSelect: () => actions.changeFolder(list) },
    { type: 'item', id: 'batch-message', label: 'Message all…', onSelect: () => actions.messageAll(list) },
    { type: 'item', id: 'batch-finish', label: 'Mark as finished', hint: picked.some(finishNeedsConfirm) ? 'stops working ones' : undefined, onSelect: () => actions.finish(list) },
    sep('batch-sep-2'),
    { type: 'item', id: 'batch-delete', label: 'Delete…', danger: true, onSelect: () => actions.remove(list) },
  ];
}

/** The menu for a right-click on empty canvas. */
export function buildCanvasMenu({ agents: everyone, actions }: { agents: readonly AgentSummary[]; actions: MenuActions }): Entry[] {
  const agents = everyone.filter((a) => !isFinished(a));
  const all = agents.map((a) => a.config.id);
  const anyPaused = agents.some((a) => a.status.paused);
  const none = agents.length === 0;
  const items: Entry[] = [
    { type: 'item', id: 'canvas-new', label: 'New agent', onSelect: () => actions.newAgent() },
    { type: 'item', id: 'canvas-select', label: 'Select all', hint: 'or Shift-drag', disabled: none ? 'No agents' : undefined, onSelect: () => actions.selectAll() },
    sep('canvas-sep-1'),
    { type: 'item', id: 'canvas-folder', label: 'Change working folder for all agents…', onSelect: () => actions.changeFolderForAll() },
    { type: 'item', id: 'canvas-pause', label: 'Pause all', disabled: none ? 'No agents' : agents.every((a) => a.status.paused) ? 'All are paused' : undefined, onSelect: () => actions.pause(all) },
  ];
  if (anyPaused) items.push({ type: 'item', id: 'canvas-resume', label: 'Resume all', onSelect: () => actions.resume(all) });
  items.push(sep('canvas-sep-2'), { type: 'item', id: 'canvas-fit', label: 'Fit view', onSelect: () => actions.fitView() });
  return items;
}
