import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AgentMode, AgentRole, EffortLevel } from '@console/shared';
import { loadRolePick, saveRolePick } from '../lib/layoutPrefs';
import { ROLE_DEFAULTS, SPRITES, TOKEN_MODES } from '../lib/models';
import { useStore } from '../state/store';
import { EffortControl } from './EffortControl';
import { Icon } from './Icon';
import { ModelSelect } from './ModelSelect';
import { ReportsToSelect } from './ReportsToSelect';
import { RolePicker } from './RolePicker';
import { Segmented } from './Segmented';
import { SpritePicker } from './SpritePicker';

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
  const [customRole, setCustomRole] = useState('');
  // The model and effort last chosen for the role, else the role's defaults (lib/layoutPrefs.ts).
  const [model, setModel] = useState(() => loadRolePick('worker').model);
  const [effort, setEffort] = useState<EffortLevel>(() => loadRolePick('worker').effort);
  const [mode, setMode] = useState<AgentMode>('lean');
  const [sprite, setSprite] = useState(ROLE_DEFAULTS.worker.sprite);
  const [prompt, setPrompt] = useState('');
  const [reportsTo, setReportsTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const touched = useRef({ model: false, effort: false, sprite: false });
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const chooseRole = (r: AgentRole) => {
    setRole(r);
    const defaults = ROLE_DEFAULTS[r as keyof typeof ROLE_DEFAULTS];
    if (!defaults) return;
    const pick = loadRolePick(r as keyof typeof ROLE_DEFAULTS);
    if (!touched.current.model) setModel(pick.model);
    if (!touched.current.effort) setEffort(pick.effort);
    if (!touched.current.sprite && SPRITES.some((s) => s.id === defaults.sprite)) setSprite(defaults.sprite);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() === '' || busy) return;
    setBusy(true);
    setError(null);
    try {
      await createAgent({
        name: name.trim(),
        role,
        ...(role === 'none' && customRole.trim() !== '' ? { customRole: customRole.trim() } : {}),
        model,
        effort,
        mode,
        sprite,
        systemPrompt: prompt,
        ...(reportsTo ? { reportsTo } : {}),
      });
      if (role in ROLE_DEFAULTS) saveRolePick(role as keyof typeof ROLE_DEFAULTS, { model, effort });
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
            <RolePicker role={role} customRole={customRole} onRole={chooseRole} onCustomRole={setCustomRole} />
          </div>
          <div className="set-sec">
            <div className="set-l">
              <label htmlFor="na-reports">Reports to</label>
              <span className="h">its requests and messages go to this orchestrator</span>
            </div>
            <ReportsToSelect id="na-reports" value={reportsTo} selfId={null} onChange={setReportsTo} />
          </div>
          <div className="set-sec">
            <div className="set-l">
              <label htmlFor="na-model">Model</label>
            </div>
            <ModelSelect
              id="na-model"
              value={model}
              onChange={(m) => {
                touched.current.model = true;
                setModel(m);
              }}
            />
          </div>
          <div className="set-sec">
            <div className="set-l">
              <span>Effort</span>
              <span className="h">thinking budget per turn</span>
            </div>
            <EffortControl
              value={effort}
              onChange={(e) => {
                touched.current.effort = true;
                setEffort(e);
              }}
            />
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
            <textarea id="na-prompt" className="sp short" value={prompt} placeholder="Optional. Leave empty to use the default prompt for the role." onChange={(e) => setPrompt(e.target.value)} />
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
