import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { AgentMode, AgentSummary, EffortLevel } from '@console/shared';
import { isBusy } from '../../lib/agentView';
import { shortModel } from '../../lib/format';
import { CURRENT_MODELS, EFFORT_OPTIONS, MODE_LABEL, MODE_SHORT, MODEL_SWITCH_NOTE, OLDER_MODELS, TOKEN_MODES, effortLabel, formatWindow } from '../../lib/models';
import type { ModelInfo } from '../../lib/models';
import { useStore } from '../../state/store';
import { CustomModelField } from '../CustomModelField';
import { Icon } from '../Icon';
import { ChipMenu } from '../Menu';

const MIN_H = 46;
const MAX_H = 180;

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

function ModelMenu({ agent, close }: { agent: AgentSummary; close: () => void }) {
  const update = useStore((s) => s.updateAgent);
  const [custom, setCustom] = useState(false);
  const current = agent.config.model;
  const pick = (model: string) => {
    close();
    if (model !== current) void update(agent.config.id, { model });
  };
  // The conversation exists once the agent has context: changing model then re-reads it once at full price.
  const hasConversation = agent.status.contextTokens > 0;
  return (
    <>
      <h3>Current</h3>
      {CURRENT_MODELS.map((m) => (
        <ModelRow key={m.id} m={m} on={m.id === current} onPick={() => pick(m.id)} />
      ))}
      <h3>Older</h3>
      {OLDER_MODELS.map((m) => (
        <ModelRow key={m.id} m={m} on={m.id === current} onPick={() => pick(m.id)} />
      ))}
      <div className="menu-sep" />
      {custom ? (
        <div className="menu-custom">
          <CustomModelField submitLabel="Use" onSubmit={pick} />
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

function EffortMenu({ agent, close }: { agent: AgentSummary; close: () => void }) {
  const update = useStore((s) => s.updateAgent);
  return (
    <>
      <h3>Effort</h3>
      {EFFORT_OPTIONS.map((o) => {
        const on = o.id === agent.config.effort;
        return (
          <button
            key={o.id}
            type="button"
            role="menuitemradio"
            aria-checked={on}
            className={`opt${on ? ' on' : ''}`}
            onClick={() => {
              close();
              if (!on) void update(agent.config.id, { effort: o.id as EffortLevel });
            }}
          >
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

function ModeMenu({ agent, close }: { agent: AgentSummary; close: () => void }) {
  const update = useStore((s) => s.updateAgent);
  return (
    <>
      <h3>Token mode</h3>
      {TOKEN_MODES.map((m) => {
        const on = m.id === agent.config.mode;
        return (
          <button
            key={m.id}
            type="button"
            role="menuitemradio"
            aria-checked={on}
            className={`opt${on ? ' on' : ''}`}
            onClick={() => {
              close();
              if (!on) void update(agent.config.id, { mode: m.id as AgentMode });
            }}
          >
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

export function Composer({ agent }: { agent: AgentSummary }) {
  const id = agent.config.id;
  const send = useStore((s) => s.sendMessage);
  const stop = useStore((s) => s.stopAgent);
  const [text, setText] = useState('');
  const ta = useRef<HTMLTextAreaElement>(null);
  const busy = isBusy(agent.status.state);

  useEffect(() => {
    ta.current?.focus({ preventScroll: true });
  }, [id]);

  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = `${MIN_H}px`;
    el.style.height = `${Math.min(MAX_H, Math.max(MIN_H, el.scrollHeight))}px`;
  }, [text]);

  const submit = () => {
    const body = text.trim();
    if (body === '') return;
    setText('');
    void send(id, body);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const c = agent.config;
  return (
    <div className="composer">
      <div className="cbox">
        <textarea
          ref={ta}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={`Message ${c.name}…`}
          aria-label={`Message ${c.name}`}
          rows={1}
        />
        <div className="cbar">
          <span className="chips">
            <ChipMenu label="Model" value={shortModel(c.model)} title="Change model (applies from your next message)">
              {(close) => <ModelMenu agent={agent} close={close} />}
            </ChipMenu>
            <span className="chip-dot">·</span>
            <ChipMenu label="Effort" value={effortLabel(c.effort)} title="Change effort (applies from your next message)">
              {(close) => <EffortMenu agent={agent} close={close} />}
            </ChipMenu>
            <span className="chip-dot">·</span>
            <ChipMenu label="Token mode" value={MODE_LABEL[c.mode]} title="Change token mode (applies from your next message)">
              {(close) => <ModeMenu agent={agent} close={close} />}
            </ChipMenu>
          </span>
          <span className="cbar-r">
            {busy && (
              <button type="button" className="btn stop" onClick={() => void stop(id)} title="Stop this agent's current work">
                <Icon name="stop" />
                Stop
              </button>
            )}
            <span>{text.includes('\n') ? 'Shift+Enter for a new line' : 'Enter to send'}</span>
            <button type="button" className="send" title="Send" aria-label="Send" disabled={text.trim() === ''} onClick={submit}>
              <Icon name="up" />
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}
