import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AgentSummary, GenerationInfo } from '@console/shared';
import { genRows, withLiveCurrent } from '../lib/generations';
import { fetchGenerations } from '../lib/graphApi';

const WIDTH = 344;
const GAP = 10;
const EDGE = 12;

/**
 * The generation badge in the panel header ("gen 2") and, behind it, the mockup's "Handoff chain" popover: one row per generation
 * with when it ran and the context it handed off at. The chain is fetched when the popover opens and again when the generation
 * changes while it is open; the current row follows the live status. Esc or a click outside closes it.
 * The popover is fixed-positioned under the name row (the header is height-clamped and clips its overflow).
 */
export function GenPill({ agent }: { agent: AgentSummary }) {
  const id = agent.config.id;
  const gen = agent.status.generation;
  const [open, setOpen] = useState(false);
  const [chain, setChain] = useState<GenerationInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const request = useRef(0);

  const load = useCallback(() => {
    const n = ++request.current;
    fetchGenerations(id).then(
      (list) => {
        if (n !== request.current) return;
        setChain(list);
        setError(null);
      },
      (err: unknown) => {
        if (n !== request.current) return;
        setError(err instanceof Error ? err.message : String(err));
      },
    );
  }, [id]);

  useEffect(() => {
    if (!open) return;
    load();
  }, [open, load, gen]);

  // Under the name row, inside the viewport.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const row = button.current?.closest('.p-name-row') ?? button.current;
      const r = row?.getBoundingClientRect();
      if (!r) return;
      const width = Math.min(WIDTH, window.innerWidth - 2 * EDGE);
      const left = Math.max(EDGE, Math.min(r.left, window.innerWidth - EDGE - width));
      setPos({ left, top: r.bottom + GAP });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      button.current?.focus({ preventScroll: true });
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (t && (pop.current?.contains(t) || button.current?.contains(t))) return;
      setOpen(false);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown, true);
    };
  }, [open]);

  // The agent changed under the panel: start over.
  useEffect(() => {
    setOpen(false);
    setChain(null);
  }, [id]);

  const rows = chain ? genRows(withLiveCurrent(chain, agent.status)) : null;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="gen-pill"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={`genpop-${id}`}
        title="Handoff chain"
        onClick={() => setOpen((v) => !v)}
      >
        gen {gen}
      </button>
      {open && (
        <div
          ref={pop}
          id={`genpop-${id}`}
          className="genpop"
          role="dialog"
          aria-label="Handoff chain"
          style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, width: Math.min(WIDTH, window.innerWidth - 2 * EDGE), visibility: pos ? 'visible' : 'hidden' }}
        >
          <h3>Handoff chain</h3>
          {error ? (
            <div className="gp-empty">{error}</div>
          ) : rows === null ? (
            <div className="gp-empty">Loading…</div>
          ) : rows.length === 0 ? (
            <div className="gp-empty">{agent.config.external ? 'External agents have no sessions to hand off.' : 'Not started yet.'}</div>
          ) : (
            rows.map((r) => (
              <div key={r.gen} className={`gp-row${r.current ? ' cur' : ''}`}>
                <span className="gp-n">gen {r.gen}</span>
                <div>
                  <div className="gp-m">{r.main}</div>
                  <div className="gp-s">{r.sub}</div>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </>
  );
}
