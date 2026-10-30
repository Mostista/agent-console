import type { ServerMessage } from '@console/shared';

type Listener = (msg: ServerMessage) => void;

const listeners = new Set<Listener>();

/** Every server message also goes here after the main store has handled it, so features can keep their own small stores. Returns an unsubscribe function. */
export function onServerMessage(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function emitServerMessage(msg: ServerMessage): void {
  for (const listener of listeners) {
    try {
      listener(msg);
    } catch {
      /* one feature's bug must not break the others */
    }
  }
}
