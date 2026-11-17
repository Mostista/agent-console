import type { BatchAction, BatchResult, UpdateAgentRequest } from '@console/shared';
import { useMenu } from '../state/menuStore';
import { GRAPH_TAB, useStore } from '../state/store';
import { useShelf } from '../state/shelfStore';
import { api, ApiRequestError } from './api';
import { errText } from './errText';
import type { MenuActions } from './menuDefs';
import { shelfApi } from './shelfApi';
import { finishNeedsConfirm, finishedAgents, isFinished } from './shelfLogic';


/** How long the status bubble stays after the reply arrived. */
const POP_MS = 14_000;
const popTimers = new Map<string, ReturnType<typeof setTimeout>>();

const store = () => useStore.getState();
const menu = () => useMenu.getState();
const nameOf = (id: string): string => store().agents[id]?.config.name ?? 'agent';

/** Failed ids of a batch as one short line: "w1: not found; w2: ...". */
export function describeFailures(results: readonly BatchResult[], nameFor: (id: string) => string): string | null {
  const bad = results.filter((r) => !r.ok);
  if (bad.length === 0) return null;
  const parts = bad.slice(0, 2).map((r) => `${nameFor(r.id)}: ${r.error ?? 'failed'}`);
  return `${parts.join('; ')}${bad.length > 2 ? ` and ${bad.length - 2} more` : ''}`;
}

/** Runs one batch action on the server; failures are shown as a toast, successes arrive over the websocket. */
export async function runBatch(ids: readonly string[], action: BatchAction, what: string): Promise<BatchResult[]> {
  try {
    const { results } = await api.batch({ ...action, ids: [...ids] });
    const failed = describeFailures(results, nameOf);
    if (failed) store().showToast(`${what} failed for ${failed}`);
    return results;
  } catch (e) {
    store().showToast(`${what} failed: ${errText(e)}`);
    return [];
  }
}

/** One agent via the normal PATCH (keeps its "applies from your next message" handling), several via the batch route. */
async function setConfig(ids: readonly string[], patch: UpdateAgentRequest, what: string): Promise<void> {
  if (ids.length === 1) {
    await store().updateAgent(ids[0]!, patch);
    return;
  }
  await runBatch(ids, { action: 'update', patch }, what);
}

async function askStatus(id: string): Promise<void> {
  const at = Date.now();
  const clear = (when: number) => {
    const t = popTimers.get(id);
    if (t) clearTimeout(t);
    popTimers.set(
      id,
      setTimeout(() => {
        if (menu().pops[id]?.at === at) menu().setPop(id, null);
      }, when),
    );
  };
  menu().setPop(id, { state: 'loading', text: `Asking ${nameOf(id)}…`, at });
  try {
    const res = await api.statusRequest(id);
    if (menu().pops[id]?.at !== at) return; // dismissed or replaced meanwhile
    menu().setPop(id, { state: 'done', text: res.text, at });
  } catch (e) {
    if (menu().pops[id]?.at !== at) return;
    menu().setPop(id, { state: 'error', text: errText(e), at });
  }
  clear(POP_MS);
}

/** Opens an agent's panel so the Settings tab can scroll to the prompt: the slide-over on the graph, the agent's own tab otherwise. */
function show(id: string, source: 'node' | 'tab'): void {
  if (source === 'tab') store().setActive(id);
  else {
    store().setActive(GRAPH_TAB);
    store().setPanel(id);
  }
}

export const menuActions: MenuActions = {
  openChat: (id, source) => show(id, source),
  openInTab: (id) => store().openTab(id),
  talk: (id) => menu().openDialog({ kind: 'talk', agentId: id }),
  teamMessage: (id) => menu().openDialog({ kind: 'team', agentId: id }),
  askStatus: (id) => void askStatus(id),
  setReportsTo: (ids, reportsTo) => void setConfig(ids, { reportsTo }, 'Changing who they report to'),
  changeFolder: (ids) => menu().openDialog({ kind: 'cwd', ids }),
  setModel: (ids, model) => void setConfig(ids, { model }, 'Changing the model'),
  setEffort: (ids, effort) => void setConfig(ids, { effort }, 'Changing the effort'),
  setMode: (ids, mode) => void setConfig(ids, { mode }, 'Changing the mode'),
  editPrompt: (id, source) => {
    menu().setSettingsIntent({ agentId: id, field: 'prompt' });
    show(id, source);
  },
  rename: (id) => menu().startRename(id),
  changeSprite: (id) => menu().openDialog({ kind: 'sprite', agentId: id }),
  pause: (ids) => void runBatch(ids, { action: 'pause' }, 'Pausing'),
  resume: (ids) => resumeAgents(ids),
  pauseTeam: () => void teamSwitch('pause'),
  resumeTeam: () => void teamSwitch('resume'),
  freshSession: (id) => menu().openDialog({ kind: 'confirmFresh', agentId: id }),
  finish: (ids) => requestFinish(ids),
  revive: (id) => void reviveAgent(id),
  removeFinished: (ids) => void removeFinished(ids),
  duplicate: (id) => void duplicateAgent(id),
  stop: (ids) => void runBatch(ids, { action: 'stop' }, 'Stopping'),
  remove: (ids) => menu().openDialog({ kind: 'confirmDelete', ids }),
  messageAll: (ids) => menu().openDialog({ kind: 'messageAll', ids }),
  newAgent: () => store().setNewAgentOpen(true),
  selectAll: () => menu().setSelected(store().order.filter((id) => store().agents[id] !== undefined && !isFinished(store().agents[id]))),
  changeFolderForAll: () => menu().openDialog({ kind: 'cwdAll' }),
  fitView: () => menu().graphApi?.fitView(),
};

/** Server-side copy of an agent, placed next to the original on the graph. */
async function duplicateAgent(id: string): Promise<void> {
  try {
    const copy = await api.duplicate(id);
    store().handleMessage({ type: 'agent.updated', agent: copy });
    menu().placeNextTo(copy.config.id, id);
  } catch (e) {
    store().showToast(`Could not duplicate ${nameOf(id)}: ${errText(e)}`);
  }
}

export async function startFreshSession(id: string): Promise<void> {
  try {
    store().handleMessage({ type: 'agent.updated', agent: await api.freshSession(id) });
  } catch (e) {
    store().showToast(`Could not start a fresh session: ${errText(e)}`);
  }
}

export async function deleteAgents(ids: readonly string[]): Promise<void> {
  await runBatch(ids, { action: 'delete' }, 'Deleting');
}

/** Renames through the normal PATCH. Returns the server's message (for example the 409 name clash), or null on success. */
export async function renameAgent(id: string, name: string): Promise<string | null> {
  try {
    const res = await api.updateAgent(id, { name });
    store().handleMessage({ type: 'agent.updated', agent: res.agent });
    return null;
  } catch (e) {
    return errText(e);
  }
}

/** Pause all / Resume all from the graph's menu: the team switch, with the result as a toast. */
async function teamSwitch(what: 'pause' | 'resume'): Promise<void> {
  try {
    if (what === 'pause') {
      const res = await store().pauseAll();
      store().showToast(res.stopped === 0 ? 'Team paused' : `Team paused: ${res.stopped} ${res.stopped === 1 ? 'agent' : 'agents'} stopped mid-turn and will continue on resume`);
    } else {
      await api.resume();
      store().showToast('Team resumed');
    }
  } catch (e) {
    store().showToast(`Could not ${what} the team: ${errText(e)}`);
  }
}

/** What the toast says when a single agent cannot be resumed because the whole team is paused (409 team_paused). */
export const TEAM_PAUSED_TOAST = 'The team is paused: use Resume all';

/** Ends one agent's own pause. While the team is paused the server answers 409 team_paused, and the toast points at Resume all. */
export function resumeOne(id: string): void {
  void (async () => {
    try {
      store().handleMessage({ type: 'agent.updated', agent: await api.resumeAgent(id) });
    } catch (e) {
      store().showToast(e instanceof ApiRequestError && e.code === 'team_paused' ? TEAM_PAUSED_TOAST : `Could not resume ${nameOf(id)}: ${errText(e)}`);
    }
  })();
}

/** Resume from the menu: one agent through its own route, several through the batch (the team pause is said once, not per agent). */
function resumeAgents(ids: readonly string[]): void {
  if (ids.length === 1) return resumeOne(ids[0]!);
  if (store().usage?.teamPaused) {
    store().showToast(TEAM_PAUSED_TOAST);
    return;
  }
  void runBatch(ids, { action: 'resume' }, 'Resuming');
}

// ---- finishing, reviving and the Completed shelf ----

/** "Mark as finished": idle agents finish at once, working ones ask first ("Stop its current work and finish?"). */
function requestFinish(ids: readonly string[]): void {
  const picked = ids.map((id) => store().agents[id]).filter((a) => a !== undefined && !isFinished(a));
  if (picked.length === 0) return;
  if (picked.some((a) => a !== undefined && finishNeedsConfirm(a))) {
    useShelf.getState().askFinish(picked.map((a) => a!.config.id));
    return;
  }
  void finishAgents(
    picked.map((a) => a!.config.id),
    false,
  );
}

/** Finishes the agents one by one (the route takes one agent). `force` stops a working agent's turn first. */
export async function finishAgents(ids: readonly string[], force: boolean): Promise<void> {
  const failed: string[] = [];
  let done = 0;
  for (const id of ids) {
    const name = nameOf(id);
    useShelf.getState().setBusy(id, true);
    try {
      const res = await shelfApi.finish(id, force ? { force: true } : {});
      store().handleMessage({ type: 'agent.updated', agent: res.agent });
      done += 1;
    } catch (e) {
      // It started working between the click and the request: ask the way a working agent is asked.
      if (!force && e instanceof ApiRequestError && e.status === 409) {
        useShelf.getState().askFinish([id]);
        continue;
      }
      failed.push(`${name}: ${errText(e)}`);
    } finally {
      useShelf.getState().setBusy(id, false);
    }
  }
  if (failed.length > 0) store().showToast(`Could not finish ${failed.slice(0, 2).join('; ')}${failed.length > 2 ? ` and ${failed.length - 2} more` : ''}`);
  // The agent just left the graph: open the shelf and flash it, so it is clear where it went.
  if (done > 0) useShelf.getState().reveal();
}

/** Back on the graph, same conversation. True when the agent was revived; a failure shows a toast and gives false. */
export async function reviveAgent(id: string): Promise<boolean> {
  const shelf = useShelf.getState();
  if (id in shelf.busy) return false;
  const name = nameOf(id);
  shelf.setBusy(id, true);
  try {
    const res = await shelfApi.revive(id);
    store().handleMessage({ type: 'agent.updated', agent: res.agent });
    shelf.closeReport();
    return true;
  } catch (e) {
    store().showToast(`Could not revive ${name}: ${errText(e)}`);
    return false;
  } finally {
    shelf.setBusy(id, false);
  }
}

/** Removes finished agents from the shelf (their history stays saved on the server). */
async function removeFinished(ids: readonly string[]): Promise<void> {
  const results = await runBatch(ids, { action: 'delete' }, 'Removing');
  for (const r of results) if (r.ok) store().handleMessage({ type: 'agent.removed', agentId: r.id });
}

/** The shelf's "Remove all". */
export async function removeAllFinished(): Promise<void> {
  const ids = finishedAgents(store().agents, store().order).map((a) => a.config.id);
  try {
    await shelfApi.removeAll();
    for (const id of ids) store().handleMessage({ type: 'agent.removed', agentId: id });
    useShelf.getState().closeReport();
  } catch (e) {
    store().showToast(`Could not remove the finished agents: ${errText(e)}`);
  }
}
