import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import {
  Background,
  BackgroundVariant,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore as useFlowStore,
  type Node,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import '../styles/graph-edges.css';
import { useShallow } from 'zustand/react/shallow';
import { clipActivity, reportsLabel } from '../lib/agentView';
import { usePresent } from '../lib/usePresent';
import { formatTokens, shortModel } from '../lib/format';
import { resetPositions, savePosition } from '../lib/graphApi';
import { useLayoutPrefs } from '../lib/layoutPrefs';
import {
  NODE_H,
  NODE_W,
  fitTransform,
  isStackId,
  layoutTree,
  leaderOfStack,
  resolvePositions,
  routeBetween,
  teamOf,
  type Box,
  type Positions,
  type XY,
} from '../lib/graphLayout';
import { onServerMessage } from '../lib/serverEvents';
import { displayTalk, pairKey, useGraph } from '../state/graphStore';
import { useMenu } from '../state/menuStore';
import { useStore } from '../state/store';
import { EdgePopover, type EdgePopoverTarget } from './EdgePopover';
import { LinkEdgeView, useReducedMotion, type LinkEdge } from './GraphEdges';
import { Icon } from './Icon';
import { BoardBar } from './BoardPane';
import { InlineName, StatusBubble } from './NodeExtras';
import { Sprite, type SpriteMood } from './Sprite';

interface AgentData extends Record<string, unknown> {
  agentId: string;
  /** Leads at least one agent: shows the fold chevron. */
  leader: boolean;
  folded: boolean;
}
type AgentNodeType = Node<AgentData, 'agent'>;
interface StackData extends Record<string, unknown> {
  leaderId: string;
  members: string[];
}
type StackNodeType = Node<StackData, 'stack'>;
type GraphNode = AgentNodeType | StackNodeType;

/** Connection points of a node, one per side as start (-s) and as end (-t). Lines attach to these; they are invisible. */
function Handles() {
  const props = { isConnectable: false, className: 'gh' } as const;
  return (
    <>
      <Handle id="t-t" type="target" position={Position.Top} {...props} />
      <Handle id="b-t" type="target" position={Position.Bottom} {...props} />
      <Handle id="l-t" type="target" position={Position.Left} {...props} />
      <Handle id="r-t" type="target" position={Position.Right} {...props} />
      <Handle id="t-s" type="source" position={Position.Top} {...props} />
      <Handle id="b-s" type="source" position={Position.Bottom} {...props} />
      <Handle id="l-s" type="source" position={Position.Left} {...props} />
      <Handle id="r-s" type="source" position={Position.Right} {...props} />
    </>
  );
}

const stopAll = {
  onClick: (e: { stopPropagation(): void }) => e.stopPropagation(),
  onMouseDown: (e: { stopPropagation(): void }) => e.stopPropagation(),
  onPointerDown: (e: { stopPropagation(): void }) => e.stopPropagation(),
  onDoubleClick: (e: { stopPropagation(): void }) => e.stopPropagation(),
};

/** The node card from the mockup, as a React Flow custom node. It reads its agent from the store, so live deltas never rebuild the node list. */
function AgentNode({ data }: NodeProps<AgentNodeType>) {
  const id = data.agentId;
  const agent = useStore((s) => s.agents[id]);
  const activity = useStore((s) => s.activity[id]);
  const selected = useStore((s) => s.panel === id);
  const setPanel = useStore((s) => s.setPanel);
  const requests = useStore((s) => s.pendingByAgent[id] ?? 0);
  const waiting = useStore((s) => s.blockingByAgent[id] === true);
  const picked = useMenu((s) => s.selected.includes(id));
  const toggle = useGraph((s) => s.toggleCollapsed);
  const renaming = useMenu((s) => s.renaming === id);
  // The node is narrow: a long activity phrase is cut, and the status line's tooltip has it in full.
  const p = usePresent(agent, activity === undefined ? undefined : clipActivity(activity), waiting);
  if (!agent || !p) return null;
  const busy = p.tone === 'work';
  const paused = p.tone === 'paused';
  const gen = agent.status.generation;
  // What the sprite does (all in place): a red flash on error, a blinking "!" when waiting on the user, a bob while working, a slow breathe otherwise.
  const mood: SpriteMood = p.tone === 'error' ? 'error' : waiting ? 'wait' : busy ? 'work' : 'idle';
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setPanel(id);
    }
  };
  // Clicking is handled by ReactFlow's onNodeClick, which does not fire after a drag.
  return (
    <div
      className={`node${selected ? ' selected' : ''}${picked ? ' picked' : ''}${paused ? ' paused' : ''}${renaming ? ' renaming' : ''}`}
      role="button"
      tabIndex={0}
      data-agent={id}
      aria-label={`${agent.config.name}, ${p.label}${picked ? ', selected' : ''}`}
      aria-pressed={picked || undefined}
      onKeyDown={onKey}
    >
      <Handles />
      <StatusBubble id={id} />
      {requests > 0 && <span className="rq-chip">{requests === 1 ? '1 request' : `${requests} requests`}</span>}
      <div className="n-left">
        <Sprite sprite={agent.config.sprite} size={48} mood={mood} />
        <BoardBar board={agent.status.board} working={busy} />
      </div>
      <div className="n-text">
        <InlineName id={id} className="n-name" />
        <div className="n-meta model" title={agent.config.model}>
          {shortModel(agent.config.model)}
        </div>
        <div className="n-meta row">
          <span>ctx {formatTokens(agent.status.contextTokens)}</span>
          {gen > 1 && (
            <span className="gen" title={`generation ${gen}`}>
              g{gen}
            </span>
          )}
        </div>
        <div className="n-meta" title="Tokens used so far, across all generations">
          used {formatTokens(agent.status.tokensUsedTotal)} tok
        </div>
      </div>
      <div className="n-status" title={[(p.label === 'Working' && activity) || reportsLabel(agent), p.own, p.title].filter(Boolean).join('\n') || undefined}>
        {paused ? <Icon name="pause" className="pause-glyph" /> : <span className={`sdot ${p.tone === 'work' ? 'work' : p.tone === 'error' ? 'err' : ''}`} />}
        <span className={`st${p.tone === 'error' ? ' bad' : ''}`}>{p.label}</span>
        {(p.detail || p.own) && <span className="n-detail">· {[p.detail, p.own].filter(Boolean).join(' · ')}</span>}
      </div>
      {/* Below ~75% zoom the card above is too small to read: this compact form (sprite, name, status dot) replaces it (see graph.css). */}
      <div className="n-compact" aria-hidden="true">
        {paused ? <Icon name="pause" className="pause-glyph" /> : <span className={`sdot ${p.tone === 'work' ? 'work' : p.tone === 'error' ? 'err' : ''}`} />}
        <span className="n-cname">{agent.config.name}</span>
      </div>
      {data.leader && (
        <button
          type="button"
          className={`fold nodrag nopan${data.folded ? ' folded' : ''}`}
          aria-label={data.folded ? `Unfold ${agent.config.name}'s team` : `Fold ${agent.config.name}'s team`}
          aria-expanded={!data.folded}
          title={data.folded ? 'Unfold team' : 'Fold team'}
          {...stopAll}
          onClick={(e) => {
            e.stopPropagation();
            toggle(id);
          }}
        >
          <Icon name="chev" />
        </button>
      )}
    </div>
  );
}

/** A folded team: one stacked card with the head count and how many are working. Click to unfold. */
function StackNode({ data }: NodeProps<StackNodeType>) {
  const toggle = useGraph((s) => s.toggleCollapsed);
  const info = useStore(
    useShallow((st) => {
      let working = 0;
      let errors = 0;
      const sprites: string[] = [];
      for (const m of data.members) {
        const a = st.agents[m];
        if (!a) continue;
        if (a.status.work === 'working' || a.status.work === 'starting') working++;
        if (a.status.work === 'error') errors++;
        if (sprites.length < 4) sprites.push(a.config.sprite);
      }
      return { working, errors, sprites: sprites.join(',') };
    }),
  );
  const n = data.members.length;
  const leaderName = useStore((s) => s.agents[data.leaderId]?.config.name ?? '');
  const count = `${n} ${n === 1 ? 'worker' : 'workers'}`;
  const label = `${count} · ${info.working} working`;
  const unfold = () => toggle(data.leaderId);
  return (
    <div
      className="stack-card"
      role="button"
      tabIndex={0}
      data-stack={data.leaderId}
      aria-label={`${leaderName}'s team: ${label}. Click to show`}
      title="Show this team's agents"
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          unfold();
        }
      }}
    >
      <Handles />
      <div className="stack-sprites">
        {info.sprites.split(',').filter(Boolean).map((s, i) => (
          <Sprite key={i} sprite={s} size={32} mood="idle" />
        ))}
      </div>
      <div className="stack-label">
        <span className={`sdot${info.working > 0 ? ' work' : ''}${info.errors > 0 ? ' err' : ''}`} />
        <span>
          {count}
          {/* the working count drops out of the compact (low zoom) form */}
          <span className="stack-working"> · {info.working} working</span>
        </span>
      </div>
      <div className="stack-hint">Click to show</div>
    </div>
  );
}

const NODE_TYPES = { agent: AgentNode, stack: StackNode };
const EDGE_TYPES = { link: LinkEdgeView };
const MIN_ZOOM = 0.25;
/** Automatic fits never zoom out past this: the compact cards (below) are still readable here, anything smaller is a blur. */
const AUTO_MIN_ZOOM = 0.4;
/** Below this zoom the card's text would be under ~8px, so every card switches to its compact form (sprite, name, status dot at a readable size). */
const COMPACT_ZOOM = 0.75;
const FIT_PAD = 24;
/** Space reserved at the top (New agent + stats) and bottom (zoom controls) of the canvas when fitting. */
const FIT_TOP = 56;
const FIT_BOTTOM = 52;
const TWEEN_MS = 250;
const MINIMAP_W = 120;
const MINIMAP_H = 80;
/** Free canvas narrower than this: the overview map sits above the zoom controls instead of beside them. */
const MINIMAP_BESIDE_MIN = 560;

/** The part of the canvas nothing floats over, as inset from the canvas edges (px) and the canvas width. */
interface Area {
  left: number;
  right: number;
  width: number;
}

/**
 * The part of the canvas nothing floats over, in canvas pixels: the slide-over panel and a floating inbox cover the
 * right or left side. A docked inbox is its own column and does not take canvas space.
 */
/** The CSS properties the panel and the inbox animate when they slide, dock or resize: the end of any of them changes the free area. */
const SLIDE_PROPERTIES: ReadonlySet<string> = new Set(['transform', 'right', 'left', 'top', 'width', 'height']);

function freeArea(wrap: HTMLElement): Box {
  const r = wrap.getBoundingClientRect();
  let left = 0;
  let right = r.width;
  for (const el of document.querySelectorAll<HTMLElement>('.panel.open, .inbox')) {
    const b = el.getBoundingClientRect();
    if (b.width === 0 || b.height === 0) continue;
    // Only what covers the band the graph is fitted into counts: a collapsed inbox is just a header strip at the top.
    if (b.right <= r.left + 1 || b.left >= r.right - 1 || b.bottom <= r.top + FIT_TOP || b.top >= r.bottom - FIT_BOTTOM) continue;
    if (b.left + b.width / 2 > r.left + r.width / 2) right = Math.min(right, b.left - r.left);
    else left = Math.max(left, b.right - r.left);
  }
  return { x: left, y: FIT_TOP, w: Math.max(0, right - left), h: Math.max(0, r.height - FIT_TOP - FIT_BOTTOM) };
}

/** True while some node is (partly) outside the part of the canvas nothing floats over (canvas pixels; the whole canvas until it is measured). */
function useSomeOutside(area: Area | null): boolean {
  return useFlowStore((s) => {
    const [tx, ty, z] = s.transform;
    const left = area?.left ?? 0;
    const right = area ? area.width - area.right : s.width;
    for (const n of s.nodeLookup.values()) {
      const x = n.internals.positionAbsolute.x * z + tx;
      const y = n.internals.positionAbsolute.y * z + ty;
      const w = (n.measured.width ?? NODE_W) * z;
      const h = (n.measured.height ?? NODE_H) * z;
      if (x < left - 1 || y < 0 || x + w > right + 1 || y + h > s.height) return true;
    }
    return false;
  });
}

/** The overview map, only while some agents are out of view. It keeps clear of the open panel, a floating inbox and (in a narrow strip) the zoom controls. */
function Overview({ area }: { area: Area | null }) {
  const outside = useSomeOutside(area);
  if (!outside) return null;
  const narrow = area !== null && area.width - area.left - area.right < MINIMAP_BESIDE_MIN;
  return (
    <MiniMap
      className="rf-minimap"
      style={{ width: MINIMAP_W, height: MINIMAP_H, right: (area?.right ?? 0) + 12, bottom: narrow ? 52 : 12, margin: 0 }}
      position="bottom-right"
      pannable
      zoomable
      ariaLabel="Overview of the agent graph"
      maskColor="rgba(22, 23, 26, 0.72)"
      bgColor="#1e2024"
      nodeColor="#3b3e45"
      nodeStrokeColor="#8a8d93"
      nodeStrokeWidth={2}
      nodeBorderRadius={3}
      maskStrokeColor="#e0a84a"
      maskStrokeWidth={1}
    />
  );
}

function TidyIcon() {
  return (
    <svg className="ico" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="5.5" y="1.5" width="5" height="3.5" rx="1" />
      <rect x="1.5" y="10.5" width="5" height="3.5" rx="1" />
      <rect x="9.5" y="10.5" width="5" height="3.5" rx="1" />
      <path d="M8 5v2.5M4 10.5V7.5h8v3" />
    </svg>
  );
}

/**
 * Keeps two CSS variables on the canvas in step with the zoom, for the compact cards (graph.css): `--iz` (1 / zoom) and the
 * sizes that keep their sprite and name at a readable size on screen. `data-compact` marks the zoom range where they apply.
 */
function ZoomVars() {
  const dom = useFlowStore((s) => s.domNode);
  const zoom = useFlowStore((s) => s.transform[2]);
  useLayoutEffect(() => {
    if (!dom) return;
    const z = Math.max(zoom, 0.05);
    dom.style.setProperty('--iz', (1 / z).toFixed(3));
    // name: 11px on screen, never more than 28px in the card; sprite: grows up to 1.3x so it stays about 26px on screen
    dom.style.setProperty('--nf', `${Math.min(11 / z, 28).toFixed(2)}px`);
    dom.style.setProperty('--sc', Math.min(1.3, Math.max(1, 0.8 / z)).toFixed(3));
    if (zoom < COMPACT_ZOOM) dom.setAttribute('data-compact', '');
    else dom.removeAttribute('data-compact');
  }, [dom, zoom]);
  return null;
}

/**
 * Zoom controls bottom-left, as in the mockup: out, percent (click: 100%), in, fit, tidy up; then the legend. They stay inside the
 * part of the canvas nothing floats over (`area`): the legend is dropped when that strip is too narrow for it.
 */
function ZoomControls({ area, onFit, onTidy }: { area: Area | null; onFit: () => void; onTidy: () => void }) {
  const rf = useReactFlow();
  const zoom = useFlowStore((s) => s.transform[2]);
  const pct = Math.round(zoom * 100);
  return (
    <div className="zoom" style={area ? { left: area.left, right: area.right } : undefined}>
      <div className="zgroup" role="group" aria-label="Zoom and layout">
        <button type="button" data-tip="Zoom out" aria-label="Zoom out" onClick={() => void rf.zoomOut({ duration: 150 })}>
          <Icon name="minus" />
        </button>
        <button type="button" className="pct" data-tip="Reset zoom to 100%" aria-label={`Zoom ${pct}%, reset to 100%`} onClick={() => void rf.zoomTo(1, { duration: 150 })}>
          {pct}%
        </button>
        <button type="button" data-tip="Zoom in" aria-label="Zoom in" onClick={() => void rf.zoomIn({ duration: 150 })}>
          <Icon name="plus" />
        </button>
        <button type="button" data-tip="Fit to screen" aria-label="Fit to screen" onClick={onFit}>
          <Icon name="fit" />
        </button>
        <button type="button" className="tidy" data-tip="Tidy up: reset to the automatic layout" aria-label="Tidy up" onClick={onTidy}>
          <TidyIcon />
        </button>
      </div>
      <div className="legend" aria-hidden="true">
        <span>
          <svg viewBox="0 0 24 8">
            <line x1="0" y1="4" x2="24" y2="4" stroke="#3b3e45" strokeWidth="1.5" />
          </svg>
          reports to
        </span>
        <span>
          <svg viewBox="0 0 24 8">
            <line x1="0" y1="4" x2="24" y2="4" stroke="#e0a84a" strokeWidth="1.5" strokeDasharray="5 4" />
          </svg>
          talking now
        </span>
      </div>
    </div>
  );
}

/** Eases displayed positions toward their targets (Tidy up, folding, a new worker) so the cards glide. Dragging and reduced motion snap. */
function useTween(target: Positions, snap: () => boolean): Positions {
  const [shown, setShown] = useState<Positions>(target);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  useEffect(() => {
    const from = shownRef.current;
    const moving = Object.keys(target).some((id) => from[id] && (from[id]!.x !== target[id]!.x || from[id]!.y !== target[id]!.y));
    if (!moving || snap()) {
      setShown(target);
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / TWEEN_MS);
      const e = 1 - Math.pow(1 - t, 3);
      const next: Positions = {};
      for (const [id, to] of Object.entries(target)) {
        const f = from[id];
        next[id] = f ? { x: f.x + (to.x - f.x) * e, y: f.y + (to.y - f.y) * e } : to;
      }
      setShown(t < 1 ? next : target);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // `snap` only reads refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  return shown;
}

const keyOf = (p: XY | null | undefined): string => (p ? `${Math.round(p.x)},${Math.round(p.y)}` : '');

function Flow({ ids }: { ids: string[] }) {
  const rf = useReactFlow();
  const panel = useStore((s) => s.panel);
  const setPanel = useStore((s) => s.setPanel);
  const showToast = useStore((s) => s.showToast);
  const wrap = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();

  const selected = useMenu((s) => s.selected);
  const pops = useMenu((s) => s.pops);
  const placements = useMenu((s) => s.placements);
  const setSelected = useMenu((s) => s.setSelected);
  const clearSelection = useMenu((s) => s.clearSelection);
  const openMenu = useMenu((s) => s.openMenu);
  const closeMenu = useMenu((s) => s.closeMenu);
  /** True while a shift-drag selection box is being drawn: only then do React Flow's select changes count. */
  const boxing = useRef(false);
  const dragging = useRef(false);

  // ---- what is on the graph: everyone who has not finished ----
  const active = useStore(useShallow((st) => ids.filter((id) => st.agents[id] !== undefined && !st.agents[id]!.finished)));
  const reportsTo = useStore(useShallow((st) => active.map((id) => st.agents[id]!.config.reportsTo ?? null)));
  const serverPos = useStore(useShallow((st) => active.map((id) => keyOf(st.agents[id]!.config.position))));

  const collapsedList = useGraph((s) => s.collapsed);
  const collapsed = useMemo(() => new Set(collapsedList), [collapsedList]);
  useEffect(() => {
    useGraph.getState().prune(new Set(active));
  }, [active]);

  const layout = useMemo(() => layoutTree(active.map((id, i) => ({ id, reportsTo: reportsTo[i] ?? null })), collapsed), [active, reportsTo, collapsed]);

  // Positions the user placed: what the server remembers, with this window's own drags on top until the server confirms them.
  const [local, setLocal] = useState<Record<string, XY | null>>({});
  const serverKeys = useMemo(() => Object.fromEntries(active.map((id, i) => [id, serverPos[i] ?? ''])), [active, serverPos]);
  useEffect(() => {
    setLocal((cur) => {
      let changed = false;
      const next = { ...cur };
      for (const [id, v] of Object.entries(cur)) {
        if (dragging.current) break;
        if (serverKeys[id] === undefined || serverKeys[id] === keyOf(v)) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : cur;
    });
  }, [serverKeys]);
  const saved = useMemo(() => {
    const out: Record<string, XY | null> = {};
    active.forEach((id, i) => {
      const k = serverPos[i];
      if (k) {
        const [x, y] = k.split(',').map(Number);
        out[id] = { x: x!, y: y! };
      }
    });
    for (const [id, v] of Object.entries(local)) out[id] = v;
    return out;
  }, [active, serverPos, local]);

  const target = useMemo(() => resolvePositions(layout, saved), [layout, saved]);
  const posRef = useRef<Positions>(target);
  posRef.current = target;
  const shown = useTween(target, () => dragging.current || reduced);

  const nodes = useMemo<GraphNode[]>(() => {
    const out: GraphNode[] = [];
    for (const id of Object.keys(target)) {
      const position = shown[id] ?? target[id]!;
      if (isStackId(id)) {
        out.push({
          id,
          type: 'stack',
          position,
          data: { leaderId: leaderOfStack(id), members: layout.stacks[id] ?? [] },
          width: NODE_W,
          height: NODE_H,
          draggable: false,
          selectable: false,
          focusable: false,
        });
      } else {
        out.push({
          id,
          type: 'agent',
          position,
          data: { agentId: id, leader: layout.leaders.includes(id), folded: collapsed.has(id) },
          width: NODE_W,
          height: NODE_H,
          draggable: true,
          selectable: true,
          selected: selected.includes(id),
          // A node with an answer bubble sits above its neighbours so the bubble is not covered.
          zIndex: pops[id] ? 1000 : undefined,
          focusable: false,
        });
      }
    }
    return out;
  }, [target, shown, layout, collapsed, selected, pops]);

  // ---- lines: reports-to curves, and temporary amber ones while unlinked agents talk ----
  const talk = useGraph((s) => s.talk);
  const edges = useMemo<LinkEdge[]>(() => {
    const onScreen = displayTalk(talk, layout.shownBy);
    const out: LinkEdge[] = [];
    const linked = new Set<string>();
    for (const l of layout.links) {
      const key = pairKey(l.from, l.to);
      linked.add(key);
      out.push({
        id: `r:${l.from}>${l.to}`,
        type: 'link',
        source: l.from,
        target: l.to,
        sourceHandle: 'b-s',
        targetHandle: 't-t',
        focusable: false,
        data: { kind: 'reports', pair: isStackId(l.to) ? null : [l.from, l.to], talk: onScreen[key], from: l.from },
      });
    }
    for (const [key, t] of Object.entries(onScreen)) {
      if (linked.has(key)) continue;
      const [a, b] = key.split('|') as [string, string];
      const pa = shown[a] ?? target[a];
      const pb = shown[b] ?? target[b];
      if (!pa || !pb) continue;
      // Join the facing sides, or arc around a card that is in the way.
      const others = Object.entries(target)
        .filter(([id]) => id !== a && id !== b)
        .map(([id, p]) => shown[id] ?? p);
      const route = routeBetween(pa, pb, others);
      const first = route.swap ? b : a;
      const second = route.swap ? a : b;
      out.push({
        id: `t:${key}`,
        type: 'link',
        source: first,
        target: second,
        sourceHandle: `${route.from}-s`,
        targetHandle: `${route.to}-t`,
        focusable: false,
        data: { kind: 'temp', pair: isStackId(a) || isStackId(b) ? null : [a, b], talk: t, from: first },
      });
    }
    return out;
  }, [layout, talk, shown, target]);

  // ---- messages between agents drive the talking lines ----
  useEffect(() => {
    const off = onServerMessage((m) => {
      if (m.type !== 'agent.message') return;
      const agents = useStore.getState().agents;
      if (agents[m.message.from] && agents[m.message.to]) useGraph.getState().message(m.message);
    });
    const tick = setInterval(() => useGraph.getState().sweep(), 500);
    return () => {
      off();
      clearInterval(tick);
    };
  }, []);

  // ---- clicking a line lists what the two agents said ----
  const [popover, setPopover] = useState<EdgePopoverTarget | null>(null);
  const closePopover = useCallback(() => setPopover(null), []);
  const onEdgeClick = useCallback(
    (e: ReactMouseEvent, edge: { data?: Record<string, unknown> }) => {
      closeMenu();
      const pair = (edge.data as LinkEdge['data'] | undefined)?.pair;
      if (!pair) return;
      // The popover opens beside the click, inside the part of the canvas nothing floats over, and keeps off the cards.
      const el = wrap.current;
      const origin = el?.getBoundingClientRect();
      const free = el ? freeArea(el) : null;
      const bounds: Box = origin && free ? { x: origin.left + free.x, y: origin.top, w: free.w, h: origin.height } : { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
      const avoid = [...document.querySelectorAll('.rf-wrap .react-flow__node')].map((n) => {
        const r = n.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      });
      setPopover({ a: pair[0], b: pair[1], x: e.clientX, y: e.clientY, bounds, avoid });
    },
    [closeMenu],
  );

  // ---- dragging saves a position; Tidy up forgets them all ----
  const onNodesChange = useCallback(
    (changes: NodeChange<GraphNode>[]) => {
      const moved = changes.filter((c): c is Extract<NodeChange<GraphNode>, { type: 'position' }> => c.type === 'position' && c.position !== undefined && !isStackId(c.id));
      if (moved.length > 0) {
        setLocal((prev) => {
          const next = { ...prev };
          for (const c of moved) next[c.id] = c.position!;
          return next;
        });
      }
      // Selection is ours (shift-click, Escape, menus); React Flow only contributes the box.
      if (boxing.current) {
        const picks = changes.filter((c): c is Extract<NodeChange<GraphNode>, { type: 'select' }> => c.type === 'select');
        if (picks.length > 0) {
          const next = new Set(useMenu.getState().selected);
          for (const c of picks) {
            if (c.selected) next.add(c.id);
            else next.delete(c.id);
          }
          setSelected([...next]);
        }
      }
    },
    [setSelected],
  );

  const onNodeDragStart = useCallback(() => {
    dragging.current = true;
    setPopover(null);
  }, []);
  const onNodeDragStop = useCallback(
    (_e: unknown, _node: Node, dragged: Node[]) => {
      dragging.current = false;
      const done = dragged.filter((n) => !isStackId(n.id));
      setLocal((prev) => {
        const next = { ...prev };
        for (const n of done) next[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
        return next;
      });
      for (const n of done) {
        const position = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
        savePosition(n.id, position).then(
          (res) => useStore.getState().handleMessage({ type: 'agent.updated', agent: res.agent }),
          (err: unknown) => {
            setLocal((prev) => {
              const next = { ...prev };
              delete next[n.id];
              return next;
            });
            showToast(`Could not save the position: ${err instanceof Error ? err.message : 'unknown error'}`);
          },
        );
      }
    },
    [showToast],
  );

  // ---- fitting the agents into the part of the canvas nobody floats over ----
  const [area, setArea] = useState<Area | null>(null);
  const panelRef = useRef(panel);
  panelRef.current = panel;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  /**
   * 'all' (the Fit button, Fit view in the menu): everyone, however small that gets.
   * 'auto' (first load, the panel or inbox moving, a fold, tidy up): everyone at a size the compact cards can show; when that is
   * not possible, the open agent's whole team (else its card in the middle), and the overview map shows the rest.
   */
  const fitToFree = useCallback(
    (duration: number, mode: 'all' | 'auto' = 'auto') => {
      const el = wrap.current;
      if (!el) return;
      const free = freeArea(el);
      const width = el.getBoundingClientRect().width;
      setArea((cur) => {
        const next = { left: free.x, right: Math.max(0, width - (free.x + free.w)), width };
        return cur && cur.left === next.left && cur.right === next.right && cur.width === next.width ? cur : next;
      });
      const at = posRef.current;
      const boxes = Object.values(at).map((p) => ({ x: p.x, y: p.y, w: NODE_W, h: NODE_H }));
      let focus: Box[] | undefined;
      const open = panelRef.current;
      if (mode === 'auto' && open && layoutRef.current.shownBy[open] !== undefined) {
        // the open agent's card first, then the rest of its team
        const mine = layoutRef.current.shownBy[open]!;
        focus = [mine, ...teamOf(layoutRef.current, open).filter((id) => id !== mine)].filter((id) => at[id] !== undefined).map((id) => ({ x: at[id]!.x, y: at[id]!.y, w: NODE_W, h: NODE_H }));
      }
      const t = fitTransform(boxes, free, { minZoom: mode === 'all' ? MIN_ZOOM : AUTO_MIN_ZOOM, maxZoom: 1, pad: FIT_PAD, focus, focusMaxZoom: COMPACT_ZOOM });
      if (t) void rf.setViewport({ x: t.x, y: t.y, zoom: t.zoom }, { duration: reduced ? 0 : duration });
    },
    [rf, reduced],
  );

  const tidy = useCallback(() => {
    setLocal(Object.fromEntries(active.map((id) => [id, null])));
    // After the cards have started to glide to their places, fit the view to them.
    setTimeout(() => fitToFree(TWEEN_MS), 30);
    resetPositions().then(
      () => void useStore.getState().boot(),
      (err: unknown) => showToast(`Could not tidy up: ${err instanceof Error ? err.message : 'unknown error'}`),
    );
  }, [active, fitToFree, showToast]);

  // First load: fit at once. Then again whenever the free area changes (panel opens, closes or is resized; the inbox docks, floats, moves, resizes)
  // and when the window resizes. Switching from one agent to another keeps the view.
  const prefs = useLayoutPrefs();
  const inboxPos = useStore((s) => s.inboxPos);
  const inboxCollapsed = useStore((s) => s.inboxCollapsed);
  const panelOpen = panel !== null;
  const areaKey = `${panelOpen}|${prefs.panelW}|${prefs.inboxW}|${prefs.inboxH}|${inboxPos.side}|${inboxPos.top}|${inboxCollapsed}`;
  const firstFit = useRef(true);
  useEffect(() => {
    if (firstFit.current) {
      firstFit.current = false;
      fitToFree(0);
      // A panel restored from the address bar is still sliding in: measure again once it has settled.
      if (panelOpen) setTimeout(() => fitToFree(180), 340);
      return;
    }
    const t = setTimeout(() => fitToFree(220), 340);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areaKey]);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      clearTimeout(t);
      t = setTimeout(() => fitToFree(150), 160);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      clearTimeout(t);
    };
  }, [fitToFree]);

  // The first agents arrive after the page has mounted (the snapshot comes over the websocket): the first-load fit above had nothing
  // to fit, so fit once they have their places, and once more when a panel restored from the address bar has finished sliding in.
  const hadNodes = useRef(active.length > 0);
  useEffect(() => {
    if (hadNodes.current || active.length === 0) return;
    hadNodes.current = true;
    const t1 = setTimeout(() => fitToFree(0), 60);
    const t2 = setTimeout(() => fitToFree(180), 400);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [active, fitToFree]);

  // The panel and the inbox slide: the delays above guess when they have settled, and guess wrong on a slow or busy page. When either
  // one finishes a slide, the free area is final: fit to it.
  useEffect(() => {
    const onEnd = (e: TransitionEvent) => {
      const el = e.target as Element | null;
      if (el?.matches?.('.panel, .inbox') && SLIDE_PROPERTIES.has(e.propertyName)) fitToFree(180);
    };
    document.addEventListener('transitionend', onEnd, true);
    return () => document.removeEventListener('transitionend', onEnd, true);
  }, [fitToFree]);

  // A new agent that lands out of view brings everyone back into view.
  const seen = useRef(new Set(active));
  useEffect(() => {
    const fresh = active.filter((id) => !seen.current.has(id));
    seen.current = new Set(active);
    if (fresh.length === 0 || !wrap.current) return;
    const free = freeArea(wrap.current);
    const { x, y, zoom } = rf.getViewport();
    const outside = fresh.some((id) => {
      const p = posRef.current[id];
      if (!p) return false;
      return p.x * zoom + x < free.x || p.y * zoom + y < free.y || (p.x + NODE_W) * zoom + x > free.x + free.w || (p.y + NODE_H) * zoom + y > free.y + free.h;
    });
    if (outside) setTimeout(() => fitToFree(220), 60);
  }, [active, rf, fitToFree]);

  // Folding or unfolding a team changes the shape of the graph: fit the view to the new one.
  const foldKey = collapsedList.join('|');
  const firstFold = useRef(true);
  useEffect(() => {
    if (firstFold.current) {
      firstFold.current = false;
      return;
    }
    const t = setTimeout(() => fitToFree(TWEEN_MS), 30);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [foldKey]);

  // The canvas menu's Fit view needs the graph's own coordinates.
  const setGraphApi = useMenu((s) => s.setGraphApi);
  useEffect(() => {
    setGraphApi({ fitView: () => fitToFree(220, 'all') });
    return () => setGraphApi(null);
  }, [fitToFree, setGraphApi]);

  // A copy ("Duplicate") lands in the tree like any other agent; nothing to place by hand.
  useEffect(() => {
    for (const newId of Object.keys(placements)) if (active.includes(newId)) useMenu.getState().consumePlacement(newId);
  }, [placements, active]);

  const onNodeClick = useCallback(
    (e: ReactMouseEvent, node: Node) => {
      closeMenu();
      if (node.type === 'stack') {
        useGraph.getState().toggleCollapsed(leaderOfStack(node.id));
        return;
      }
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        window.getSelection()?.removeAllRanges(); // shift-click would otherwise also select page text
        useMenu.getState().toggleSelected(node.id);
        return;
      }
      clearSelection();
      setPanel(node.id);
    },
    [clearSelection, closeMenu, setPanel],
  );

  const onNodeContextMenu = useCallback(
    (e: ReactMouseEvent, node: Node) => {
      e.preventDefault();
      if (node.type === 'stack') return;
      const sel = useMenu.getState().selected;
      if (sel.length > 1 && sel.includes(node.id)) openMenu({ kind: 'batch', ids: sel, x: e.clientX, y: e.clientY });
      else {
        clearSelection();
        openMenu({ kind: 'agent', agentId: node.id, source: 'node', x: e.clientX, y: e.clientY });
      }
    },
    [clearSelection, openMenu],
  );

  const onSelectionContextMenu = useCallback(
    (e: ReactMouseEvent, picked: Node[]) => {
      e.preventDefault();
      openMenu({ kind: 'batch', ids: picked.map((n) => n.id), x: e.clientX, y: e.clientY });
    },
    [openMenu],
  );

  const onPaneContextMenu = useCallback(
    (e: ReactMouseEvent | MouseEvent) => {
      e.preventDefault();
      openMenu({ kind: 'canvas', x: e.clientX, y: e.clientY });
    },
    [openMenu],
  );

  // Double-click on empty graph space closes the side panel (the agent's tab stays).
  // React Flow has no pane double-click event; nodes, lines, the zoom controls and menus are excluded by their elements.
  const onWrapDoubleClick = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      const el = e.target as Element | null;
      if (!el || !el.closest('.react-flow__pane') || el.closest('.react-flow__node, .react-flow__edge, .react-flow__nodesselection, .react-flow__minimap, .zoom')) return;
      if (useStore.getState().panel !== null) setPanel(null);
    },
    [setPanel],
  );

  return (
    <div className="rf-wrap" ref={wrap} onDoubleClick={onWrapDoubleClick}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onNodesChange={onNodesChange}
        onNodeClick={onNodeClick}
        onEdgeClick={onEdgeClick}
        onNodeContextMenu={onNodeContextMenu}
        onSelectionContextMenu={onSelectionContextMenu}
        onPaneContextMenu={onPaneContextMenu}
        onPaneClick={() => {
          closeMenu();
          clearSelection();
        }}
        onSelectionStart={() => {
          window.getSelection()?.removeAllRanges();
          boxing.current = true;
        }}
        onSelectionEnd={() => {
          // The last select changes arrive with the mouse-up; stop listening a moment later.
          setTimeout(() => {
            boxing.current = false;
          }, 50);
        }}
        onNodeDragStart={onNodeDragStart}
        onNodeDragStop={onNodeDragStop}
        minZoom={MIN_ZOOM}
        maxZoom={2}
        // Navigation: drag empty canvas to pan; two-finger swipe (wheel) pans; pinch / Ctrl+wheel zooms; touch works.
        panOnDrag
        panOnScroll
        zoomOnScroll={false}
        zoomOnPinch
        zoomOnDoubleClick={false}
        preventScrolling
        nodeDragThreshold={4}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        // Shift-drag draws a selection box (React Flow); shift-click toggles one node (onNodeClick).
        elementsSelectable
        selectionKeyCode="Shift"
        selectNodesOnDrag={false}
        multiSelectionKeyCode={null}
        deleteKeyCode={null}
        proOptions={{ hideAttribution: true }}
        aria-label="Agent graph"
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={2} color="#23262b" />
        <ZoomVars />
        <Overview area={area} />
      </ReactFlow>
      <ZoomControls area={area} onFit={() => fitToFree(220, 'all')} onTidy={tidy} />
      {popover && <EdgePopover key={`${popover.a}|${popover.b}`} target={popover} onClose={closePopover} />}
    </div>
  );
}

export function GraphCanvas({ ids }: { ids: string[] }) {
  return (
    <ReactFlowProvider>
      <Flow ids={ids} />
    </ReactFlowProvider>
  );
}
