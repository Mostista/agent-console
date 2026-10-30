import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { AgentSummary } from '@console/shared';
import { isBusy } from '../../lib/agentView';
import { resumeOne } from '../../lib/agentActions';
import { shortModel } from '../../lib/format';
import { MODE_LABEL, effortLabel } from '../../lib/models';
import { useStore } from '../../state/store';
import { EffortMenuBody, ModeMenuBody, ModelMenuBody } from '../ConfigMenus';
import { Icon } from '../Icon';
import { ChipMenu } from '../Menu';

const MIN_H = 46;
const MAX_H = 180;

function ModelMenu({ agent, close }: { agent: AgentSummary; close: () => void }) {
  const update = useStore((s) => s.updateAgent);
  return (
    <ModelMenuBody
      current={agent.config.model}
      // The conversation exists once the agent has context: changing model then re-reads it once at full price.
      hasConversation={agent.status.contextTokens > 0}
      onPick={(model) => {
        close();
        if (model !== agent.config.model) void update(agent.config.id, { model });
      }}
    />
  );
}

function EffortMenu({ agent, close }: { agent: AgentSummary; close: () => void }) {
  const update = useStore((s) => s.updateAgent);
  return (
    <EffortMenuBody
      current={agent.config.effort}
      onPick={(effort) => {
        close();
        if (effort !== agent.config.effort) void update(agent.config.id, { effort });
      }}
    />
  );
}

function ModeMenu({ agent, close }: { agent: AgentSummary; close: () => void }) {
  const update = useStore((s) => s.updateAgent);
  return (
    <ModeMenuBody
      current={agent.config.mode}
      onPick={(mode) => {
        close();
        if (mode !== agent.config.mode) void update(agent.config.id, { mode });
      }}
    />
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
            {agent.status.paused && (
              <button type="button" className="btn" onClick={() => resumeOne(id)} title="Deliver the held messages and let the agent work again">
                Resume
              </button>
            )}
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
