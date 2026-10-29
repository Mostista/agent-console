import { SPRITES } from '../lib/models';
import { Sprite } from './Sprite';

export function SpritePicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  return (
    <div className="sprite-grid" role="radiogroup" aria-label="Sprite">
      {SPRITES.map((s) => (
        <button
          key={s.id}
          type="button"
          role="radio"
          aria-checked={s.id === value}
          title={s.label}
          className={`sprite-opt${s.id === value ? ' on' : ''}`}
          onClick={() => onChange(s.id)}
        >
          <Sprite sprite={s.id} size={32} />
        </button>
      ))}
    </div>
  );
}
