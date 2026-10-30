import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AgentMessageRecord } from '@console/shared';
import { fetchPairMessages } from '../lib/graphApi';
import { placePopover, type Box } from '../lib/graphLayout';
import { pairKey, useGraph } from '../state/graphStore';
import { useStore } from '../state/store';
import { Icon } from './Icon';
import { Sprite } from './Sprite';

export interface EdgePopoverTarget {
  a: string;
  b: string;
  /** Where the line was clicked (viewport pixels). */
  x: number;
  y: number;
  /** The part of the viewport the popover must stay inside (the canvas nothing floats over). Default: the window. */
  bounds?: Box;
  /** Boxes it should cover as little as possible (the agent cards, viewport pixels). */
  avoid?: readonly Box[];
}

const W = 340;
const MAX_H = 380;

function formatWhen(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const d = new Date(t);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (new Date().toDateString() === d.toDateString()) return hm;
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${hm}`;
}

function MessageRow({ m, nameOf }: { m: AgentMessageRecord; nameOf: (id: string) => string }) {
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(false);
  const text = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = text.current;
    if (el && !open) setClipped(el.scrollHeight > el.clientHeight + 1);
  }, [m.text, open]);
  return (
    <li className="ep-msg">
      <div className="ep-line">
        <span className="ep-who">
          {nameOf(m.from)} <i aria-hidden="true">→</i> {nameOf(m.to)}
        </span>
        <time dateTime={m.at}>{formatWhen(m.at)}</time>
      </div>
      <div ref={text} className={`ep-text${open ? ' open' : ''}`}>
        {m.text}
      </div>
      {(clipped || open) && (
        <button type="button" className="ep-more" onClick={() => setOpen((v) => !v)}>
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </li>
  );
}

/** What two agents said to each other, newest first. Opens next to the clicked line; Esc or a click outside closes it. */
export function EdgePopover({ target, onClose }: { target: EdgePopoverTarget; onClose: () => void }) {
  const { a, b } = target;
  const root = useRef<HTMLDivElement>(null);
  const nameA = useStore((s) => s.agents[a]?.config.name ?? a);
  const nameB = useStore((s) => s.agents[b]?.config.name ?? b);
  const spriteA = useStore((s) => s.agents[a]?.config.sprite);
  const spriteB = useStore((s) => s.agents[b]?.config.sprite);
  const setPanel = useStore((s) => s.setPanel);
  const [messages, setMessages] = useState<AgentMessageRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A new message between these two while the popover is open: load again.
  const latest = useGraph((s) => s.talk[pairKey(a, b)]?.lastMessageId);
  const request = useRef(0);

  const load = useCallback(() => {
    const n = ++request.current;
    fetchPairMessages(a, b, 50).then(
      (list) => {
        if (n !== request.current) return;
        setMessages(list);
        setError(null);
      },
      (e: unknown) => {
        if (n !== request.current) return;
        setError(e instanceof Error ? e.message : 'Could not load the messages');
      },
    );
  }, [a, b]);
  useEffect(load, [load, latest]);

  // Esc and a click outside close it. Esc is taken here first so it does not also close the agent panel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      onClose();
    };
    const onDown = (e: PointerEvent) => {
      if (root.current && e.target instanceof Node && !root.current.contains(e.target)) onClose();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [onClose]);

  useEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);

  // Beside the click, off the cards, inside the free canvas: placed from its real size, again when its content (and so its height) changes.
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const place = () => {
      const bounds = target.bounds ?? { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
      const inner = { x: bounds.x + 8, y: bounds.y + 8, w: bounds.w - 16, h: bounds.h - 16 };
      const p = placePopover({ x: target.x, y: target.y }, { w: el.offsetWidth, h: el.offsetHeight }, inner, target.avoid ?? []);
      setAt((cur) => (cur && cur.left === p.x && cur.top === p.y ? cur : { left: p.x, top: p.y }));
    };
    place();
    // The height changes while messages load and rows get their "Show more" links.
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [target]);
  const nameOf = (id: string) => (id === a ? nameA : id === b ? nameB : id);
  const open = (id: string) => {
    setPanel(id);
    onClose();
  };

  return (
    <div ref={root} className="edge-pop" style={{ left: at?.left ?? target.x + 12, top: at?.top ?? target.y + 12, width: W, maxHeight: MAX_H, visibility: at ? undefined : 'hidden' }} role="dialog" aria-label={`Messages between ${nameA} and ${nameB}`} tabIndex={-1}>
      <div className="ep-head">
        <span className="ep-title">
          {nameA} <i aria-hidden="true">↔</i> {nameB}
        </span>
        <button type="button" className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="ep-body">
        {error ? (
          <div className="ep-empty" role="alert">
            {error}
          </div>
        ) : messages === null ? (
          <div className="ep-empty">Loading…</div>
        ) : messages.length === 0 ? (
          <div className="ep-empty">No messages yet</div>
        ) : (
          <ul className="ep-list">
            {messages.map((m) => (
              <MessageRow key={m.id} m={m} nameOf={nameOf} />
            ))}
          </ul>
        )}
      </div>
      <div className="ep-foot">
        {[
          { id: a, name: nameA, sprite: spriteA },
          { id: b, name: nameB, sprite: spriteB },
        ].map((x) => (
          <button key={x.id} type="button" className="ep-open" onClick={() => open(x.id)} title={`Open chat with ${x.name}`}>
            {x.sprite && <Sprite sprite={x.sprite} size={16} />}
            <span>
              Open chat<span className="ep-open-n"> · {x.name}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
