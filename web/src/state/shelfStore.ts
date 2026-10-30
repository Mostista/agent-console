import { create } from 'zustand';

const OPEN_KEY = 'console.shelf.open';

function loadOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}

function saveOpen(open: boolean): void {
  try {
    localStorage.setItem(OPEN_KEY, open ? '1' : '0');
  } catch {
    /* storage unavailable: the shelf just won't remember */
  }
}

/** UI state of the Completed shelf. The finished agents themselves live in the main store (AgentSummary.finished). */
interface ShelfState {
  /** The shelf shows its items (otherwise only the header). Remembered in localStorage. */
  open: boolean;
  /** Agent whose report popover is open. */
  report: string | null;
  /** The "Remove 3 finished agents?" popover is open. */
  confirmRemoveAll: boolean;
  /** "Stop its current work and finish?" is asked for these agents. */
  finishAsk: { ids: string[] } | null;
  /** Agents with a revive / finish / remove in flight, so a double click sends once. */
  busy: Record<string, true>;
  /** Bumps when something asks to bring the shelf into view (the "N done" row in the stats line). */
  revealTick: number;

  setOpen(open: boolean): void;
  toggle(): void;
  openReport(id: string): void;
  closeReport(): void;
  setConfirmRemoveAll(open: boolean): void;
  askFinish(ids: string[]): void;
  closeFinishAsk(): void;
  setBusy(id: string, on: boolean): void;
  /** Opens the shelf, scrolls it into view and highlights it briefly. */
  reveal(): void;
}

export const useShelf = create<ShelfState>((set) => ({
  open: loadOpen(),
  report: null,
  confirmRemoveAll: false,
  finishAsk: null,
  busy: {},
  revealTick: 0,

  setOpen: (open) => {
    saveOpen(open);
    set({ open, ...(open ? {} : { report: null, confirmRemoveAll: false }) });
  },
  toggle: () =>
    set((s) => {
      saveOpen(!s.open);
      return { open: !s.open, ...(s.open ? { report: null, confirmRemoveAll: false } : {}) };
    }),
  openReport: (report) => set({ report, confirmRemoveAll: false }),
  closeReport: () => set({ report: null }),
  setConfirmRemoveAll: (confirmRemoveAll) => set({ confirmRemoveAll, ...(confirmRemoveAll ? { report: null } : {}) }),
  askFinish: (ids) => set({ finishAsk: { ids } }),
  closeFinishAsk: () => set({ finishAsk: null }),
  setBusy: (id, on) =>
    set((s) => {
      if (on === id in s.busy) return s;
      const busy = { ...s.busy };
      if (on) busy[id] = true;
      else delete busy[id];
      return { busy };
    }),
  reveal: () => {
    saveOpen(true);
    set((s) => ({ open: true, revealTick: s.revealTick + 1 }));
  },
}));
