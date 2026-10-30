import { spriteUrl } from '../lib/models';

/**
 * What a sprite is doing, as the graph shows it. Every animation is in place (no movement across the graph):
 * - work: a small bob
 * - wait: the agent waits on the user; a gentle amber "!" blinks above its head (48px only)
 * - idle: dimmed, a very slow breathe
 * - error: a brief red flash, then still
 * - done: greyed out, still (the Completed shelf)
 */
export type SpriteMood = 'work' | 'wait' | 'idle' | 'error' | 'done';

interface SpriteProps {
  sprite: string;
  size: 16 | 32 | 48;
  /** The graph's mood classes. When set, `working`, `idle` and `bang` are ignored. */
  mood?: SpriteMood;
  /** Idle bob animation (in place), used while an agent is working. */
  working?: boolean;
  /** Dimmed, for agents that are not doing anything. */
  idle?: boolean;
  /** The amber "!" above the head (48px only): the agent is waiting for the user's answer. */
  bang?: boolean;
}

/** Kenney pixel-art sprite, drawn crisp at an integer multiple of its 16px source. */
export function Sprite({ sprite, size, mood, working = false, idle = false, bang = false }: SpriteProps) {
  const isWorking = mood ? mood === 'work' : working;
  const isIdle = mood ? mood === 'idle' : idle;
  const showBang = mood ? mood === 'wait' : bang;
  const cls = [
    'sw',
    `s${size}`,
    isWorking ? 'working' : '',
    isIdle ? 'idle' : '',
    mood === 'idle' ? 'breathe' : '',
    mood === 'error' ? 'err' : '',
    mood === 'done' ? 'done' : '',
    showBang && size === 48 ? 'req' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <span className={cls} aria-hidden="true">
      <img className="spr" src={spriteUrl(sprite)} alt="" width={size} height={size} draggable={false} />
      {showBang && size === 48 && (
        <svg className="bang" viewBox="0 0 2 5" shapeRendering="crispEdges" aria-hidden="true">
          <rect width="2" height="3" fill="#e0a84a" />
          <rect y="4" width="2" height="1" fill="#e0a84a" />
        </svg>
      )}
    </span>
  );
}
