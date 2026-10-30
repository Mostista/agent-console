import type { PointerEvent as ReactPointerEvent } from 'react';

/**
 * Runs `move(dx, dy)` for the pointer's travel since the press, until it is released. Listens on the window so a fast drag cannot outrun the handle.
 * The handle that was pressed gets `data-dragging` for the duration (its line turns amber), and the body gets `data-resizing` (locks the cursor).
 */
export function beginDrag(e: ReactPointerEvent, cursor: 'col-resize' | 'row-resize', move: (dx: number, dy: number) => void, end: () => void): void {
  if (e.button !== 0) return;
  e.preventDefault();
  const handle = e.currentTarget as HTMLElement;
  const x0 = e.clientX;
  const y0 = e.clientY;
  document.body.dataset.resizing = cursor;
  handle.dataset.dragging = '';
  const onMove = (ev: PointerEvent) => move(ev.clientX - x0, ev.clientY - y0);
  const stop = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
    delete document.body.dataset.resizing;
    delete handle.dataset.dragging;
    end();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', stop);
  window.addEventListener('pointercancel', stop);
}
