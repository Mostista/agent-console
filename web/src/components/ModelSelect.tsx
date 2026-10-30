import { useState } from 'react';
import { CURRENT_MODELS, OLDER_MODELS, findModel } from '../lib/models';
import { CustomModelField } from './CustomModelField';

const CUSTOM = '__custom__';

interface Props {
  id: string;
  value: string;
  onChange: (model: string) => void;
}

/** Model select: "Current" group, "Older" group, then "Custom model id…" which reveals a text field. */
export function ModelSelect({ id, value, onChange }: Props) {
  const [custom, setCustom] = useState(false);
  const known = findModel(value) !== undefined;
  return (
    <>
      <select
        id={id}
        value={custom ? CUSTOM : value}
        onChange={(e) => {
          if (e.target.value === CUSTOM) setCustom(true);
          else {
            setCustom(false);
            onChange(e.target.value);
          }
        }}
      >
        <optgroup label="Current">
          {CURRENT_MODELS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </optgroup>
        <optgroup label="Older">
          {OLDER_MODELS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </optgroup>
        {!known && (
          <optgroup label="Custom">
            <option value={value}>{value}</option>
          </optgroup>
        )}
        <option value={CUSTOM}>Custom model id…</option>
      </select>
      {custom && (
        <CustomModelField
          initial={known ? '' : value}
          onSubmit={(m) => {
            setCustom(false);
            onChange(m);
          }}
        />
      )}
    </>
  );
}

/** Fallback model select: "None" first, then the same groups (never the primary model itself). */
export function FallbackSelect({ id, value, primary, onChange }: { id: string; value: string | null; primary: string; onChange: (model: string | null) => void }) {
  const known = value === null || findModel(value) !== undefined;
  const options = (list: readonly { id: string; label: string }[]) =>
    list
      .filter((m) => m.id !== primary)
      .map((m) => (
        <option key={m.id} value={m.id}>
          {m.label}
        </option>
      ));
  return (
    <select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}>
      <option value="">None</option>
      <optgroup label="Current">{options(CURRENT_MODELS)}</optgroup>
      <optgroup label="Older">{options(OLDER_MODELS)}</optgroup>
      {!known && value && (
        <optgroup label="Custom">
          <option value={value}>{value}</option>
        </optgroup>
      )}
    </select>
  );
}
