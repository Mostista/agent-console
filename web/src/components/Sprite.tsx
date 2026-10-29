import { spriteUrl } from '../lib/models';

interface SpriteProps {
  sprite: string;
  size: 16 | 32 | 48;
  /** Idle bob animation (in place), used while an agent is working. */
  working?: boolean;
  /** Dimmed, for agents that are not doing anything. */
  idle?: boolean;
}

/** Kenney pixel-art sprite, drawn crisp at an integer multiple of its 16px source. */
export function Sprite({ sprite, size, working = false, idle = false }: SpriteProps) {
  const cls = ['sw', `s${size}`, working ? 'working' : '', idle ? 'idle' : ''].filter(Boolean).join(' ');
  return (
    <span className={cls} aria-hidden="true">
      <img className="spr" src={spriteUrl(sprite)} alt="" width={size} height={size} draggable={false} />
    </span>
  );
}
