import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { InboxItem } from '@console/shared';
import {
  floatHeight,
  handledItems,
  INBOX_NUDGE,
  needsUser,
  relativeTime,
  settleTop,
  snapSide,
  sortNewestFirst,
  statusTag,
  type InboxPos,
} from '../lib/inbox';
import { useNow } from '../lib/useNow';
import { useStore } from '../state/store';
import { Icon } from './Icon';
import { InboxCard } from './InboxCard';
import { Sprite } from './Sprite';

/** One row of History: sprite, title, "agent · time · with comment", the comment as a quiet line that expands, and the outcome tag. */
export function HistoryRow({ item, withAgent = true }: { item: InboxItem; withAgent?: boolean }) {
  const agent = useStore((s) => s.agents[item.agentId]);
  const now = useNow();
  const [open, setOpen] = useState(false);
  const tag = statusTag(item);
  const sub = [withAgent ? (agent?.config.name ?? 'agent') : null, relativeTime(item.resolvedAt ?? item.createdAt, now), item.comment ? 'with comment' : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="hrow" data-item={item.id}>
      {agent ? <Sprite sprite={agent.config.sprite} size={16} /> : <span className="sw s16" />}
      <div style={{ minWidth: 0 }}>
        <div className="h-t" title={item.title}>
          {item.title}
        </div>
        <div className="h-s">{sub}</div>
        {item.comment && (
          <button type="button" className={`h-c h-cbtn${open ? ' open' : ''}`} aria-expanded={open} title={open ? 'Hide comment' : 'Show comment'} onClick={() => setOpen((o) => !o)}>
            {item.comment}
          </button>
        )}
        {!item.comment && item.kind === 'system' && item.detail && (
          <div className="h-c" title={item.detail}>
            {item.detail}
          </div>
        )}
      </div>
      <span className={`tag${tag.tone === 'no' ? ' no' : tag.tone === 'muted' ? ' dim' : ''}`}>{tag.label}</span>
    </div>
  );
}

/** Pixels the pointer must travel before a press on the header becomes a drag. */
const DRAG_START = 4;
/** How long the highlight from the "Requests" button stays. */
const HIGHLIGHT_MS = 1400;

interface Dragging {
  left: number;
  top: number;
  height: number | null;
}

interface DragStart {
  pointerId: number;
  x: number;
  y: number;
  left: number;
  top: number;
  width: number;
  height: number;
  containerWidth: number;
  containerHeight: number;
  moved: boolean;
}

/**
 * The inbox (mockup: .inbox). Pending cards newest first, then a collapsible History.
 * Docked full height against the right (or left) edge by default; drag the header to float it, and it snaps to the nearest side on release.
 * Dropped at the top edge it docks again. It floats above the agent panel (which publishes its width as --panel-w), so it stays usable while chatting.
 */
export function InboxColumn() {
  const items = useStore(useShallow((s) => Object.values(s.inbox)));
  const flash = useStore((s) => s.flash);
  const pos = useStore((s) => s.inboxPos);
  const collapsed = useStore((s) => s.inboxCollapsed);
  const focusTick = useStore((s) => s.inboxFocus);
  const setPos = useStore((s) => s.setInboxPos);
  const setCollapsed = useStore((s) => s.setInboxCollapsed);
  const [open, setOpen] = useState(false);
  const [drag, setDrag] = useState<Dragging | null>(null);
  const [highlight, setHighlight] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const start = useRef<DragStart | null>(null);

  const shown = useMemo(() => sortNewestFirst(items).filter((i) => needsUser(i) || flash[i.id]), [items, flash]);
  const pending = items.filter(needsUser).length;
  const history = useMemo(() => handledItems(items).filter((i) => !flash[i.id]), [items, flash]);

  // "Requests" in the stats line: scroll to the top of the pending list and flash the inbox briefly.
  useEffect(() => {
    if (focusTick === 0) return;
    const list = listRef.current;
    if (list) {
      list.scrollTop = 0;
      list.focus({ preventScroll: true });
    }
    setHighlight(true);
    const t = window.setTimeout(() => setHighlight(false), HIGHLIGHT_MS);
    return () => window.clearTimeout(t);
  }, [focusTick]);

  const metrics = () => {
    const el = rootRef.current;
    const parent = el?.parentElement;
    if (!el || !parent) return null;
    return { rect: el.getBoundingClientRect(), box: parent.getBoundingClientRect() };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Only the empty header and the grip start a drag, never the buttons on it.
    if (e.button !== 0 || (e.target as HTMLElement).closest('button:not(.in-grip)')) return;
    const m = metrics();
    if (!m) return;
    start.current = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      left: m.rect.left - m.box.left,
      top: m.rect.top - m.box.top,
      width: m.rect.width,
      height: collapsed ? m.rect.height : floatHeight(m.box.height),
      containerWidth: m.box.width,
      containerHeight: m.box.height,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const place = (s: DragStart, e: ReactPointerEvent<HTMLDivElement>): Dragging => ({
    left: Math.max(0, Math.min(s.left + e.clientX - s.x, s.containerWidth - s.width)),
    top: Math.max(0, Math.min(s.top + e.clientY - s.y, Math.max(0, s.containerHeight - s.height))),
    height: collapsed ? null : s.height,
  });

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s || s.pointerId !== e.pointerId) return;
    if (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) < DRAG_START) return;
    s.moved = true;
    setDrag(place(s, e));
  };

  const finish = (e: ReactPointerEvent<HTMLDivElement>, commit: boolean) => {
    const s = start.current;
    if (!s || s.pointerId !== e.pointerId) return;
    start.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (s.moved && commit) {
      const at = place(s, e);
      setPos({ side: snapSide(at.left + s.width / 2, s.containerWidth), top: settleTop(at.top, s.containerHeight, s.height) });
    }
    setDrag(null);
  };

  // The grip is also a keyboard handle: left / right pick the side, up / down move it (up at the top edge docks it again).
  const onGripKey = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const m = metrics();
    if (!m) return;
    const height = collapsed ? m.rect.height : floatHeight(m.box.height);
    let next: InboxPos | null = null;
    if (e.key === 'ArrowLeft') next = { side: 'left', top: pos.top };
    else if (e.key === 'ArrowRight') next = { side: 'right', top: pos.top };
    else if (e.key === 'ArrowDown') next = { side: pos.side, top: settleTop((pos.top ?? 0) + INBOX_NUDGE, m.box.height, height) };
    else if (e.key === 'ArrowUp') next = { side: pos.side, top: settleTop((pos.top ?? 0) - INBOX_NUDGE, m.box.height, height) };
    if (!next) return;
    e.preventDefault();
    setPos(next);
  };

  const docked = pos.top === null && drag === null;
  const className = [
    'inbox',
    docked ? 'dock' : 'float',
    pos.side,
    collapsed ? 'collapsed' : '',
    drag ? 'dragging' : '',
    highlight ? 'hl' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const style: CSSProperties | undefined = drag
    ? { left: drag.left, top: drag.top, right: 'auto', bottom: 'auto', height: drag.height ?? undefined }
    : pos.top !== null
      ? ({ '--in-top': `${pos.top}px` } as CSSProperties)
      : undefined;

  return (
    <aside ref={rootRef} className={className} style={style} aria-label="Inbox" data-side={pos.side} data-docked={docked || undefined}>
      <div className="in-head" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={(e) => finish(e, true)} onPointerCancel={(e) => finish(e, false)}>
        <button type="button" className="in-grip" aria-label="Move inbox. Drag the header, or use the arrow keys: left and right pick a side, up and down move it." title="Drag to move the inbox" onKeyDown={onGripKey}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="6" cy="4" r="1.1" />
            <circle cx="10" cy="4" r="1.1" />
            <circle cx="6" cy="8" r="1.1" />
            <circle cx="10" cy="8" r="1.1" />
            <circle cx="6" cy="12" r="1.1" />
            <circle cx="10" cy="12" r="1.1" />
          </svg>
        </button>
        <h2>Inbox</h2>
        {pending > 0 && (
          <span className="badge" aria-label={`${pending} waiting`}>
            {pending}
          </span>
        )}
        <span className="sub">Newest first</span>
        <button
          type="button"
          className="in-fold"
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand inbox' : 'Collapse inbox'}
          title={collapsed ? 'Expand inbox' : 'Collapse inbox'}
          onClick={() => setCollapsed(!collapsed)}
        >
          <Icon name="chev" />
        </button>
      </div>
      {!collapsed && (
        <div className="in-list" ref={listRef} tabIndex={-1}>
          <div className="stack">
            {shown.map((i) => (
              <InboxCard key={i.id} item={i} where="inbox" />
            ))}
          </div>
          {shown.length === 0 && <div className="in-empty">Nothing needs you right now.</div>}
          <div className={`hist${open ? ' open' : ''}`}>
            <button type="button" className="hist-t" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              <Icon name="chev" />
              <span>History · {history.length} handled</span>
            </button>
            {open && (
              <div className="hist-l">
                {history.length === 0 ? (
                  <div className="hist-empty">Nothing handled yet.</div>
                ) : (
                  history.map((i) => <HistoryRow key={i.id} item={i} />)
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
