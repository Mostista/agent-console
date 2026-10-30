import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore as useFlowStore,
  type Node,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { isBusy, present } from '../lib/agentView';
import { formatTokens, shortModel } from '../lib/format';
import { hasBlockingPending } from '../lib/inbox';
import { effectivePanelWidth, useLayoutPrefs } from '../lib/layoutPrefs';
import { NODE_H, NODE_W, freeSpotNextTo, layoutPositions, loadPositions, savePositions, type Positions } from '../lib/graphLayout';
import { useMenu } from '../state/menuStore';
import { useStore } from '../state/store';
import { Icon } from './Icon';
import { MilestoneBar } from './MilestonesPane';
import { InlineName, StatusBubble } from './NodeExtras';
import { Sprite } from './Sprite';

type AgentNodeType = Node<{ agentId: string }, 'agent'>;

/** The node card from the mockup, as a React Flow custom node. It reads its agent from the store, so live deltas never rebuild the node list. */
function AgentNode({ data }: NodeProps<AgentNodeType>) {
  const id = data.agentId;
  const agent = useStore((s) => s.agents[id]);
  const activity = useStore((s) => s.activity[id]);
  const selected = useStore((s) => s.panel === id);
  const setPanel = useStore((s) => s.setPanel);
  const requests = useStore((s) => Object.values(s.inbox).filter((i) => i.agentId === id && i.status === 'pending').length);
  const waiting = useStore((s) => hasBlockingPending(Object.values(s.inbox), id));
  const picked = useMenu((s) => s.selected.includes(id));
  if (!agent) return null;
  const p = present(agent, activity, waiting);
  const busy = isBusy(agent.status.state);
  const paused = p.tone === 'paused';
  const gen = agent.status.generation;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setPanel(id);
    }
  };
  // Clicking is handled by ReactFlow's onNodeClick, which does not fire after a drag.
  return (
    <div
      className={`node${selected ? ' selected' : ''}${picked ? ' picked' : ''}${paused ? ' paused' : ''}`}
      role="button"
      tabIndex={0}
      data-agent={id}
      aria-label={`${agent.config.name}, ${p.label}${picked ? ', selected' : ''}`}
      aria-pressed={picked || undefined}
      onKeyDown={onKey}
    >
      <StatusBubble id={id} />
      {requests > 0 && <span className="rq-chip">{requests === 1 ? '1 request' : `${requests} requests`}</span>}
      <div className="n-left">
        <Sprite sprite={agent.config.sprite} size={48} working={busy} idle={!busy} bang={waiting} />
        <MilestoneBar milestones={agent.status.milestones} working={busy} />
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
      <div className="n-status">
        {paused ? <Icon name="pause" className="pause-glyph" /> : <span className={`sdot ${p.tone === 'work' ? 'work' : p.tone === 'error' ? 'err' : ''}`} />}
        <span className={`st${p.tone === 'error' ? ' bad' : ''}`}>{p.label}</span>
        {p.detail && <span className="n-detail">· {p.detail}</span>}
      </div>
    </div>
  );
}

const NODE_TYPES = { agent: AgentNode };
const FIT = { padding: 0.35, maxZoom: 1, duration: 220 } as const;
/** The slide-over sits over the 340px inbox, so it covers only its width minus that much of the canvas. */
const INBOX_W = 340;

/** Zoom controls bottom-left, as in the mockup: out, percent (click: 100%), in, fit. */
function ZoomControls() {
  const rf = useReactFlow();
  const zoom = useFlowStore((s) => s.transform[2]);
  return (
    <div className="zoom">
      <div className="zgroup" role="group" aria-label="Zoom">
        <button type="button" title="Zoom out" aria-label="Zoom out" onClick={() => void rf.zoomOut({ duration: 150 })}>
          <Icon name="minus" />
        </button>
        <button type="button" className="pct" title="Reset zoom to 100%" onClick={() => void rf.zoomTo(1, { duration: 150 })}>
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" title="Zoom in" aria-label="Zoom in" onClick={() => void rf.zoomIn({ duration: 150 })}>
          <Icon name="plus" />
        </button>
        <button type="button" title="Fit to screen" aria-label="Fit to screen" onClick={() => void rf.fitView(FIT)}>
          <Icon name="fit" />
        </button>
      </div>
    </div>
  );
}

function Flow({ ids }: { ids: string[] }) {
  const rf = useReactFlow();
  const panel = useStore((s) => s.panel);
  const setPanel = useStore((s) => s.setPanel);
  const wrap = useRef<HTMLDivElement>(null);
  // Positions the user placed by dragging; everything else sits in the tidy grid.
  const [manual, setManual] = useState<Positions>(() => loadPositions());
  const manualRef = useRef(manual);
  manualRef.current = manual;

  const selected = useMenu((s) => s.selected);
  const pops = useMenu((s) => s.pops);
  const placements = useMenu((s) => s.placements);
  const setSelected = useMenu((s) => s.setSelected);
  const clearSelection = useMenu((s) => s.clearSelection);
  const openMenu = useMenu((s) => s.openMenu);
  const closeMenu = useMenu((s) => s.closeMenu);
  /** True while a shift-drag selection box is being drawn: only then do React Flow's select changes count. */
  const boxing = useRef(false);

  const laidRef = useRef<Positions>({});
  const nodes = useMemo<AgentNodeType[]>(() => {
    const laid = layoutPositions(ids, manual);
    laidRef.current = laid;
    return ids.map((id) => ({
      id,
      type: 'agent',
      position: laid[id]!,
      data: { agentId: id },
      width: NODE_W,
      height: NODE_H,
      draggable: true,
      selectable: true,
      selected: selected.includes(id),
      // A node with an answer bubble sits above its neighbours so the bubble is not covered.
      zIndex: pops[id] ? 1000 : undefined,
      focusable: false,
    }));
  }, [ids, manual, selected, pops]);

  const onNodesChange = useCallback(
    (changes: NodeChange<AgentNodeType>[]) => {
      const moved = changes.filter((c): c is Extract<NodeChange<AgentNodeType>, { type: 'position' }> => c.type === 'position' && c.position !== undefined);
      if (moved.length > 0) {
        setManual((prev) => {
          const next = { ...prev };
          for (const c of moved) next[c.id] = c.position!;
          return next;
        });
      }
      // Selection is ours (shift-click, Escape, menus); React Flow only contributes the box.
      if (boxing.current) {
        const picks = changes.filter((c): c is Extract<NodeChange<AgentNodeType>, { type: 'select' }> => c.type === 'select');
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

  // The canvas menu's Fit view, and "place a copy next to the original", need the graph's own coordinates.
  const setGraphApi = useMenu((s) => s.setGraphApi);
  useEffect(() => {
    setGraphApi({ fitView: () => void rf.fitView(FIT), positionOf: (id) => laidRef.current[id] });
    return () => setGraphApi(null);
  }, [rf, setGraphApi]);

  useEffect(() => {
    for (const [newId, origId] of Object.entries(placements)) {
      if (!ids.includes(newId)) continue;
      const laid = layoutPositions(ids, manualRef.current);
      const origin = laid[origId];
      if (origin) {
        const spot = freeSpotNextTo(
          origin,
          ids.filter((i) => i !== newId).map((i) => laid[i]!),
        );
        const next = { ...manualRef.current, [newId]: spot };
        setManual(next);
        savePositions(next);
      }
      useMenu.getState().consumePlacement(newId);
    }
  }, [placements, ids]);

  const onNodeClick = useCallback(
    (e: ReactMouseEvent, node: Node) => {
      closeMenu();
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

  // Remember a manual placement once the drag ends (not on every mouse move).
  const onNodeDragStop = useCallback(() => savePositions(manualRef.current), []);

  // Opening the slide-over covers the inbox and the right edge of the canvas: slide the view left so the chosen card stays visible.
  const reveal = useCallback(() => {
    if (!panel || !wrap.current) return;
    const node = rf.getNode(panel);
    if (!node) return;
    const { x, y, zoom } = rf.getViewport();
    // The panel's width is the user's (resizable); it covers the inbox first, then this much of the canvas.
    const visibleW = wrap.current.clientWidth - Math.max(0, effectivePanelWidth() - INBOX_W);
    if (visibleW < NODE_W) return;
    const right = (node.position.x + NODE_W) * zoom + x;
    const left = node.position.x * zoom + x;
    const margin = 32;
    if (right > visibleW - margin) void rf.setViewport({ x: x - (right - (visibleW - margin)), y, zoom }, { duration: 220 });
    else if (left < margin) void rf.setViewport({ x: x + (margin - left), y, zoom }, { duration: 220 });
  }, [panel, rf]);
  useEffect(reveal, [reveal]);
  // After the user resizes the panel, check again once the dragging settles.
  const panelPref = useLayoutPrefs().panelW;
  useEffect(() => {
    const t = setTimeout(reveal, 150);
    return () => clearTimeout(t);
  }, [panelPref, reveal]);

  // Double-click on empty graph space closes the side panel (the agent's tab stays) and shows the whole graph.
  // React Flow has no pane double-click event; nodes, the zoom controls and menus are excluded by their elements.
  const onWrapDoubleClick = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      const el = e.target as Element | null;
      if (!el || !el.closest('.react-flow__pane') || el.closest('.react-flow__node, .react-flow__nodesselection, .zoom')) return;
      if (useStore.getState().panel !== null) setPanel(null);
    },
    [setPanel],
  );

  return (
    <div className="rf-wrap" ref={wrap} onDoubleClick={onWrapDoubleClick}>
      <ReactFlow
        nodes={nodes}
        edges={[]}
        nodeTypes={NODE_TYPES}
        onNodesChange={onNodesChange}
        onNodeClick={onNodeClick}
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
        onNodeDragStop={onNodeDragStop}
        fitView
        fitViewOptions={{ padding: FIT.padding, maxZoom: FIT.maxZoom }}
        minZoom={0.25}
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
      </ReactFlow>
      <ZoomControls />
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
