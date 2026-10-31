import '../styles/shelf.css';
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { removeAllFinished } from '../lib/agentActions';
import { finishedAgents, finishFull, isFinished, removeAllText, retiredBy, shelfCardMeta, shelfTitle } from '../lib/shelfLogic';
import { useNow } from '../lib/useNow';
import { useMenu } from '../state/menuStore';
import { useShelf } from '../state/shelfStore';
import { useStore } from '../state/store';
import { Icon } from './Icon';
import { ReportPopover } from './ReportPopover';
import { Sprite } from './Sprite';

function Item({ id, now }: { id: string; now: number }) {
  const agent = useStore((s) => s.agents[id]);
  // A worker shelved when its parent finished: the card says who retired it instead of when it finished (the time stays in the tooltip).
  const by = useStore((s) => {
    const a = s.agents[id];
    return isFinished(a) ? retiredBy(a, s.agents) : null;
  });
  const selected = useShelf((s) => s.report === id);
  const openReport = useShelf((s) => s.openReport);
  const closeReport = useShelf((s) => s.closeReport);
  const openMenu = useMenu((s) => s.openMenu);
  if (!agent?.finished) return null;
  const name = agent.config.name;
  const meta = shelfCardMeta(agent.finished, by, new Date(now));
  const onContext = (e: ReactMouseEvent) => {
    e.preventDefault();
    openMenu({ kind: 'agent', agentId: id, source: 'node', x: e.clientX, y: e.clientY });
  };
  return (
    <button
      type="button"
      className={`fin${selected ? ' selected' : ''}`}
      data-fin={id}
      aria-label={`${name}, ${by === null ? 'finished ' : ''}${meta}. Show report`}
      aria-expanded={selected}
      onClick={() => (selected ? closeReport() : openReport(id))}
      onContextMenu={onContext}
    >
      <Sprite sprite={agent.config.sprite} size={32} />
      <span className="fin-t">
        <span className="fin-n" title={name}>
          {name}
        </span>
        <span className="fin-m" title={`${by === null ? 'Finished' : 'Retired'} ${finishFull(agent.finished.at)}`}>
          {meta}
        </span>
      </span>
      <Icon name="check" className="fin-ok" />
    </button>
  );
}

/** "Remove 3 finished agents? Their history stays saved." over the Remove all button. */
function RemoveAllConfirm({ count, onDone }: { count: number; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onDone();
    };
    const onDown = (e: MouseEvent) => {
      if (!(e.target as Element | null)?.closest?.('.sh-confirm, .sh-removeall')) onDone();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown, true);
    };
  }, [onDone]);
  return (
    <div className="sh-confirm" role="alertdialog" aria-label="Remove all finished agents">
      <p>{removeAllText(count)}</p>
      <div className="sh-confirm-actions">
        <button type="button" className="btn" onClick={onDone}>
          Cancel
        </button>
        <button
          type="button"
          className="btn solid danger"
          disabled={busy}
          autoFocus
          onClick={async () => {
            setBusy(true);
            await removeAllFinished();
            onDone();
          }}
        >
          Remove all
        </button>
      </div>
    </div>
  );
}

/**
 * The Completed shelf at the bottom of the graph (mockup .shelf): finished agents, greyed, newest first. Click one for its report,
 * right-click for Remove / Open chat / Revive. Hidden while nothing has finished.
 */
export function CompletedShelf() {
  const ids = useStore(useShallow((s) => finishedAgents(s.agents, s.order).map((a) => a.config.id)));
  const open = useShelf((s) => s.open);
  const toggle = useShelf((s) => s.toggle);
  const confirm = useShelf((s) => s.confirmRemoveAll);
  const setConfirm = useShelf((s) => s.setConfirmRemoveAll);
  const reportId = useShelf((s) => s.report);
  const tick = useShelf((s) => s.revealTick);
  const reportAgent = useStore((s) => (reportId ? s.agents[reportId] : undefined));
  const closeReport = useShelf((s) => s.closeReport);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [hl, setHl] = useState(false);
  const now = useNow();
  // More rows below the visible ones: a soft fade at the bottom of the list says "scroll".
  const [more, setMore] = useState(false);
  const measure = () => {
    const el = list.current;
    if (el) setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 2);
  };

  // The "N done" row in the stats line: bring the shelf into view and flash it.
  useEffect(() => {
    if (tick === 0) return;
    root.current?.scrollIntoView({ block: 'nearest' });
    if (list.current) list.current.scrollTop = 0;
    setHl(true);
    const t = setTimeout(() => setHl(false), 1400);
    return () => clearTimeout(t);
  }, [tick]);

  // A report whose agent was revived or removed goes away with it.
  const reportOpen = reportId !== null && reportAgent?.finished != null;
  useEffect(() => {
    if (reportId !== null && !reportOpen) closeReport();
  }, [reportId, reportOpen, closeReport]);
  useEffect(() => {
    if (ids.length === 0 && confirm) setConfirm(false);
  }, [ids.length, confirm, setConfirm]);

  // Re-measure when the number of items or the shelf's width (and so the number of columns) changes.
  useEffect(() => {
    const el = list.current;
    if (!el) {
      setMore(false);
      return;
    }
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, ids.length]);

  if (ids.length === 0) return null;
  return (
    <div ref={root} className={`shelf${open ? ' open' : ''}${hl ? ' hl' : ''}`} id="shelf">
      <div className="shelf-bar">
        <button type="button" className="shelf-h" aria-expanded={open} aria-controls="shelf-l" onClick={toggle}>
          <Icon name="chev" />
          <span>{shelfTitle(ids.length)}</span>
        </button>
        <button
          type="button"
          className="sh-removeall"
          title="Take every finished agent off the shelf. Their history stays saved."
          onClick={() => setConfirm(!confirm)}
        >
          Remove all
        </button>
        {confirm && <RemoveAllConfirm count={ids.length} onDone={() => setConfirm(false)} />}
      </div>
      {open && (
        <div className={`shelf-lw${more ? ' more' : ''}`}>
          <div ref={list} className="shelf-l" id="shelf-l" onScroll={measure}>
            {ids.map((id) => (
              <Item key={id} id={id} now={now} />
            ))}
          </div>
        </div>
      )}
      {open && reportOpen && reportAgent?.finished && root.current && (
        <ReportPopover agent={{ ...reportAgent, finished: reportAgent.finished }} shelf={root.current} />
      )}
    </div>
  );
}
