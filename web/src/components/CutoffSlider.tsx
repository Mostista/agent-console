import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CUTOFF_PCT_DEFAULT, CUTOFF_PCT_MAX, CUTOFF_PCT_MIN, cutoffLabel, cutoffToPercent, percentToCutoff } from '../lib/cutoff';
import { useStore } from '../state/store';

/**
 * The `weeklyCutoff` setting as a slider: "Stop everything at N% of the week" (docs/autonomy-plan.md T2). Follows the server
 * value except while the user drags, and saves on release (the handoff slider's pattern). Used in the usage bar's popover and
 * on the Settings page, which set the same thing.
 */
export function CutoffSlider({ id, hint }: { id: string; hint?: ReactNode }) {
  const saved = useStore((s) => s.settings?.weeklyCutoff);
  const updateSettings = useStore((s) => s.updateSettings);
  const [pct, setPct] = useState(cutoffToPercent(saved));
  const dragging = useRef(false);
  useEffect(() => {
    if (!dragging.current) setPct(cutoffToPercent(saved));
  }, [saved]);
  const commit = () => {
    dragging.current = false;
    const next = percentToCutoff(pct);
    if (saved !== undefined && next !== saved) void updateSettings({ weeklyCutoff: next });
  };
  return (
    <div className="cutoff">
      <label className="cutoff-l" htmlFor={id}>
        {cutoffLabel(pct)}
      </label>
      <input
        id={id}
        type="range"
        min={CUTOFF_PCT_MIN}
        max={CUTOFF_PCT_MAX}
        step={1}
        value={pct}
        disabled={saved === undefined}
        onPointerDown={() => {
          dragging.current = true;
        }}
        onChange={(e) => setPct(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <div className="ticks">
        <span>{CUTOFF_PCT_MIN}%</span>
        <span>{CUTOFF_PCT_DEFAULT}% default</span>
        <span>{CUTOFF_PCT_MAX}%</span>
      </div>
      {hint && <p className="gs-hint">{hint}</p>}
    </div>
  );
}

/** What the setting does, in one line (shared by both places it is shown). */
export const CUTOFF_HINT = 'When the weekly Max usage reaches this, every agent is stopped, starts, messages and spawns are refused, and messages agents send are held until the week resets.';
