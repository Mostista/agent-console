import type { ReactNode } from 'react';

interface SegmentedProps<T extends string> {
  /** null: none selected (a value the control does not offer). */
  value: T | null;
  options: ReadonlyArray<{ value: T; label: ReactNode; /** Tooltip. */ hint?: string }>;
  onChange: (value: T) => void;
  full?: boolean;
  label: string;
}

export function Segmented<T extends string>({ value, options, onChange, full = false, label }: SegmentedProps<T>) {
  return (
    <div className={`seg${full ? ' full' : ''}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} className={o.value === value ? 'on' : ''} title={o.hint} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
