import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

/** Closes on an outside click and on Esc (Esc stops there, so it does not also close the slide-over). */
export function useDismiss(open: boolean, onClose: () => void, ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, ref]);
}

interface ChipMenuProps {
  /** Accessible name, e.g. "Model". */
  label: string;
  /** Text on the chip. */
  value: string;
  title?: string;
  /** Menu content; call `close` after a choice. */
  children: (close: () => void) => ReactNode;
}

/** A small mono chip that opens a popover menu above it (styled like the mockup's usage popover). */
export function ChipMenu({ label, value, title, children }: ChipMenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const close = () => setOpen(false);
  useDismiss(open, close, ref);
  return (
    <span className="chip-wrap" ref={ref}>
      <button
        type="button"
        className={`chip${open ? ' open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label}: ${value}`}
        title={title ?? `Change ${label.toLowerCase()}`}
        onClick={() => setOpen((o) => !o)}
      >
        {value}
      </button>
      {open && (
        <div className="menu" role="menu" aria-label={label}>
          {children(close)}
        </div>
      )}
    </span>
  );
}
