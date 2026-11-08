import type { EffortLevel } from '@console/shared';
import { EFFORT_OPTIONS } from '../lib/models';
import { Segmented } from './Segmented';

/** Five effort levels as a segmented control, with a muted hint under it for the two highest. */
export function EffortControl({ value, onChange }: { value: EffortLevel | null; onChange: (e: EffortLevel) => void }) {
  const hint = EFFORT_OPTIONS.find((o) => o.id === value)?.hint ?? null;
  return (
    <>
      <Segmented full label="Effort" value={value} options={EFFORT_OPTIONS.map((o) => ({ value: o.id, label: o.label }))} onChange={onChange} />
      {hint && <p className="set-hint">{hint}</p>}
    </>
  );
}
