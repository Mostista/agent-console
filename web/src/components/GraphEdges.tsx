import { useEffect, useRef, useState } from 'react';
import { getBezierPath, Position, type Edge, type EdgeProps } from '@xyflow/react';
import { useGraph, type EdgeTalk } from '../state/graphStore';

export interface LinkData extends Record<string, unknown> {
  /** 'reports': the permanent reports-to line. 'temp': a curved line that exists only while two unlinked agents talk. */
  kind: 'reports' | 'temp';
  /** The two agents whose messages this line shows (clicking it lists them). Null: not a pair of agents (a collapsed team's stack). */
  pair: [string, string] | null;
  /** The line's talk right now (amber, flowing, travelling dots), if the two ends are talking. */
  talk: EdgeTalk | undefined;
  /** The node the line starts from, to tell which way a message flows. */
  from: string;
}

export type LinkEdge = Edge<LinkData, 'link'>;

/** True when the user asked the system for less motion. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

const DOT_MS = 1100;

/** A small amber dot that travels along the line once (a message on its way), then removes itself. */
function TravelDot({ path, reverse, onDone }: { path: SVGPathElement | null; reverse: boolean; onDone: () => void }) {
  const dot = useRef<SVGCircleElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const el = dot.current;
    if (!path || !el) {
      done.current();
      return;
    }
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / DOT_MS);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      try {
        const p = path.getPointAtLength((reverse ? 1 - eased : eased) * path.getTotalLength());
        el.setAttribute('cx', String(p.x));
        el.setAttribute('cy', String(p.y));
        el.style.visibility = 'visible';
      } catch {
        /* the path is gone */
      }
      if (t < 1) raf = requestAnimationFrame(tick);
      else done.current();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [path, reverse]);
  return <circle ref={dot} className="gdot" r={3.5} style={{ visibility: 'hidden' }} />;
}

/** The graph's one edge type: a smooth curve; amber with flowing dashes and travelling dots while its two agents talk. */
export function LinkEdgeView({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }: EdgeProps<LinkEdge>) {
  const kind = data?.kind ?? 'reports';
  // Both ends on the same side (cards in one row or column, or an arc around cards in the way): a U under, over or beside them.
  // Otherwise a smooth S-curve.
  let d: string;
  if (sourcePosition === targetPosition && (sourcePosition === Position.Bottom || sourcePosition === Position.Top)) {
    const depth = (46 + Math.abs(targetX - sourceX) * 0.1) * 1.33 * (sourcePosition === Position.Bottom ? 1 : -1);
    d = `M${sourceX},${sourceY} C${sourceX},${sourceY + depth} ${targetX},${targetY + depth} ${targetX},${targetY}`;
  } else if (sourcePosition === targetPosition && (sourcePosition === Position.Right || sourcePosition === Position.Left)) {
    const depth = (46 + Math.abs(targetY - sourceY) * 0.1) * 1.33 * (sourcePosition === Position.Right ? 1 : -1);
    d = `M${sourceX},${sourceY} C${sourceX + depth},${sourceY} ${targetX + depth},${targetY} ${targetX},${targetY}`;
  } else {
    [d] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, curvature: kind === 'temp' ? 0.55 : 0.3 });
  }
  const talk = data?.talk;
  const pulseDone = useGraph((s) => s.pulseDone);
  const reduced = useReducedMotion();
  const [path, setPath] = useState<SVGPathElement | null>(null);
  const from = data?.from ?? '';
  const reverse = talk ? talk.from !== from : false;
  const cls = ['gedge', kind, talk ? 'talking' : '', talk && !talk.live ? 'fading' : '', reverse ? 'rev' : ''].filter(Boolean).join(' ');
  return (
    <g className={cls}>
      {kind === 'reports' && <path className="gline" d={d} />}
      {talk && <path ref={setPath} className="gtalk" d={d} />}
      <path className="ghit" d={d} />
      <circle className="gend" cx={sourceX} cy={sourceY} r={2.5} />
      <circle className="gend" cx={targetX} cy={targetY} r={2.5} />
      {talk && !reduced && path && talk.pulses.map((p) => <TravelDot key={p.id} path={path} reverse={p.from !== from} onDone={() => pulseDone(p.talkKey, p.id)} />)}
    </g>
  );
}
