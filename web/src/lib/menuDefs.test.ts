import { describe, expect, it, vi } from 'vitest';
import type { AgentSummary } from '@console/shared';
import { describeFailures } from './agentActions';
import { present } from './agentView';
import { buildAgentMenu, buildBatchMenu, buildCanvasMenu, commonValue, isConfigPanel, isItem, type Entry, type Item, type MenuActions } from './menuDefs';
import { NODE_H, NODE_W, freeSpotNextTo } from './graphLayout';

function agent(id: string, over: Partial<AgentSummary['config']> = {}, status: Partial<AgentSummary['status']> = {}): AgentSummary {
  return {
    config: { id, name: id, role: 'worker', customRole: null, fallbackModel: null, fastMode: false, model: 'claude-haiku-5-5', effort: 'medium', mode: 'lean', handoffThreshold: 100_000, sprite: 'knight', systemPrompt: '', reportsTo: null, cwd: null, ...over },
    status: {
      agentId: id, state: 'waiting', generation: 1, sessionId: 's', contextTokens: 10, contextWindow: null, handoffThreshold: 100_000, tokensUsedTotal: 0, tokensThisGen: 0, costUsd: 0,
      fastMode: null, queued: 0, paused: false, milestones: null, error: null, updatedAt: 't', ...status,
    },
  };
}

function fakeActions(): MenuActions & Record<keyof MenuActions, ReturnType<typeof vi.fn>> {
  const names: Array<keyof MenuActions> = [
    'openChat', 'openInTab', 'talk', 'teamMessage', 'askStatus', 'setReportsTo', 'changeFolder', 'setModel', 'setEffort', 'setMode', 'editPrompt', 'rename', 'changeSprite',
    'pause', 'resume', 'freshSession', 'finish', 'revive', 'removeFinished', 'duplicate', 'stop', 'remove', 'messageAll', 'newAgent', 'selectAll', 'changeFolderForAll', 'fitView',
  ];
  return Object.fromEntries(names.map((n) => [n, vi.fn()])) as never;
}

const items = (entries: Entry[]): Item[] => entries.filter(isItem);
const find = (entries: Entry[], id: string): Item => {
  for (const e of entries) {
    if (!isItem(e)) continue;
    if (e.id === id) return e;
    if (Array.isArray(e.submenu)) {
      const inner = e.submenu.find((x) => isItem(x) && (x.id === id || (Array.isArray(x.submenu) && x.submenu.some((y) => isItem(y) && y.id === id))));
      if (inner && isItem(inner)) return inner.id === id ? inner : (inner.submenu as Entry[]).find((y): y is Item => isItem(y) && y.id === id)!;
    }
  }
  throw new Error(`no item ${id}`);
};

describe('finishing from the menus', () => {
  const finishedInfo = { at: '2026-10-31T10:00:00Z', durationMs: 1, tokens: 1, report: { outcome: 'x', workedWith: [], decisions: [], source: 'agent' as const } };

  it('Mark as finished sits in the Session group and runs finish with the agent id', () => {
    const a = agent('w1');
    const actions = fakeActions();
    const menu = buildAgentMenu({ agent: a, agents: [a], source: 'node', actions });
    const item = find(menu, 'session-finish');
    expect(item.hint).toBeUndefined();
    item.onSelect!();
    expect(actions.finish).toHaveBeenCalledWith(['w1']);
  });

  it('hints that a working agent is stopped first', () => {
    const a = agent('w1', {}, { state: 'working' });
    expect(find(buildAgentMenu({ agent: a, agents: [a], source: 'node', actions: fakeActions() }), 'session-finish').hint).toBe('stops its work');
  });

  it('the batch menu has Mark as finished for all selected', () => {
    const a = agent('a');
    const b = agent('b', {}, { state: 'working' });
    const actions = fakeActions();
    const menu = buildBatchMenu({ ids: ['a', 'b'], agents: [a, b], actions });
    const item = find(menu, 'batch-finish');
    expect(item.hint).toBe('stops working ones');
    item.onSelect!();
    expect(actions.finish).toHaveBeenCalledWith(['a', 'b']);
  });

  it('a finished agent gets a short menu: open chat, open in tab, Revive, Remove', () => {
    const a = { ...agent('w1'), finished: finishedInfo };
    const actions = fakeActions();
    const menu = buildAgentMenu({ agent: a, agents: [a], source: 'node', actions });
    expect(menu.map((e) => (e.type === 'sep' ? '--' : e.label))).toEqual(['Open chat', 'Open in new tab', '--', 'Revive', '--', 'Remove']);
    find(menu, 'revive').onSelect!();
    expect(actions.revive).toHaveBeenCalledWith('w1');
    find(menu, 'remove-finished').onSelect!();
    expect(actions.removeFinished).toHaveBeenCalledWith(['w1']);
    expect(find(menu, 'remove-finished').danger).toBe(true);
  });

  it('finished agents are not offered as Reports to, as talk partners or in canvas-wide actions', () => {
    const boss = { ...agent('boss', { role: 'orchestrator', name: 'Boss' }), finished: finishedInfo };
    const live = agent('live', { role: 'orchestrator', name: 'Live' });
    const w = agent('w');
    const menu = buildAgentMenu({ agent: w, agents: [boss, live, w], source: 'node', actions: fakeActions() });
    expect((find(menu, 'organise-reports').submenu as Entry[]).filter(isItem).map((i) => i.label)).toEqual(['Nobody', 'Live']);
    // the only other agent is finished: nobody to talk to
    const alone = buildAgentMenu({ agent: w, agents: [boss, w], source: 'node', actions: fakeActions() });
    expect(find(alone, 'talk-other').disabled).toBeTruthy();
    const canvas = buildCanvasMenu({ agents: [boss], actions: fakeActions() });
    expect(find(canvas, 'canvas-select').disabled).toBeTruthy();
  });
});

describe('agent menu', () => {
  it('has the groups in order: open, talk / organise / configure / session, then duplicate, stop, delete', () => {
    const a = agent('w1');
    const menu = buildAgentMenu({ agent: a, agents: [a], source: 'node', actions: fakeActions() });
    expect(menu.map((e) => (e.type === 'sep' ? '--' : e.type === 'item' ? e.label : e.label))).toEqual([
      'Open chat', 'Open in new tab', '--', 'Talk', 'Organise', 'Configure', 'Session', '--', 'Duplicate', 'Stop', 'Delete…',
    ]);
    expect(items(menu).filter((i) => i.danger).map((i) => i.label)).toEqual(['Delete…']); // danger colour only for Delete
    expect((find(menu, 'configure').submenu as Entry[]).filter(isItem).map((i) => i.label)).toEqual(['Model', 'Effort', 'Mode', 'Edit role & prompt…', 'Rename…', 'Change sprite…']);
    expect(isConfigPanel(find(menu, 'config-model').submenu)).toBe(true);
    expect((find(menu, 'session').submenu as Entry[]).filter(isItem).map((i) => i.label)).toEqual(['Pause', 'Start fresh session…', 'Mark as finished']); // Hand off: phase 6
  });

  it('hides "Message its team" for workers; orchestrators get it, disabled until someone reports to them', () => {
    const worker = agent('w1');
    const boss = agent('boss', { role: 'orchestrator' });
    const noTeam = buildAgentMenu({ agent: worker, agents: [worker, boss], source: 'node', actions: fakeActions() });
    expect((find(noTeam, 'talk').submenu as Entry[]).filter(isItem).map((i) => i.label)).toEqual(['Talk to another agent…', 'Ask for a status update']);

    const empty = buildAgentMenu({ agent: boss, agents: [worker, boss], source: 'node', actions: fakeActions() });
    expect(find(empty, 'talk-team').disabled).toBeTruthy();
    const team = agent('w2', { reportsTo: 'boss' });
    const withTeam = buildAgentMenu({ agent: boss, agents: [boss, team], source: 'node', actions: fakeActions() });
    expect(find(withTeam, 'talk-team').disabled).toBeUndefined();
  });

  it('Reports to lists Nobody and the other orchestrators, checking the current one', () => {
    const boss = agent('boss', { role: 'orchestrator', name: 'Boss' });
    const other = agent('other', { role: 'orchestrator', name: 'Other' });
    const w = agent('w', { reportsTo: 'boss' });
    const actions = fakeActions();
    const menu = buildAgentMenu({ agent: w, agents: [boss, other, w], source: 'node', actions });
    const sub = find(menu, 'organise-reports').submenu as Entry[];
    expect(sub.filter(isItem).map((i) => [i.label, i.checked])).toEqual([['Nobody', false], ['Boss', true], ['Other', false]]);
    find(menu, 'reports-other').onSelect!();
    expect(actions.setReportsTo).toHaveBeenCalledWith(['w'], 'other');
    find(menu, 'reports-none').onSelect!();
    expect(actions.setReportsTo).toHaveBeenCalledWith(['w'], null);

    // an orchestrator cannot report to itself
    const own = buildAgentMenu({ agent: boss, agents: [boss, other, w], source: 'node', actions });
    expect((find(own, 'organise-reports').submenu as Entry[]).filter(isItem).map((i) => i.label)).toEqual(['Nobody', 'Other']);
  });

  it('swaps Pause for Resume on a paused agent, and disables Stop when nothing runs and Fresh when nothing exists', () => {
    const paused = agent('p', {}, { paused: true, queued: 2 });
    const menu = buildAgentMenu({ agent: paused, agents: [paused], source: 'tab', actions: fakeActions() });
    const session = (find(menu, 'session').submenu as Entry[]).filter(isItem);
    expect(session[0]).toMatchObject({ label: 'Resume', hint: '2 held' });
    expect(find(menu, 'talk-status').disabled).toBeTruthy(); // a held message could not be answered

    const fresh = agent('f', {}, { state: 'idle', contextTokens: 0, queued: 0 });
    const idle = buildAgentMenu({ agent: fresh, agents: [fresh], source: 'node', actions: fakeActions() });
    expect(find(idle, 'stop').disabled).toBe('Not running');
    expect(find(idle, 'session-fresh').disabled).toBeTruthy();
  });

  it('routes every action with the right ids and source', () => {
    const a = agent('w1');
    const actions = fakeActions();
    const menu = buildAgentMenu({ agent: a, agents: [a], source: 'tab', actions });
    const call = (id: string) => find(menu, id).onSelect!();
    call('open-chat');
    expect(actions.openChat).toHaveBeenCalledWith('w1', 'tab');
    call('open-tab');
    call('talk-other');
    call('talk-status');
    call('organise-folder');
    call('config-prompt');
    expect(actions.editPrompt).toHaveBeenCalledWith('w1', 'tab');
    call('config-rename');
    call('config-sprite');
    call('session-pause');
    call('session-fresh');
    call('duplicate');
    call('stop');
    call('delete');
    expect(actions.openInTab).toHaveBeenCalledWith('w1');
    expect(actions.talk).toHaveBeenCalledWith('w1');
    expect(actions.askStatus).toHaveBeenCalledWith('w1');
    expect(actions.changeFolder).toHaveBeenCalledWith(['w1']);
    expect(actions.rename).toHaveBeenCalledWith('w1');
    expect(actions.changeSprite).toHaveBeenCalledWith('w1');
    expect(actions.pause).toHaveBeenCalledWith(['w1']);
    expect(actions.freshSession).toHaveBeenCalledWith('w1');
    expect(actions.duplicate).toHaveBeenCalledWith('w1');
    expect(actions.stop).toHaveBeenCalledWith(['w1']);
    expect(actions.remove).toHaveBeenCalledWith(['w1']);
  });
});

describe('batch menu', () => {
  it('acts on every selected id and offers the spec items', () => {
    const a = agent('a');
    const b = agent('b', {}, { paused: true });
    const c = agent('c');
    const actions = fakeActions();
    const menu = buildBatchMenu({ ids: ['a', 'b'], agents: [a, b, c], actions });
    expect(menu.filter(isItem).map((i) => i.label)).toEqual(['Pause all', 'Resume all', 'Stop all', 'Model', 'Effort', 'Mode', 'Reports to', 'Change working folder…', 'Message all…', 'Mark as finished', 'Delete…']);
    expect(menu[0]).toMatchObject({ type: 'heading', label: '2 agents selected' });
    expect(find(menu, 'batch-model').submenu).toEqual({ panel: 'model', ids: ['a', 'b'] });
    for (const id of ['batch-pause', 'batch-resume', 'batch-stop', 'batch-folder', 'batch-message', 'batch-delete']) find(menu, id).onSelect!();
    for (const fn of [actions.pause, actions.resume, actions.stop, actions.changeFolder, actions.messageAll, actions.remove]) expect(fn).toHaveBeenCalledWith(['a', 'b']);
    expect(find(menu, 'batch-delete').danger).toBe(true);
  });

  it('disables Resume all when nothing is paused', () => {
    const a = agent('a');
    const b = agent('b');
    const menu = buildBatchMenu({ ids: ['a', 'b'], agents: [a, b], actions: fakeActions() });
    expect(find(menu, 'batch-resume').disabled).toBeTruthy();
    expect(find(menu, 'batch-pause').disabled).toBeUndefined();
  });

  it('checks a shared reports-to only when the selection agrees', () => {
    const boss = agent('boss', { role: 'orchestrator' });
    const a = agent('a', { reportsTo: 'boss' });
    const b = agent('b', { reportsTo: 'boss' });
    const c = agent('c');
    const checked = (ids: string[]) => (find(buildBatchMenu({ ids, agents: [boss, a, b, c], actions: fakeActions() }), 'batch-reports').submenu as Entry[]).filter(isItem).filter((i) => i.checked).map((i) => i.label);
    expect(checked(['a', 'b'])).toEqual(['boss']);
    expect(checked(['a', 'c'])).toEqual([]);
    expect(checked(['c'])).toEqual(['Nobody']);
  });
});

describe('canvas menu', () => {
  it('has New agent, Select all, the folder for all, Pause all and Fit view', () => {
    const a = agent('a');
    const actions = fakeActions();
    const menu = buildCanvasMenu({ agents: [a], actions });
    expect(menu.filter(isItem).map((i) => i.label)).toEqual(['New agent', 'Select all', 'Change working folder for all agents…', 'Pause all', 'Fit view']);
    for (const i of items(menu)) i.onSelect!();
    expect(actions.newAgent).toHaveBeenCalled();
    expect(actions.selectAll).toHaveBeenCalled();
    expect(actions.changeFolderForAll).toHaveBeenCalled();
    expect(actions.pause).toHaveBeenCalledWith(['a']);
    expect(actions.fitView).toHaveBeenCalled();
  });

  it('shows Resume all once something is paused, and disables list actions with no agents', () => {
    const paused = agent('a', {}, { paused: true });
    expect(buildCanvasMenu({ agents: [paused], actions: fakeActions() }).filter(isItem).map((i) => i.label)).toContain('Resume all');
    const empty = buildCanvasMenu({ agents: [], actions: fakeActions() });
    expect(find(empty, 'canvas-select').disabled).toBeTruthy();
    expect(find(empty, 'canvas-pause').disabled).toBeTruthy();
    expect(find(empty, 'canvas-new').disabled).toBeUndefined();
  });
});

describe('helpers', () => {
  it('commonValue is the shared value or null', () => {
    expect(commonValue(['x', 'x'])).toBe('x');
    expect(commonValue(['x', 'y'])).toBeNull();
    expect(commonValue([])).toBeNull();
  });

  it('describeFailures names the first two failures and counts the rest', () => {
    const name = (id: string) => id.toUpperCase();
    expect(describeFailures([{ id: 'a', ok: true, error: null }], name)).toBeNull();
    expect(
      describeFailures(
        [
          { id: 'a', ok: false, error: 'boom' },
          { id: 'b', ok: false, error: null },
          { id: 'c', ok: false, error: 'x' },
          { id: 'd', ok: true, error: null },
        ],
        name,
      ),
    ).toBe('A: boom; B: failed and 1 more');
  });

  it('a paused agent presents as Paused, finishing its turn and counting held messages', () => {
    expect(present(agent('a', {}, { paused: true }), undefined)).toEqual({ tone: 'paused', label: 'Paused', detail: '', waiting: false });
    expect(present(agent('a', {}, { paused: true, state: 'working', queued: 2 }), 'thinking')).toEqual({ tone: 'paused', label: 'Paused', detail: 'finishing turn · 2 held', waiting: false });
    expect(present(agent('a', {}, { paused: false, queued: 1 }), undefined).detail).toBe('ready · 1 queued');
  });

  it('freeSpotNextTo puts a copy right of the original, skipping occupied spots', () => {
    const origin = { x: 0, y: 0 };
    const first = freeSpotNextTo(origin, [origin]);
    expect(first).toEqual({ x: NODE_W + 24, y: 0 });
    const second = freeSpotNextTo(origin, [origin, first]);
    expect(second.x).toBe(2 * (NODE_W + 24));
    const blockedRow = freeSpotNextTo(origin, Array.from({ length: 13 }, (_, i) => ({ x: i * (NODE_W + 24), y: 0 })));
    expect(blockedRow).toEqual({ x: NODE_W + 24, y: NODE_H + 24 });
  });
});
