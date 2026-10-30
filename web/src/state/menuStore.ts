import { create } from 'zustand';
import type { XY } from '../lib/graphLayout';

/** Where a right-click happened, and what it was on. */
export type MenuTarget =
  | { kind: 'agent'; agentId: string; source: 'node' | 'tab'; x: number; y: number }
  | { kind: 'batch'; ids: string[]; x: number; y: number }
  | { kind: 'canvas'; x: number; y: number };

/** The dialogs the menus open. One at a time. */
export type DialogState =
  | { kind: 'talk'; agentId: string }
  | { kind: 'team'; agentId: string }
  | { kind: 'messageAll'; ids: string[] }
  | { kind: 'cwd'; ids: string[] }
  | { kind: 'cwdAll' }
  | { kind: 'confirmFresh'; agentId: string }
  | { kind: 'confirmDelete'; ids: string[] }
  | { kind: 'sprite'; agentId: string };

/** The small answer bubble for "Ask for a status update". */
export interface StatusPop {
  state: 'loading' | 'done' | 'error';
  text: string;
  /** Epoch ms when it was created, so a newer request replaces an older one cleanly. */
  at: number;
}

/** Things only the Graph canvas can do; it registers them while mounted. */
export interface GraphApi {
  fitView(): void;
  /** Top-left position of a node as laid out now. */
  positionOf(id: string): XY | undefined;
}

interface MenuState {
  menu: MenuTarget | null;
  dialog: DialogState | null;
  /** Multi-selection on the graph, in selection order. */
  selected: string[];
  /** Agent whose name is being edited inline (node label or tab). */
  renaming: string | null;
  pops: Record<string, StatusPop>;
  /** "Edit role & prompt…": the agent panel for this agent opens the Settings tab and scrolls to the prompt. */
  settingsIntent: { agentId: string; field: 'prompt' } | null;
  /** New agents to place next to an existing one, consumed by the graph. */
  placements: Record<string, string>;
  graphApi: GraphApi | null;

  openMenu(target: MenuTarget): void;
  closeMenu(): void;
  openDialog(dialog: DialogState): void;
  closeDialog(): void;
  setSelected(ids: string[]): void;
  toggleSelected(id: string): void;
  clearSelection(): void;
  startRename(id: string): void;
  stopRename(): void;
  setPop(id: string, pop: StatusPop | null): void;
  setSettingsIntent(intent: MenuState['settingsIntent']): void;
  placeNextTo(newId: string, existingId: string): void;
  consumePlacement(newId: string): void;
  setGraphApi(api: GraphApi | null): void;
  /** An agent was deleted: drop every reference to it. */
  forget(id: string): void;
}

export const useMenu = create<MenuState>((set) => ({
  menu: null,
  dialog: null,
  selected: [],
  renaming: null,
  pops: {},
  settingsIntent: null,
  placements: {},
  graphApi: null,

  openMenu: (menu) => set({ menu }),
  closeMenu: () => set({ menu: null }),
  openDialog: (dialog) => set({ dialog, menu: null }),
  closeDialog: () => set({ dialog: null }),
  setSelected: (ids) => set((s) => (sameList(s.selected, ids) ? s : { selected: ids })),
  toggleSelected: (id) => set((s) => ({ selected: s.selected.includes(id) ? s.selected.filter((x) => x !== id) : [...s.selected, id] })),
  clearSelection: () => set((s) => (s.selected.length === 0 ? s : { selected: [] })),
  startRename: (id) => set({ renaming: id, menu: null }),
  stopRename: () => set({ renaming: null }),
  setPop: (id, pop) =>
    set((s) => {
      const pops = { ...s.pops };
      if (pop) pops[id] = pop;
      else delete pops[id];
      return { pops };
    }),
  setSettingsIntent: (settingsIntent) => set({ settingsIntent }),
  placeNextTo: (newId, existingId) => set((s) => ({ placements: { ...s.placements, [newId]: existingId } })),
  consumePlacement: (newId) =>
    set((s) => {
      const placements = { ...s.placements };
      delete placements[newId];
      return { placements };
    }),
  setGraphApi: (graphApi) => set({ graphApi }),
  forget: (id) =>
    set((s) => {
      const pops = { ...s.pops };
      delete pops[id];
      const placements = { ...s.placements };
      delete placements[id];
      return {
        selected: s.selected.filter((x) => x !== id),
        renaming: s.renaming === id ? null : s.renaming,
        pops,
        placements,
        menu: s.menu && ((s.menu.kind === 'agent' && s.menu.agentId === id) || (s.menu.kind === 'batch' && s.menu.ids.includes(id))) ? null : s.menu,
        dialog: s.dialog && dialogMentions(s.dialog, id) ? null : s.dialog,
      };
    }),
}));

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function dialogMentions(d: DialogState, id: string): boolean {
  switch (d.kind) {
    case 'talk':
    case 'team':
    case 'confirmFresh':
    case 'sprite':
      return d.agentId === id;
    case 'messageAll':
    case 'cwd':
    case 'confirmDelete':
      return d.ids.includes(id);
    default:
      return false;
  }
}
