import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { InboxItem } from '@console/shared';
import {
  answerQuote,
  handledItems,
  INBOX_NUDGE,
  needsUser,
  relativeTime,
  settleTop,
  snapSide,
  statusTag,
  type InboxPos,
  type InboxSide,
} from '../lib/inbox';
import { beginDrag } from '../lib/dragResize';
import {
  INBOX_EDGE_GAP,
  INBOX_W_DEFAULT,
  clampInboxHeight,
  clampInboxWidth,
  dragInboxWidth,
  fitWidths,
  inboxResizeEdge,
  maxInboxHeight,
  loadInboxView,
  maxInboxWidth,
  nudgeInboxWidth,
  saveInboxView,
  setLayoutPrefs,
  type InboxView,
  useLayoutPrefs,
  useViewportWidth,
} from '../lib/layoutPrefs';
import { useNow } from '../lib/useNow';
import { useStore } from '../state/store';
import { ActivityFeed } from './ActivityFeed';
import { Icon } from './Icon';
import { InboxCard } from './InboxCard';
import { Segmented } from './Segmented';
import { Sprite } from './Sprite';

/** A quiet one-line quote under a History row (the user's answer or comment); a click shows all of it. */
function QuoteLine({ text, label, kind }: { text: string; label: string; kind: 'answer' | 'comment' }) {
  const [open, setOpen] = useState(false);
  return (
    <button type="button" className={`h-c h-cbtn${open ? ' open' : ''}`} data-quote={kind} aria-expanded={open} title={open ? `Hide ${label}` : `Show ${label}`} onClick={() => setOpen((o) => !o)}>
      {text}
    </button>
  );
}

/** One row of History: sprite, title, "agent · time · with comment", the comment as a quiet line that expands, and the outcome tag. */
function HistoryRow({ item }: { item: InboxItem }) {
  const agent = useStore((s) => s.agents[item.agentId]);
  const now = useNow();
  const tag = statusTag(item);
  const answer = answerQuote(item);
  const sub = [agent?.config.name ?? 'agent', relativeTime(item.resolvedAt ?? item.createdAt, now), item.comment ? 'with comment' : null]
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
        {answer && <QuoteLine text={answer} label="answer" kind="answer" />}
        {item.comment && <QuoteLine text={item.comment} label="comment" kind="comment" />}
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

/** Drag handle on the inbox's inner edge (the one facing the middle of the screen). Double-click or Home resets; arrow keys nudge. Same look and behaviour as the agent panel's. */
function WidthHandle({ rootRef, side, width, area, panelW }: { rootRef: RefObject<HTMLElement | null>; side: InboxSide; width: number; area: number; panelW: number }) {
  const set = (w: number, persist: boolean) => setLayoutPrefs({ inboxW: clampInboxWidth(w, area, panelW) }, { persist });
  const onPointerDown = (e: ReactPointerEvent) => {
    const start = rootRef.current?.getBoundingClientRect().width ?? width;
    beginDrag(e, 'col-resize', (dx) => set(dragInboxWidth(start, dx, side), false), () => setLayoutPrefs({}));
  };
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Home') {
      set(INBOX_W_DEFAULT, true);
    } else {
      const next = nudgeInboxWidth(width, e.key, side, e.shiftKey ? 80 : 20);
      if (next === null) return;
      set(next, true);
    }
    e.preventDefault();
  };
  return (
    <div
      className={`in-resize on-${inboxResizeEdge(side)}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize inbox (double-click to reset)"
      aria-valuemin={clampInboxWidth(0, area, panelW)}
      aria-valuemax={maxInboxWidth(area, panelW)}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onDoubleClick={() => set(INBOX_W_DEFAULT, true)}
      onKeyDown={onKeyDown}
    />
  );
}

/** Drag handle on the bottom edge of a floating inbox. Double-click or Home goes back to the default height. */
function HeightHandle({ rootRef, area, value }: { rootRef: RefObject<HTMLElement | null>; area: number; value: number }) {
  const height = () => rootRef.current?.getBoundingClientRect().height ?? 0;
  const set = (h: number | null, persist: boolean) => setLayoutPrefs({ inboxH: h === null ? null : clampInboxHeight(h, area) }, { persist });
  const onPointerDown = (e: ReactPointerEvent) => {
    const start = height();
    beginDrag(e, 'row-resize', (_dx, dy) => set(start + dy, false), () => setLayoutPrefs({}));
  };
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const step = e.shiftKey ? 80 : 20;
    if (e.key === 'ArrowDown') set(height() + step, true);
    else if (e.key === 'ArrowUp') set(height() - step, true);
    else if (e.key === 'Home') set(null, true);
    else return;
    e.preventDefault();
  };
  return (
    <div
      className="in-resize-b"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize inbox height (double-click to reset)"
      aria-valuemin={clampInboxHeight(0, area)}
      aria-valuemax={maxInboxHeight(area)}
      aria-valuenow={value}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onDoubleClick={() => set(null, true)}
      onKeyDown={onKeyDown}
    />
  );
}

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
  const items = useStore((s) => s.inboxList); // newest first, derived once per change
  const flash = useStore((s) => s.flash);
  const pos = useStore((s) => s.inboxPos);
  const collapsed = useStore((s) => s.inboxCollapsed);
  const focusTick = useStore((s) => s.inboxFocus);
  const setPos = useStore((s) => s.setInboxPos);
  const setCollapsed = useStore((s) => s.setInboxCollapsed);
  const [open, setOpen] = useState(false);
  const [view, setViewState] = useState<InboxView>(() => loadInboxView());
  const setView = (v: InboxView) => {
    saveInboxView(v);
    setViewState(v);
  };
  const [drag, setDrag] = useState<Dragging | null>(null);
  const [highlight, setHighlight] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const start = useRef<DragStart | null>(null);

  // Size: the width / height the user dragged, clamped to what the area and the open agent panel leave.
  const prefs = useLayoutPrefs();
  const panelOpen = useStore((s) => s.panel !== null && s.agents[s.panel] !== undefined);
  const [area, setArea] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useLayoutEffect(() => {
    const parent = rootRef.current?.parentElement;
    if (!parent) return;
    const measure = () => {
      const r = parent.getBoundingClientRect();
      const w = Math.round(r.width);
      const h = Math.round(r.height);
      setArea((a) => (a.w === w && a.h === h ? a : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(parent);
    return () => ro.disconnect();
  }, []);
  // The panel (when open) and this inbox share the window and always leave a usable strip of graph; the panel gives way first.
  const vw = useViewportWidth();
  const fit = fitWidths({ vw, panelW: prefs.panelW, inboxW: prefs.inboxW, panelOpen, inboxExpanded: !collapsed });
  // (the panel is the room the inbox must leave free; a gap of 12px beside it is part of the picture, so the clamp includes it)
  const panelW = panelOpen ? fit.panel + INBOX_EDGE_GAP : 0;
  const width = fit.inbox;
  // The docked grid column on .main reads the same width, so publish it on <html> (like the agent panel does with --panel-w).
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--inbox-w', `${width}px`);
  }, [width]);
  useLayoutEffect(
    () => () => {
      document.documentElement.style.removeProperty('--inbox-w');
    },
    [],
  );

  const shown = useMemo(() => items.filter((i) => needsUser(i) || flash[i.id]), [items, flash]);
  const pending = useStore((s) => s.pendingCount);
  const history = useMemo(() => handledItems(items).filter((i) => !flash[i.id]), [items, flash]);

  // "Requests" in the stats line: scroll to the top of the pending list and flash the inbox briefly.
  useEffect(() => {
    if (focusTick === 0) return;
    // The pending list is what was asked for: leave the Activity view.
    saveInboxView('inbox');
    setViewState('inbox');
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
      height: collapsed ? m.rect.height : clampInboxHeight(prefs.inboxH, m.box.height),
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
    const height = collapsed ? m.rect.height : clampInboxHeight(prefs.inboxH, m.box.height);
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
  const style: CSSProperties = drag
    ? { left: drag.left, top: drag.top, right: 'auto', bottom: 'auto', height: drag.height ?? undefined }
    : pos.top !== null
      ? ({ '--in-top': `${pos.top}px` } as CSSProperties)
      : {};
  if (prefs.inboxH !== null) (style as Record<string, string>)['--in-ph'] = `${clampInboxHeight(prefs.inboxH, area.h)}px`;
  const floating = !docked;

  return (
    <aside ref={rootRef} className={className} style={style} aria-label="Inbox" data-side={pos.side} data-docked={docked || undefined}>
      <WidthHandle rootRef={rootRef} side={pos.side} width={width} area={vw} panelW={panelW} />
      {floating && !collapsed && <HeightHandle rootRef={rootRef} area={area.h} value={clampInboxHeight(prefs.inboxH, area.h)} />}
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
        <Segmented
          label="Inbox or team activity"
          value={view}
          options={[
            {
              value: 'inbox',
              label: (
                <>
                  Inbox
                  {pending > 0 && (
                    <span className="badge" aria-label={`${pending} waiting`}>
                      {pending}
                    </span>
                  )}
                </>
              ),
            },
            { value: 'activity', label: 'Activity' },
          ]}
          onChange={setView}
        />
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
      {!collapsed && view === 'activity' && (
        <div className="in-list" ref={listRef} tabIndex={-1}>
          <ActivityFeed />
        </div>
      )}
      {!collapsed && view === 'inbox' && (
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
