import { spriteUrl } from '../lib/models';

interface SpriteProps {
  sprite: string;
  size: 16 | 32 | 48;
  /** Idle bob animation (in place), used while an agent is working. */
  working?: boolean;
  /** Dimmed, for agents that are not doing anything. */
  idle?: boolean;
  /** The amber "!" above the head (48px only): the agent is waiting for the user's answer. */
  bang?: boolean;
}

/** Kenney pixel-art sprite, drawn crisp at an integer multiple of its 16px source. */
export function Sprite({ sprite, size, working = false, idle = false, bang = false }: SpriteProps) {
  const cls = ['sw', `s${size}`, working ? 'working' : '', idle ? 'idle' : '', bang && size === 48 ? 'req' : ''].filter(Boolean).join(' ');
  return (
    <span className={cls} aria-hidden="true">
      <img className="spr" src={spriteUrl(sprite)} alt="" width={size} height={size} draggable={false} />
      {bang && size === 48 && (
        <svg className="bang" viewBox="0 0 2 5" shapeRendering="crispEdges" aria-hidden="true">
          <rect width="2" height="3" fill="#e0a84a" />
          <rect y="4" width="2" height="1" fill="#e0a84a" />
        </svg>
      )}
    </span>
  );
}
