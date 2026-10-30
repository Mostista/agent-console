import { useState } from 'react';
import type { AgentMode, EffortLevel } from '@console/shared';
import { CURRENT_MODELS, EFFORT_OPTIONS, MODEL_SWITCH_NOTE, MODE_SHORT, OLDER_MODELS, TOKEN_MODES, formatWindow } from '../lib/models';
import type { ModelInfo } from '../lib/models';
import { CustomModelField } from './CustomModelField';
import { Icon } from './Icon';

/**
 * The bodies of the model / effort / token-mode menus. Used by the composer chips (one agent) and by the
 * right-click menus (one agent or a whole selection). `current` is null when the selection disagrees.
 */

function ModelRow({ m, on, onPick }: { m: ModelInfo; on: boolean; onPick: () => void }) {
  return (
    <button type="button" role="menuitemradio" aria-checked={on} className={`opt inline${on ? ' on' : ''}`} onClick={onPick}>
      <span className="o-main">
        <span className="o-name">{m.label}</span>
        <span className="o-id mono">{m.id}</span>
      </span>
      <span className="o-meta mono">{formatWindow(m.contextWindow)}</span>
      <span className="o-check">{on && <Icon name="check" />}</span>
    </button>
  );
}

export function ModelMenuBody({ current, hasConversation, onPick }: { current: string | null; hasConversation: boolean; onPick: (model: string) => void }) {
  const [custom, setCustom] = useState(false);
  return (
    <>
      <h3>Current</h3>
      {CURRENT_MODELS.map((m) => (
        <ModelRow key={m.id} m={m} on={m.id === current} onPick={() => onPick(m.id)} />
      ))}
      <h3>Older</h3>
      {OLDER_MODELS.map((m) => (
        <ModelRow key={m.id} m={m} on={m.id === current} onPick={() => onPick(m.id)} />
      ))}
      <div className="menu-sep" />
      {custom ? (
        <div className="menu-custom">
          <CustomModelField submitLabel="Use" onSubmit={onPick} />
        </div>
      ) : (
        <button type="button" role="menuitem" className="opt" onClick={() => setCustom(true)}>
          <span className="o-main">
            <span className="o-name">Custom model id…</span>
          </span>
        </button>
      )}
      {hasConversation && <p className="menu-note">{MODEL_SWITCH_NOTE}</p>}
    </>
  );
}

export function EffortMenuBody({ current, onPick }: { current: EffortLevel | null; onPick: (effort: EffortLevel) => void }) {
  return (
    <>
      <h3>Effort</h3>
      {EFFORT_OPTIONS.map((o) => {
        const on = o.id === current;
        return (
          <button key={o.id} type="button" role="menuitemradio" aria-checked={on} className={`opt${on ? ' on' : ''}`} onClick={() => onPick(o.id as EffortLevel)}>
            <span className="o-main">
              <span className="o-name">{o.label}</span>
              {o.hint && <span className="o-hint">{o.hint}</span>}
            </span>
            <span className="o-check">{on && <Icon name="check" />}</span>
          </button>
        );
      })}
    </>
  );
}

export function ModeMenuBody({ current, onPick }: { current: AgentMode | null; onPick: (mode: AgentMode) => void }) {
  return (
    <>
      <h3>Token mode</h3>
      {TOKEN_MODES.map((m) => {
        const on = m.id === current;
        return (
          <button key={m.id} type="button" role="menuitemradio" aria-checked={on} className={`opt${on ? ' on' : ''}`} onClick={() => onPick(m.id as AgentMode)}>
            <span className="o-main">
              <span className="o-name">
                {m.label}
                {m.tag && <span className="o-tag mono">{m.tag}</span>}
              </span>
              <span className="o-hint">{MODE_SHORT[m.id]}</span>
            </span>
            <span className="o-check">{on && <Icon name="check" />}</span>
          </button>
        );
      })}
    </>
  );
}
