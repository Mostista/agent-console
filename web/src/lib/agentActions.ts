import type { BatchAction, BatchResult, UpdateAgentRequest } from '@console/shared';
import { useMenu } from '../state/menuStore';
import { GRAPH_TAB, useStore } from '../state/store';
import { api, ApiRequestError } from './api';
import type { MenuActions } from './menuDefs';

const errText = (e: unknown): string => (e instanceof ApiRequestError || e instanceof Error ? e.message : String(e));

/** How long the status bubble stays after the reply arrived. */
export const POP_MS = 14_000;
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
  resume: (ids) => void runBatch(ids, { action: 'resume' }, 'Resuming'),
  freshSession: (id) => menu().openDialog({ kind: 'confirmFresh', agentId: id }),
  duplicate: (id) => void duplicateAgent(id),
  stop: (ids) => void runBatch(ids, { action: 'stop' }, 'Stopping'),
  remove: (ids) => menu().openDialog({ kind: 'confirmDelete', ids }),
  messageAll: (ids) => menu().openDialog({ kind: 'messageAll', ids }),
  newAgent: () => store().setNewAgentOpen(true),
  selectAll: () => menu().setSelected(store().order.filter((id) => store().agents[id] !== undefined)),
  changeFolderForAll: () => menu().openDialog({ kind: 'cwdAll' }),
  fitView: () => menu().graphApi?.fitView(),
};

/** Server-side copy of an agent, placed next to the original on the graph. */
export async function duplicateAgent(id: string): Promise<void> {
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

export function resumeOne(id: string): void {
  void runBatch([id], { action: 'resume' }, 'Resuming');
}
