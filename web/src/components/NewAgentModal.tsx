import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AgentMode, AgentRole, EffortLevel } from '@console/shared';
import { EFFORTS, MODELS, SPRITES, TOKEN_MODES } from '../lib/models';
import { useStore } from '../state/store';
import { Icon } from './Icon';
import { Segmented } from './Segmented';
import { SpritePicker } from './SpritePicker';

const ROLES: ReadonlyArray<{ id: AgentRole; label: string }> = [
  { id: 'worker', label: 'Worker' },
  { id: 'orchestrator', label: 'Orchestrator' },
  { id: 'governor', label: 'Governor' },
];

/** Same defaults the server applies per role, so changing the role moves the model and sprite with it. */
const ROLE_DEFAULTS: Record<AgentRole, { model: string; sprite: string }> = {
  worker: { model: 'claude-sonnet-5-5', sprite: 'knight' },
  orchestrator: { model: 'claude-opus-5-5', sprite: 'wizard' },
  governor: { model: 'claude-haiku-5-5', sprite: 'sage' },
};

export function NewAgentModal() {
  const open = useStore((s) => s.newAgentOpen);
  if (!open) return null;
  return <Form />;
}

function Form() {
  const close = useStore((s) => s.setNewAgentOpen);
  const createAgent = useStore((s) => s.createAgent);
  const [name, setName] = useState('');
  const [role, setRole] = useState<AgentRole>('worker');
  const [model, setModel] = useState(ROLE_DEFAULTS.worker.model);
  const [effort, setEffort] = useState<EffortLevel>('medium');
  const [mode, setMode] = useState<AgentMode>('lean');
  const [sprite, setSprite] = useState(ROLE_DEFAULTS.worker.sprite);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const touched = useRef({ model: false, sprite: false });
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const chooseRole = (r: AgentRole) => {
    setRole(r);
    if (!touched.current.model) setModel(ROLE_DEFAULTS[r].model);
    if (!touched.current.sprite && SPRITES.some((s) => s.id === ROLE_DEFAULTS[r].sprite)) setSprite(ROLE_DEFAULTS[r].sprite);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() === '' || busy) return;
    setBusy(true);
    setError(null);
    try {
      await createAgent({ name: name.trim(), role, model, effort, mode, sprite, systemPrompt: prompt });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close(false)}>
      <form className="modal" role="dialog" aria-modal="true" aria-label="New agent" onSubmit={(e) => void submit(e)}>
        <div className="m-head">
          <h2>New agent</h2>
          <button type="button" className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={() => close(false)}>
            <Icon name="x" />
          </button>
        </div>
        <div className="m-body">
          <div className="set-sec">
            <div className="set-l">
              <label htmlFor="na-name">Name</label>
            </div>
            <input id="na-name" ref={nameRef} className="txt" value={name} maxLength={60} placeholder="e.g. tester" autoComplete="off" onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="set-sec">
            <div className="set-l">
              <span>Role</span>
            </div>
            <Segmented full label="Role" value={role} options={ROLES.map((r) => ({ value: r.id, label: r.label }))} onChange={chooseRole} />
          </div>
          <div className="set-sec two">
            <div>
              <div className="set-l">
                <label htmlFor="na-model">Model</label>
              </div>
              <select
                id="na-model"
                value={model}
                onChange={(e) => {
                  touched.current.model = true;
                  setModel(e.target.value);
                }}
              >
                {MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="set-l">
                <span>Effort</span>
              </div>
              <Segmented full label="Effort" value={effort} options={EFFORTS.map((x) => ({ value: x, label: x }))} onChange={setEffort} />
            </div>
          </div>
          <div className="set-sec">
            <div className="set-l">
              <span>Token mode</span>
              <span className="h">setup sent with every step</span>
            </div>
            <Segmented full label="Token mode" value={mode} options={TOKEN_MODES.map((m) => ({ value: m.id, label: m.label }))} onChange={setMode} />
            <p className="set-hint">{TOKEN_MODES.find((m) => m.id === mode)?.text}</p>
          </div>
          <div className="set-sec">
            <div className="set-l">
              <span>Sprite</span>
            </div>
            <SpritePicker
              value={sprite}
              onChange={(id) => {
                touched.current.sprite = true;
                setSprite(id);
              }}
            />
          </div>
          <div className="set-sec last">
            <div className="set-l">
              <label htmlFor="na-prompt">System prompt</label>
              <span className="h">optional</span>
            </div>
            <textarea id="na-prompt" className="sp short" value={prompt} placeholder="What this agent is for and how it should work." onChange={(e) => setPrompt(e.target.value)} />
          </div>
        </div>
        <div className="m-foot">
          {error ? (
            <span className="m-err" role="alert">
              {error}
            </span>
          ) : (
            <span className="m-note">The agent starts when you send its first message.</span>
          )}
          <span className="m-actions">
            <button type="button" className="btn" onClick={() => close(false)}>
              Cancel
            </button>
            <button type="submit" className="btn solid" disabled={name.trim() === '' || busy}>
              {busy ? 'Creating…' : 'Create agent'}
            </button>
          </span>
        </div>
      </form>
    </div>
  );
}
