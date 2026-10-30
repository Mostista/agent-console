import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { isConfigPanel, isItem, type ConfigPanel, type Entry, type Item } from '../lib/menuDefs';
import { Icon } from './Icon';

/** Where a panel sits: at the pointer (the root) or beside the item that opened it (a submenu). */
type Anchor = { kind: 'point'; x: number; y: number } | { kind: 'item'; rect: DOMRect };

interface Step {
  /** Id of the item whose submenu this level shows. */
  id: string;
  rect: DOMRect;
  /** Opened with the keyboard: move focus into it. */
  focusFirst: boolean;
}

const EDGE = 8;
const HOVER_MS = 130;

/** Pure placement: keeps a panel of `w`x`h` inside a `vw`x`vh` viewport, flipping sideways when it would overflow. */
export function placePanel(anchor: Anchor, w: number, h: number, vw: number, vh: number): { left: number; top: number } {
  let left: number;
  let top: number;
  if (anchor.kind === 'point') {
    // A pointer position that is not a number (some synthetic events) falls back to the viewport centre.
    const px = Number.isFinite(anchor.x) ? anchor.x : vw / 2;
    const py = Number.isFinite(anchor.y) ? anchor.y : vh / 2;
    left = px + w > vw - EDGE ? px - w : px;
    top = py;
  } else {
    const r = anchor.rect;
    left = r.right - 4 + w > vw - EDGE ? r.left - w + 4 : r.right - 4;
    top = r.top - 5;
  }
  left = Math.max(EDGE, Math.min(left, vw - w - EDGE));
  top = Math.max(EDGE, Math.min(top, vh - h - EDGE));
  return { left, top };
}

interface PanelProps {
  level: number;
  anchor: Anchor;
  label: string;
  children: ReactNode;
  custom?: boolean;
  focusFirst?: boolean;
  /** Key handling that needs the whole menu (opening and closing levels). */
  onNav: (e: KeyboardEvent<HTMLDivElement>, level: number) => void;
  onEnter: (level: number) => void;
}

function Panel({ level, anchor, label, children, custom, focusFirst, onNav, onEnter }: PanelProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos(placePanel(anchor, width, height, window.innerWidth, window.innerHeight));
  }, [anchor, children]);

  // Focus moves in once the panel is placed (a hidden element cannot take focus).
  const focused = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || !pos || focused.current) return;
    focused.current = true;
    if (focusFirst) el.querySelector<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])')?.focus({ preventScroll: true });
    else if (level === 0) {
      el.focus({ preventScroll: true });
      // The mouse-up that ends a right-click can still move focus to the element under the pointer; take it back.
      setTimeout(() => {
        if (el.isConnected && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
      }, 0);
    }
  }, [pos, focusFirst, level]);

  return (
    <div
      ref={ref}
      className={`cmenu${custom ? ' custom' : ''}`}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      data-level={level}
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
      onKeyDown={(e) => onNav(e, level)}
      onMouseEnter={() => onEnter(level)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </div>
  );
}

interface Props {
  x: number;
  y: number;
  label: string;
  entries: Entry[];
  onClose: () => void;
  /** Draws a submenu that is the composer's own model / effort / mode menu. */
  renderConfig: (panel: ConfigPanel, close: () => void) => ReactNode;
}

/**
 * A right-click menu with grouped submenus. Hover or ArrowRight opens a submenu, ArrowLeft / Esc closes it, arrows move,
 * Enter runs. Every panel is placed inside the viewport. The structure comes from lib/menuDefs.ts.
 */
export function ContextMenu({ x, y, label, entries, onClose, renderConfig }: Props) {
  const [path, setPath] = useState<Step[]>([]);
  const pathRef = useRef(path);
  pathRef.current = path;
  const itemEls = useRef(new Map<string, HTMLElement>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rootAnchor = useRef<Anchor>({ kind: 'point', x, y });

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  // Remember where focus was, and give it back when the menu goes away (unless a dialog took it).
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    return () => {
      clearTimer();
      const now = document.activeElement;
      if (before && before.isConnected && (now === document.body || now === null || (now as HTMLElement).closest?.('.cmenu'))) before.focus?.({ preventScroll: true });
    };
  }, []);

  // Outside click, another right-click, losing the window, resizing and page scrolling all dismiss it.
  useEffect(() => {
    const outside = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.('.cmenu')) onClose();
    };
    const dismiss = () => onClose();
    const wheel = (e: WheelEvent) => outside(e);
    // Keys pressed while focus is outside the menu (a click can move it) still drive the menu: Esc closes, arrows enter it.
    const keys = (e: globalThis.KeyboardEvent) => {
      if ((e.target as Element | null)?.closest?.('.cmenu')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const all = document.querySelectorAll<HTMLElement>('.cmenu');
        const items = all[all.length - 1]?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])');
        if (items && items.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          items[e.key === 'ArrowDown' ? 0 : items.length - 1]!.focus({ preventScroll: true });
        }
      }
    };
    document.addEventListener('keydown', keys, true);
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('contextmenu', outside, true);
    document.addEventListener('wheel', wheel, { capture: true, passive: true });
    window.addEventListener('blur', dismiss);
    window.addEventListener('resize', dismiss);
    return () => {
      document.removeEventListener('mousedown', outside, true);
      document.removeEventListener('contextmenu', outside, true);
      document.removeEventListener('wheel', wheel, true);
      document.removeEventListener('keydown', keys, true);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('resize', dismiss);
    };
  }, [onClose]);

  const entriesAt = useCallback(
    (level: number): Entry[] | ConfigPanel | null => {
      let cur: Entry[] | ConfigPanel = entries;
      for (let i = 0; i < level; i++) {
        const step = pathRef.current[i];
        if (!step || !Array.isArray(cur)) return null;
        const item: Item | undefined = cur.find((e): e is Item => isItem(e) && e.id === step.id);
        if (!item?.submenu) return null;
        cur = item.submenu;
      }
      return cur;
    },
    [entries],
  );

  /** Keeps the panels up to and including `level` (0 = only the root) and closes every deeper one. */
  const keepLevels = (level: number) => setPath((p) => (p.length > level ? p.slice(0, level) : p));

  const openSub = (level: number, item: Item, el: HTMLElement, focusFirst: boolean) => {
    clearTimer();
    setPath((p) => [...p.slice(0, level), { id: item.id, rect: el.getBoundingClientRect(), focusFirst }]);
  };

  const run = (item: Item) => {
    if (item.disabled) return;
    onClose();
    item.onSelect?.();
  };

  const onItemEnter = (level: number, item: Item, el: HTMLElement) => {
    el.focus({ preventScroll: true });
    clearTimer();
    const open = pathRef.current[level]?.id;
    if (item.submenu) {
      if (open === item.id) return;
      timer.current = setTimeout(() => openSub(level, item, el, false), pathRef.current.length > level ? HOVER_MS : 40);
    } else if (pathRef.current.length > level) {
      timer.current = setTimeout(() => keepLevels(level), HOVER_MS);
    }
  };

  const onNav = (e: KeyboardEvent<HTMLDivElement>, level: number) => {
    const panel = e.currentTarget;
    const target = e.target as HTMLElement;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (level > 0) {
        const parent = itemEls.current.get(`${level - 1}:${pathRef.current[level - 1]?.id}`);
        keepLevels(level - 1);
        parent?.focus({ preventScroll: true });
      } else onClose();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      onClose();
      return;
    }
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return; // typing in a menu field
    const items = Array.from(panel.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])'));
    const at = items.indexOf(target);
    const focusAt = (i: number) => items[(i + items.length) % items.length]?.focus({ preventScroll: true });
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        focusAt(at < 0 ? 0 : at + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        focusAt(at < 0 ? items.length - 1 : at - 1);
        break;
      case 'Home':
        e.preventDefault();
        focusAt(0);
        break;
      case 'End':
        e.preventDefault();
        focusAt(items.length - 1);
        break;
      case 'ArrowRight': {
        const id = target.dataset.id;
        const list = entriesAt(level);
        const item = Array.isArray(list) ? list.find((x): x is Item => isItem(x) && x.id === id) : undefined;
        if (item?.submenu) {
          e.preventDefault();
          openSub(level, item, target, true);
        }
        break;
      }
      case 'ArrowLeft':
        if (level > 0) {
          e.preventDefault();
          const parent = itemEls.current.get(`${level - 1}:${pathRef.current[level - 1]?.id}`);
          keepLevels(level - 1);
          parent?.focus({ preventScroll: true });
        }
        break;
    }
  };

  const onPanelEnter = () => clearTimer();

  const renderEntries = (list: Entry[], level: number) => {
    const hasChecks = list.some((e) => isItem(e) && e.checked !== undefined);
    return list.map((e) => {
      if (e.type === 'sep') return <div key={e.id} className="menu-sep" role="separator" />;
      if (e.type === 'heading') return <div key={e.id} className="cmenu-head">{e.label}</div>;
      const open = path[level]?.id === e.id;
      const radio = e.checked !== undefined || hasChecks;
      return (
        <button
          key={e.id}
          type="button"
          role={radio ? 'menuitemradio' : 'menuitem'}
          aria-checked={radio ? e.checked === true : undefined}
          aria-haspopup={e.submenu ? 'menu' : undefined}
          aria-expanded={e.submenu ? open : undefined}
          aria-disabled={e.disabled ? true : undefined}
          title={e.disabled}
          data-id={e.id}
          className={`copt${e.danger ? ' danger' : ''}${open ? ' open' : ''}${e.mono ? ' mono' : ''}`}
          tabIndex={-1}
          ref={(el) => {
            const k = `${level}:${e.id}`;
            if (el) itemEls.current.set(k, el);
            else itemEls.current.delete(k);
          }}
          onMouseEnter={(ev) => onItemEnter(level, e, ev.currentTarget)}
          onClick={(ev) => {
            if (e.disabled) return;
            if (e.submenu) openSub(level, e, ev.currentTarget, ev.detail === 0);
            else run(e);
          }}
        >
          {hasChecks && <span className="copt-check">{e.checked && <Icon name="check" />}</span>}
          <span className="copt-label">{e.label}</span>
          {e.hint && <span className="copt-hint">{e.hint}</span>}
          {e.submenu && <Icon name="chev" className="copt-chev" />}
        </button>
      );
    });
  };

  const panelBody = (level: number): { body: ReactNode; custom: boolean } | null => {
    const list = entriesAt(level);
    if (list === null) return null;
    if (isConfigPanel(list)) return { body: renderConfig(list, onClose), custom: true };
    return { body: renderEntries(list, level), custom: false };
  };

  const root = panelBody(0);
  return (
    <>
      {root && (
        <Panel level={0} anchor={rootAnchor.current} label={label} onNav={onNav} onEnter={onPanelEnter}>
          {root.body}
        </Panel>
      )}
      {path.map((step, i) => {
        const level = i + 1;
        const sub = panelBody(level);
        if (!sub) return null;
        const parent = entriesAt(i);
        const title = Array.isArray(parent) ? parent.find((e): e is Item => isItem(e) && e.id === step.id)?.label ?? '' : '';
        return (
          <Panel key={`${level}:${step.id}`} level={level} anchor={{ kind: 'item', rect: step.rect }} label={title} custom={sub.custom} focusFirst={step.focusFirst} onNav={onNav} onEnter={onPanelEnter}>
            {sub.body}
          </Panel>
        );
      })}
    </>
  );
}
