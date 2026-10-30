import '../styles/shelf.css';
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { removeAllFinished } from '../lib/agentActions';
import { finishedAgents, removeAllText, shelfMeta, shelfTitle } from '../lib/shelfLogic';
import { useMenu } from '../state/menuStore';
import { useShelf } from '../state/shelfStore';
import { useStore } from '../state/store';
import { Icon } from './Icon';
import { ReportPopover } from './ReportPopover';
import { Sprite } from './Sprite';

function Item({ id }: { id: string }) {
  const agent = useStore((s) => s.agents[id]);
  const selected = useShelf((s) => s.report === id);
  const openReport = useShelf((s) => s.openReport);
  const closeReport = useShelf((s) => s.closeReport);
  const openMenu = useMenu((s) => s.openMenu);
  if (!agent?.finished) return null;
  const name = agent.config.name;
  const onContext = (e: ReactMouseEvent) => {
    e.preventDefault();
    openMenu({ kind: 'agent', agentId: id, source: 'node', x: e.clientX, y: e.clientY });
  };
  return (
    <button
      type="button"
      className={`fin${selected ? ' selected' : ''}`}
      data-fin={id}
      title={name}
      aria-label={`${name}, finished ${shelfMeta(agent.finished)}. Show report`}
      aria-expanded={selected}
      onClick={() => (selected ? closeReport() : openReport(id))}
      onContextMenu={onContext}
    >
      <Sprite sprite={agent.config.sprite} size={32} />
      <span className="fin-t">
        <span className="fin-n">{name}</span>
        <span className="fin-m">{shelfMeta(agent.finished)}</span>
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
        <div ref={list} className="shelf-l" id="shelf-l">
          {ids.map((id) => (
            <Item key={id} id={id} />
          ))}
        </div>
      )}
      {open && reportOpen && reportAgent?.finished && root.current && (
        <ReportPopover agent={{ ...reportAgent, finished: reportAgent.finished }} shelf={root.current} />
      )}
    </div>
  );
}
