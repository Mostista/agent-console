import { useShallow } from 'zustand/react/shallow';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AgentSummary, FinishedInfo } from '@console/shared';
import { menuActions, reviveAgent } from '../lib/agentActions';
import { closedAtFinishTitles } from '../lib/board';
import { clampLeft, reportMeta } from '../lib/shelfLogic';
import { useShelf } from '../state/shelfStore';
import { useStore } from '../state/store';
import { Sprite } from './Sprite';

const GAP = 8;
const EDGE = 12;
const WIDTH = 360;

interface Place {
  left: number;
  /** Distance from the shelf's top edge to the popover's bottom edge. */
  lift: number;
  maxHeight: number;
  width: number;
}

/**
 * The completion report as a card floating over the graph, above the shelf and over the item that was clicked, lifted clear of the
 * zoom controls and the legend that sit in the graph's bottom-left corner.
 * Esc and a click outside close it. `shelf` is the shelf's element: the card is positioned inside it, so it follows the shelf
 * when the panel opens or the window resizes.
 */
export function ReportPopover({ agent, shelf }: { agent: AgentSummary & { finished: FinishedInfo }; shelf: HTMLElement }) {
  const id = agent.config.id;
  const report = agent.finished.report;
  const workedWith = report.workedWith ?? [];
  const decisions = report.decisions ?? [];
  const closedAtFinish = closedAtFinishTitles(agent.status.board);
  const close = useShelf((s) => s.closeReport);
  const reviving = useShelf((s) => id in s.busy);
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const others = useStore(useShallow((s) => workedWith.map((w) => s.agents[w.agentId])));
  const parent = useStore((s) => (agent.config.spawnedBy ? s.agents[agent.config.spawnedBy] : undefined));

  // Position above the clicked item (and the zoom controls), inside the shelf's width, and no taller than the room left above.
  useLayoutEffect(() => {
    const compute = () => {
      const sr = shelf.getBoundingClientRect();
      const item = shelf.querySelector<HTMLElement>(`[data-fin="${CSS.escape(id)}"]`);
      const ir = item?.getBoundingClientRect();
      const width = Math.min(WIDTH, sr.width - 2 * EDGE);
      const want = (ir ? ir.left : sr.left) - sr.left;
      // The room above the shelf, up to the bottom of the stats line.
      const canvas = shelf.closest('.canvas');
      const statsBottom = canvas?.querySelector('.c-top')?.getBoundingClientRect().bottom ?? (canvas?.getBoundingClientRect().top ?? 0) + 56;
      // The zoom group and legend sit at the bottom-left of the graph, right above the shelf: the card goes above them, never over them.
      const zoomTop = canvas?.querySelector('.zoom')?.getBoundingClientRect().top;
      const bottom = zoomTop !== undefined && zoomTop < sr.top ? zoomTop : sr.top;
      const lift = sr.top - bottom + GAP;
      const room = bottom - statsBottom - 2 * GAP;
      setPlace({
        left: clampLeft(want, width, EDGE, sr.width - EDGE),
        lift,
        width,
        maxHeight: Math.max(160, room),
      });
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(shelf);
    const canvas = shelf.closest('.canvas');
    if (canvas) ro.observe(canvas); // the window's height moves the zoom controls
    return () => ro.disconnect();
  }, [shelf, id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
    };
    // A click on a shelf item is handled by the item itself (it switches reports or closes this one).
    const onDown = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (t?.closest?.('.rp, .fin, .cmenu, .scrim')) return;
      close();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown, true);
    };
  }, [close]);

  // Put focus in the card so Esc works from the keyboard, and so a screen reader reads it; give it back to the item when the card goes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    return () => {
      const now = document.activeElement;
      if (before?.isConnected && before.closest?.('.fin') && (now === document.body || now === null || ref.current?.contains(now)))
        before.focus({ preventScroll: true });
    };
  }, [id]);

  return (
    <div
      ref={ref}
      className="rp"
      role="dialog"
      aria-label={`${agent.config.name}: completion report`}
      tabIndex={-1}
      style={{
        left: place?.left ?? 0,
        bottom: place ? `calc(100% + ${place.lift}px)` : undefined,
        width: place?.width ?? WIDTH,
        maxHeight: place?.maxHeight,
        visibility: place ? 'visible' : 'hidden',
      }}
    >
      <div className="rp-body">
        <div className="rp-head">
          <Sprite sprite={agent.config.sprite} size={32} />
          <div className="rp-who">
            <div className="rp-name" title={agent.config.name}>
              {agent.config.name}
            </div>
            <div className="rp-meta">{reportMeta(agent.finished)}</div>
            {agent.config.spawnedBy && (
              <div className="rp-meta" title={parent ? undefined : 'The agent that started it is gone'}>
                Subagent of {parent ? parent.config.name : 'a removed agent'}
              </div>
            )}
          </div>
        </div>

        <h3>Outcome</h3>
        <p className="rp-outcome">{report.outcome.trim() === '' ? 'No outcome was written.' : report.outcome}</p>

        <h3>Worked with</h3>
        {workedWith.length === 0 ? (
          <p className="rp-none">Worked alone</p>
        ) : (
          <div className="rp-chips">
            {workedWith.map((w, i) => {
              const other = others[i];
              const label = other?.config.name ?? w.name;
              return other ? (
                <button
                  key={w.agentId}
                  type="button"
                  className="rp-chip"
                  title={`Open ${label}'s chat`}
                  onClick={() => {
                    close();
                    menuActions.openChat(w.agentId, 'node');
                  }}
                >
                  <Sprite sprite={other.config.sprite} size={16} />
                  <span>{label}</span>
                </button>
              ) : (
                <span key={w.agentId} className="rp-chip gone" title="No longer exists">
                  <span>{label}</span>
                </span>
              );
            })}
          </div>
        )}

        {decisions.length > 0 && (
          <>
            <h3>Decisions worth knowing</h3>
            <ul className="rp-list">
              {decisions.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          </>
        )}

        {closedAtFinish.length > 0 && (
          <>
            <h3>Closed at finish</h3>
            <ul className="rp-list" title="Closed by the console when the agent finished; the agent did not tick them">
              {closedAtFinish.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </>
        )}
      </div>

      <div className="rp-foot">
        <span className="rp-src">{report.source === 'summary' ? 'Summary by the console' : ''}</span>
        <span className="rp-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              close();
              menuActions.openChat(id, 'node');
            }}
          >
            Open chat
          </button>
          <button type="button" className="btn solid" disabled={reviving} onClick={() => void reviveAgent(id)}>
            Revive
          </button>
        </span>
      </div>
    </div>
  );
}
