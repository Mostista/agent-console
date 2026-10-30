import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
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
import { NODE_H, NODE_W, layoutPositions, loadPositions, savePositions, type Positions } from '../lib/graphLayout';
import { useStore } from '../state/store';
import { Icon } from './Icon';
import { MilestoneBar } from './MilestonesPane';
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
  if (!agent) return null;
  const p = present(agent, activity, waiting);
  const busy = isBusy(agent.status.state);
  const gen = agent.status.generation;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setPanel(id);
    }
  };
  // Clicking is handled by ReactFlow's onNodeClick, which does not fire after a drag.
  return (
    <div className={`node${selected ? ' selected' : ''}`} role="button" tabIndex={0} data-agent={id} aria-label={`${agent.config.name}, ${p.label}`} onKeyDown={onKey}>
      {requests > 0 && <span className="rq-chip">{requests === 1 ? '1 request' : `${requests} requests`}</span>}
      <div className="n-left">
        <Sprite sprite={agent.config.sprite} size={48} working={busy} idle={!busy} bang={waiting} />
        <MilestoneBar milestones={agent.status.milestones} working={busy} />
      </div>
      <div className="n-text">
        <div className="n-name">{agent.config.name}</div>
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
        <span className={`sdot ${waiting ? 'wait' : p.tone === 'work' ? 'work' : p.tone === 'error' ? 'err' : ''}`} />
        <span className={`st${waiting ? ' wait' : p.tone === 'error' ? ' bad' : ''}`}>{p.label}</span>
        {p.detail && <span className="n-detail">· {p.detail}</span>}
      </div>
    </div>
  );
}

const NODE_TYPES = { agent: AgentNode };
const FIT = { padding: 0.35, maxZoom: 1, duration: 220 } as const;
/** The slide-over is 520px wide and sits over the 340px inbox, so it covers only this much of the canvas. */
const PANEL_OVER_CANVAS = 520 - 340;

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

  const nodes = useMemo<AgentNodeType[]>(() => {
    const laid = layoutPositions(ids, manual);
    return ids.map((id) => ({
      id,
      type: 'agent',
      position: laid[id]!,
      data: { agentId: id },
      width: NODE_W,
      height: NODE_H,
      draggable: true,
      selectable: false,
      focusable: false,
    }));
  }, [ids, manual]);

  const onNodesChange = useCallback((changes: NodeChange<AgentNodeType>[]) => {
    const moved = changes.filter((c): c is Extract<NodeChange<AgentNodeType>, { type: 'position' }> => c.type === 'position' && c.position !== undefined);
    if (moved.length === 0) return;
    setManual((prev) => {
      const next = { ...prev };
      for (const c of moved) next[c.id] = c.position!;
      return next;
    });
  }, []);

  // Remember a manual placement once the drag ends (not on every mouse move).
  const onNodeDragStop = useCallback(() => savePositions(manualRef.current), []);

  // Opening the slide-over covers the inbox and the right edge of the canvas: slide the view left so the chosen card stays visible.
  useEffect(() => {
    if (!panel || !wrap.current) return;
    const node = rf.getNode(panel);
    if (!node) return;
    const { x, y, zoom } = rf.getViewport();
    const visibleW = wrap.current.clientWidth - PANEL_OVER_CANVAS;
    if (visibleW < NODE_W) return;
    const right = (node.position.x + NODE_W) * zoom + x;
    const left = node.position.x * zoom + x;
    const margin = 32;
    if (right > visibleW - margin) void rf.setViewport({ x: x - (right - (visibleW - margin)), y, zoom }, { duration: 220 });
    else if (left < margin) void rf.setViewport({ x: x + (margin - left), y, zoom }, { duration: 220 });
  }, [panel, rf]);

  return (
    <div className="rf-wrap" ref={wrap}>
      <ReactFlow
        nodes={nodes}
        edges={[]}
        nodeTypes={NODE_TYPES}
        onNodesChange={onNodesChange}
        onNodeClick={(_, node) => setPanel(node.id)}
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
        elementsSelectable={false}
        selectionKeyCode={null}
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
