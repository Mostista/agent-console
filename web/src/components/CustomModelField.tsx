import { useEffect, useRef, useState } from 'react';
import { findModel } from '../lib/models';

/** Why a typed custom model id cannot be used, or null when it is fine. */
export function customModelError(raw: string): string | null {
  const v = raw.trim();
  if (v === '') return 'Enter a model id';
  if (!v.startsWith('claude-')) return 'Use a full model id starting with "claude-" (aliases such as "opus" are not accepted)';
  if (/\s/.test(v)) return 'A model id has no spaces';
  return null;
}

/** Shown (not blocking) when the id is valid but not one of the verified models. */
export function customModelWarning(raw: string): string | null {
  const v = raw.trim();
  return customModelError(v) === null && !findModel(v) ? 'Not in the list. The CLI may reject it when the agent starts.' : null;
}

interface Props {
  onSubmit: (id: string) => void;
  initial?: string;
  autoFocus?: boolean;
  submitLabel?: string;
}

/** Text field for a custom model id: validated non-empty and trimmed, warns when the id is not in the list. */
export function CustomModelField({ onSubmit, initial = '', autoFocus = true, submitLabel = 'Use' }: Props) {
  const [text, setText] = useState(initial);
  const [touched, setTouched] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  const error = customModelError(text);
  const warning = customModelWarning(text);
  const submit = () => {
    setTouched(true);
    if (error === null) onSubmit(text.trim());
  };
  return (
    <div className="custom-model">
      <div className="cm-row">
        <input
          ref={ref}
          className="txt mono"
          value={text}
          placeholder="claude-…"
          aria-label="Custom model id"
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            }
          }}
        />
        <button type="button" className="btn" onClick={submit}>
          {submitLabel}
        </button>
      </div>
      {touched && error && <p className="cm-note bad">{error}</p>}
      {!error && warning && <p className="cm-note warn">{warning}</p>}
    </div>
  );
}
