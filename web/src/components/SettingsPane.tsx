import { useEffect, useRef, useState } from 'react';
import type { AgentSummary, UpdateAgentRequest } from '@console/shared';
import { formatTokens } from '../lib/format';
import { EFFORTS, HANDOFF_DEFAULT, HANDOFF_MAX, HANDOFF_MIN, MODELS, TOKEN_MODES } from '../lib/models';
import { useStore } from '../state/store';
import { Segmented } from './Segmented';
import { SpritePicker } from './SpritePicker';

type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

const SAVE_LABEL: Record<SaveState, string> = { idle: '', saving: 'saving…', saved: 'saved', failed: 'not saved' };

export function SettingsPane({ agent }: { agent: AgentSummary }) {
  const c = agent.config;
  const updateAgent = useStore((s) => s.updateAgent);
  const [save, setSave] = useState<SaveState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const commit = async (patch: UpdateAgentRequest) => {
    setSave('saving');
    const res = await updateAgent(c.id, patch);
    setSave(res ? 'saved' : 'failed');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSave('idle'), 2500);
  };
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  // Handoff slider: follows the server value, but not while the user is dragging.
  const [threshold, setThreshold] = useState(c.handoffThreshold);
  const dragging = useRef(false);
  useEffect(() => {
    if (!dragging.current) setThreshold(c.handoffThreshold);
  }, [c.handoffThreshold]);
  const commitThreshold = () => {
    dragging.current = false;
    if (threshold !== c.handoffThreshold) void commit({ handoffThreshold: threshold });
  };

  // Role prompt: saved when the textarea loses focus.
  const [prompt, setPrompt] = useState(c.systemPrompt);
  const editingPrompt = useRef(false);
  useEffect(() => {
    if (!editingPrompt.current) setPrompt(c.systemPrompt);
  }, [c.systemPrompt]);
  const commitPrompt = () => {
    editingPrompt.current = false;
    if (prompt !== c.systemPrompt) void commit({ systemPrompt: prompt });
  };

  const knownModel = MODELS.some((m) => m.id === c.model);

  return (
    <div className="settings">
      <div className="set-note">
        <span>Changes apply from the agent&apos;s next session.</span>
        <span className={`mono save-state ${save}`} role="status">
          {SAVE_LABEL[save]}
        </span>
      </div>

      <div className="set-sec">
        <div className="set-l">
          <label htmlFor={`model-${c.id}`}>Model</label>
          <span className="h mono">{c.model}</span>
        </div>
        <select id={`model-${c.id}`} value={c.model} onChange={(e) => void commit({ model: e.target.value })}>
          {!knownModel && <option value={c.model}>{c.model}</option>}
          {MODELS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </div>

      <div className="set-sec">
        <div className="set-l">
          <span>Effort</span>
          <span className="h">thinking budget per turn</span>
        </div>
        <Segmented full label="Effort" value={c.effort} options={EFFORTS.map((e) => ({ value: e, label: e }))} onChange={(effort) => void commit({ effort })} />
      </div>

      <div className="set-sec">
        <div className="set-l">
          <span>Token mode</span>
          <span className="h">setup sent with every step</span>
        </div>
        <Segmented
          full
          label="Token mode"
          value={c.mode}
          options={TOKEN_MODES.map((m) => ({ value: m.id, label: m.label }))}
          onChange={(mode) => void commit({ mode })}
        />
        <div className="hints">
          {TOKEN_MODES.map((m) => (
            <button key={m.id} type="button" className={`hint${m.id === c.mode ? ' on' : ''}`} onClick={() => void commit({ mode: m.id })}>
              <span className="n">
                {m.label}
                {m.tag && <span className="tagline">{m.tag}</span>}
              </span>
              <span className="d">{m.text}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="set-sec">
        <div className="set-l">
          <label htmlFor={`handoff-${c.id}`}>Handoff threshold</label>
          <span className="mono">{formatTokens(threshold)}</span>
        </div>
        <input
          id={`handoff-${c.id}`}
          type="range"
          min={HANDOFF_MIN / 1000}
          max={HANDOFF_MAX / 1000}
          step={10}
          value={threshold / 1000}
          onPointerDown={() => {
            dragging.current = true;
          }}
          onChange={(e) => setThreshold(Number(e.target.value) * 1000)}
          onPointerUp={commitThreshold}
          onKeyUp={commitThreshold}
          onBlur={commitThreshold}
        />
        <div className="ticks">
          <span>{formatTokens(HANDOFF_MIN)}</span>
          <span>{formatTokens(HANDOFF_DEFAULT)} default</span>
          <span>{formatTokens(HANDOFF_MAX)}</span>
        </div>
        <p className="set-hint">Hands off to a fresh session at this size to keep each step cheap.</p>
      </div>

      <div className="set-sec">
        <div className="set-l">
          <label htmlFor={`prompt-${c.id}`}>System prompt</label>
          <span className="h">the agent&apos;s role</span>
        </div>
        <textarea
          id={`prompt-${c.id}`}
          className="sp"
          value={prompt}
          placeholder="Optional. Describe what this agent is for and how it should work."
          onFocus={() => {
            editingPrompt.current = true;
          }}
          onChange={(e) => setPrompt(e.target.value)}
          onBlur={commitPrompt}
        />
        <div className="sp-n">
          {prompt.length} chars · ~{Math.ceil(prompt.length / 4)} tok
        </div>
      </div>

      <div className="set-sec last">
        <div className="set-l">
          <span>Sprite</span>
          <span className="h">shows on the graph and in tabs</span>
        </div>
        <SpritePicker value={c.sprite} onChange={(sprite) => void commit({ sprite })} />
      </div>
    </div>
  );
}
