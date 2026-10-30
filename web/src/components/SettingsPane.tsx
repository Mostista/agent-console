import { useEffect, useRef, useState } from 'react';
import { MAX_CUSTOM_ROLE, type AgentSummary, type MessagePolicy, type UpdateAgentRequest } from '@console/shared';
import { formatTokens } from '../lib/format';
import { HANDOFF_DEFAULT, HANDOFF_MAX, HANDOFF_MIN, MODEL_SWITCH_NOTE, ROLE_INFO, TOKEN_MODES, fastModeReasonText, findModel, supportsFastMode } from '../lib/models';
import { useStore } from '../state/store';
import { EffortControl } from './EffortControl';
import { FallbackSelect, ModelSelect } from './ModelSelect';
import { ReportsToSelect } from './ReportsToSelect';
import { Segmented } from './Segmented';
import { SpritePicker } from './SpritePicker';

const MESSAGE_POLICY_OPTIONS: ReadonlyArray<{ value: MessagePolicy; label: string; hint: string }> = [
  { value: 'anyone', label: 'Anyone', hint: 'Every agent can message every other agent.' },
  { value: 'team', label: 'Their team', hint: 'An agent can message its orchestrator and the others under it. An agent with no orchestrator can message no one.' },
  { value: 'orchestrator', label: 'Only their orchestrator', hint: 'An agent can message only the orchestrator it reports to, which can message its own workers.' },
];

type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

const SAVE_LABEL: Record<SaveState, string> = { idle: '', saving: 'saving…', saved: 'saved', failed: 'not saved' };

export function SettingsPane({ agent }: { agent: AgentSummary }) {
  const c = agent.config;
  const updateAgent = useStore((s) => s.updateAgent);
  const renameAgent = useStore((s) => s.renameAgent);
  const messagePolicy = useStore((s) => s.settings?.messagePolicy ?? 'anyone');
  const updateSettings = useStore((s) => s.updateSettings);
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

  // Name: saved when the field loses focus. Names are unique, so the server may refuse; its message is shown under the field.
  const [name, setName] = useState(c.name);
  const [nameError, setNameError] = useState<string | null>(null);
  const editingName = useRef(false);
  useEffect(() => {
    if (!editingName.current) setName(c.name);
  }, [c.name]);
  const commitName = async () => {
    editingName.current = false;
    const next = name.trim();
    if (next === '' || next === c.name) {
      setName(c.name);
      setNameError(null);
      return;
    }
    setSave('saving');
    const error = await renameAgent(c.id, next);
    setNameError(error);
    setSave(error === null ? 'saved' : 'failed');
    if (error !== null) editingName.current = true; // keep the typed name so it can be fixed
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSave('idle'), 2500);
  };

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

  // Custom role name (role "none"): saved when the field loses focus.
  const [customRole, setCustomRole] = useState(c.customRole ?? '');
  const editingRole = useRef(false);
  useEffect(() => {
    if (!editingRole.current) setCustomRole(c.customRole ?? '');
  }, [c.customRole]);
  const commitRole = () => {
    editingRole.current = false;
    const next = customRole.trim();
    if (next !== (c.customRole ?? '')) void commit({ customRole: next === '' ? null : next });
  };

  const model = findModel(c.model);
  const canFast = supportsFastMode(c.model);
  const fastReported = agent.status.fastMode;
  const fastBlocked = c.fastMode && fastReported?.state === 'off';

  return (
    <div className="settings">
      <div className="set-note">
        <span>Applies from your next message</span>
        <span className={`mono save-state ${save}`} role="status">
          {SAVE_LABEL[save]}
        </span>
      </div>

      <div className="set-sec">
        <div className="set-l">
          <label htmlFor={`name-${c.id}`}>Name</label>
          <span className="h">must be unique</span>
        </div>
        <input
          id={`name-${c.id}`}
          className="txt"
          value={name}
          maxLength={60}
          autoComplete="off"
          aria-invalid={nameError !== null}
          onFocus={() => {
            editingName.current = true;
          }}
          onChange={(e) => {
            setName(e.target.value);
            setNameError(null);
          }}
          onBlur={() => void commitName()}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        {nameError && (
          <p className="set-hint name-err" role="alert">
            {nameError}
          </p>
        )}
      </div>

      <div className="set-sec">
        <div className="set-l">
          <span>Role</span>
          <span className="h">{c.role === 'none' ? 'shown instead of a role' : ROLE_INFO[c.role].description}</span>
        </div>
        {c.role === 'none' ? (
          <input
            className="txt"
            value={customRole}
            maxLength={MAX_CUSTOM_ROLE}
            placeholder="No role. Type a name to show, e.g. Scribe"
            aria-label="Custom role name"
            autoComplete="off"
            onFocus={() => {
              editingRole.current = true;
            }}
            onChange={(e) => setCustomRole(e.target.value)}
            onBlur={commitRole}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        ) : (
          <div className="role-static">{ROLE_INFO[c.role].label}</div>
        )}
      </div>

      <div className="set-sec">
        <div className="set-l">
          <label htmlFor={`reports-${c.id}`}>Reports to</label>
          <span className="h">its requests and messages go to this orchestrator</span>
        </div>
        <ReportsToSelect id={`reports-${c.id}`} value={c.reportsTo} selfId={c.id} onChange={(reportsTo) => void commit({ reportsTo })} />
      </div>

      <div className="set-sec">
        <div className="set-l">
          <span>Agents can message</span>
          <span className="h">all agents</span>
        </div>
        <Segmented
          full
          label="Agents can message"
          value={messagePolicy}
          options={MESSAGE_POLICY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          onChange={(value) => void updateSettings({ messagePolicy: value })}
        />
        <p className="set-hint">{MESSAGE_POLICY_OPTIONS.find((o) => o.value === messagePolicy)?.hint}</p>
      </div>

      <div className="set-sec">
        <div className="set-l">
          <label htmlFor={`model-${c.id}`}>Model</label>
          <span className="h mono">{c.model}</span>
        </div>
        <ModelSelect id={`model-${c.id}`} value={c.model} onChange={(model) => void commit({ model })} />
        {model && <p className="set-hint">{model.contextWindow >= 1_000_000 ? '1M' : '200k'} context window.</p>}
        {agent.status.contextTokens > 0 && <p className="set-hint">{MODEL_SWITCH_NOTE}.</p>}
      </div>

      <div className="set-sec">
        <div className="set-l">
          <label htmlFor={`fallback-${c.id}`}>Fallback model</label>
          <span className="h">used if the model is overloaded</span>
        </div>
        <FallbackSelect id={`fallback-${c.id}`} value={c.fallbackModel} primary={c.model} onChange={(fallbackModel) => void commit({ fallbackModel })} />
      </div>

      <div className="set-sec">
        <div className="set-l">
          <span>Effort</span>
          <span className="h">thinking budget per turn</span>
        </div>
        <EffortControl value={c.effort} onChange={(effort) => void commit({ effort })} />
      </div>

      {canFast && (
        <div className="set-sec">
          <div className="switch-row">
            <div>
              <div className="set-l tight">
                <span id={`fast-l-${c.id}`}>Fast mode</span>
              </div>
              <p className="set-hint tight">Faster replies on Opus. Billed from your usage credits, not your plan allowance.</p>
            </div>
            <button type="button" role="switch" aria-checked={c.fastMode} aria-labelledby={`fast-l-${c.id}`} className={`tg${c.fastMode ? ' on' : ''}`} onClick={() => void commit({ fastMode: !c.fastMode })} />
          </div>
          {fastBlocked && <p className="set-hint warn">{fastModeReasonText(fastReported?.reason ?? null)}</p>}
        </div>
      )}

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
          placeholder="Optional. Leave empty to use the default prompt for this agent's role."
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
