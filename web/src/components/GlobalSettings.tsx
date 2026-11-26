import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AUTO_ROUNDS_MAX, AUTO_ROUNDS_MIN, type MessagePolicy, type NotificationSettings, type PermissionMode } from '@console/shared';
import { clampEvery, BOARD_EVERY_MAX, BOARD_EVERY_MIN, normalizeNotifications, type NotifyKind } from '../lib/notifications';
import { playChime, sendTest, useNotificationPermission, type PermissionState } from '../lib/notificationsRuntime';
import { allPermissionOptions, CURRENT_MODELS, findModel, OLDER_MODELS } from '../lib/models';
import { saveNotifications } from '../lib/settingsApi';
import { useMenu } from '../state/menuStore';
import { useStore } from '../state/store';
import { CUTOFF_HINT, CutoffSlider } from './CutoffSlider';
import { EffortControl } from './EffortControl';
import { Icon } from './Icon';
import { Segmented } from './Segmented';

const MESSAGE_POLICY_OPTIONS: ReadonlyArray<{ value: MessagePolicy; label: string; hint: string }> = [
  { value: 'anyone', label: 'Anyone', hint: 'Every agent can message every other agent.' },
  { value: 'team', label: 'Their team', hint: 'An agent can message its orchestrator and the others under it. An agent with no orchestrator can message no one.' },
  { value: 'orchestrator', label: 'Only their orchestrator', hint: 'An agent can message only the orchestrator it reports to, which can message its own workers.' },
];

const EVENTS: ReadonlyArray<{ kind: NotifyKind; label: string; hint: string }> = [
  { kind: 'waiting', label: 'An agent is waiting on you', hint: 'It needs your approval to carry on.' },
  { kind: 'finished', label: 'An agent delivered or finished', hint: 'Shows what it did.' },
  { kind: 'anyRequest', label: 'Any new request', hint: 'Questions and suggestions that do not hold an agent up.' },
  { kind: 'errors', label: 'Errors and limits', hint: 'An agent crashes, Claude is signed out, or you near the 5-hour or weekly Max limit.' },
  { kind: 'milestones', label: 'Board items done', hint: 'A notification after every few items an agent marks done.' },
];

function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`tg${checked ? ' on' : ''}`} onClick={() => onChange(!checked)} />;
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="gs-sec" aria-label={title}>
      <div className="gs-sec-h">
        <h2>{title}</h2>
        {aside}
      </div>
      <div className="gs-card">{children}</div>
    </section>
  );
}

function Row({ label, hint, htmlFor, stack = false, children }: { label: string; hint?: ReactNode; htmlFor?: string; stack?: boolean; children?: ReactNode }) {
  return (
    <div className={`gs-row${stack ? ' stack' : ''}`}>
      <div className="gs-text">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span className="gs-label">{label}</span>}
        {hint && <p className="gs-hint">{hint}</p>}
      </div>
      {children !== undefined && <div className="gs-control">{children}</div>}
    </div>
  );
}

// ---------- Notifications ----------

function PermissionRow({ state, request, soundOn }: { state: PermissionState; request: () => Promise<PermissionState>; soundOn: boolean }) {
  if (state === 'unsupported') {
    return <div className="gs-perm warn">This browser cannot show desktop notifications. Sounds still play.</div>;
  }
  if (state === 'granted') {
    return (
      <div className="gs-perm ok">
        <span>
          <Icon name="check" /> Desktop notifications are allowed in this browser.
        </span>
        <button type="button" className="btn" onClick={() => sendTest(soundOn)}>
          Send a test
        </button>
      </div>
    );
  }
  if (state === 'denied') {
    return (
      <div className="gs-perm warn" role="status">
        <span>
          Desktop notifications are blocked for this site. To turn them on, click the icon at the left of the address bar, set Notifications to Allow, then reload this page. Sounds still play.
        </span>
      </div>
    );
  }
  return (
    <div className="gs-perm">
      <span>Desktop notifications are not allowed in this browser yet. Sounds still play.</span>
      <button type="button" className="btn solid" onClick={() => void request()}>
        Allow desktop notifications
      </button>
    </div>
  );
}

type SaveState = 'idle' | 'saving' | 'saved' | 'failed';
const SAVE_LABEL: Record<SaveState, string> = { idle: '', saving: 'saving…', saved: 'saved', failed: 'not saved' };

function NotificationsSection() {
  const saved = useStore((s) => s.settings?.notifications);
  const n = normalizeNotifications(saved);
  const [perm, requestPerm] = useNotificationPermission();
  const [save, setSave] = useState<SaveState>('idle');
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  /** Shows the change at once and saves it. The newest save wins; if it fails the page goes back to what it had. */
  const commit = (next: NotificationSettings) => {
    const before = useStore.getState().settings;
    if (before) useStore.setState({ settings: { ...before, notifications: next } });
    const mine = ++seq.current;
    setSave('saving');
    if (timer.current) clearTimeout(timer.current);
    saveNotifications(next)
      .then((res) => {
        if (mine !== seq.current) return;
        useStore.setState({ settings: { ...res, notifications: res.notifications ?? next } });
        setSave('saved');
      })
      .catch((e: unknown) => {
        if (mine !== seq.current) return;
        const cur = useStore.getState().settings;
        if (cur) useStore.setState({ settings: { ...cur, notifications: before?.notifications } });
        useStore.getState().showToast(`Could not save notification settings: ${e instanceof Error ? e.message : String(e)}`);
        setSave('failed');
      })
      .finally(() => {
        if (mine !== seq.current) return;
        timer.current = setTimeout(() => setSave('idle'), 2500);
      });
  };

  const setRule = (kind: NotifyKind, patch: Partial<{ enabled: boolean; sound: boolean }>) => {
    if (patch.sound === true) playChime(); // a click is a user gesture, so this also lets the browser start audio
    commit({ ...n, [kind]: { ...n[kind], ...patch } });
  };

  const [everyText, setEveryText] = useState(String(n.milestones.every));
  const editingEvery = useRef(false);
  useEffect(() => {
    if (!editingEvery.current) setEveryText(String(n.milestones.every));
  }, [n.milestones.every]);
  const commitEvery = () => {
    editingEvery.current = false;
    const every = clampEvery(everyText, n.milestones.every);
    setEveryText(String(every));
    if (every !== n.milestones.every) commit({ ...n, milestones: { ...n.milestones, every } });
  };

  const boardOn = n.milestones.enabled;

  return (
    <Section
      title="Notifications"
      aside={
        <span className={`mono save-state ${save}`} role="status">
          {SAVE_LABEL[save]}
        </span>
      }
    >
      <PermissionRow state={perm} request={requestPerm} soundOn={n.waiting.sound || n.finished.sound || n.anyRequest.sound || n.errors.sound || n.milestones.sound} />

      <div className="gs-grid" role="group" aria-label="Notify me when">
        <div className="gs-grid-h" aria-hidden="true">
          <span>Notify me when</span>
          <span>Notify</span>
          <span>Sound</span>
        </div>
        {EVENTS.map((e) => (
          <div key={e.kind} className="gs-ev">
            <div className="gs-text">
              <span className="gs-label">{e.label}</span>
              <p className="gs-hint">{e.hint}</p>
            </div>
            <Toggle checked={n[e.kind].enabled} label={`${e.label}: notify`} onChange={(enabled) => setRule(e.kind, { enabled })} />
            <Toggle checked={n[e.kind].sound} label={`${e.label}: sound`} disabled={!n[e.kind].enabled} onChange={(sound) => setRule(e.kind, { sound })} />
            {e.kind === 'milestones' && (
              <div className={`gs-sub${boardOn ? '' : ' off'}`}>
                <label className="gs-every">
                  <span>Every</span>
                  <input
                    className="txt num"
                    type="number"
                    inputMode="numeric"
                    min={BOARD_EVERY_MIN}
                    max={BOARD_EVERY_MAX}
                    value={everyText}
                    disabled={!boardOn}
                    aria-label="Notify after every this many done items"
                    onFocus={() => {
                      editingEvery.current = true;
                    }}
                    onChange={(ev) => setEveryText(ev.target.value)}
                    onBlur={commitEvery}
                    onKeyDown={(ev) => ev.key === 'Enter' && ev.currentTarget.blur()}
                  />
                  <span>{n.milestones.every === 1 ? 'item' : 'items'}</span>
                </label>
                <Segmented
                  label="Count items"
                  value={n.milestones.scope}
                  options={[
                    { value: 'team', label: 'Team-wide' },
                    { value: 'agent', label: 'Per agent' },
                  ]}
                  onChange={(scope) => commit({ ...n, milestones: { ...n.milestones, scope } })}
                />
              </div>
            )}
          </div>
        ))}
      </div>

      <Row label="When" hint={n.when === 'away' ? 'Only while this tab is hidden or another window has focus.' : 'Also while you are looking at the console.'} stack>
        <Segmented
          label="When to notify"
          value={n.when}
          options={[
            { value: 'away', label: "Only when I'm away" },
            { value: 'always', label: 'Always' },
          ]}
          onChange={(when) => commit({ ...n, when })}
        />
      </Row>
    </Section>
  );
}

// ---------- Team ----------

/** The models in MODELS, grouped Current / Older as ModelSelect groups them. A stored id outside the list still shows. */
function WorkerModelSelect({ id, value, disabled, onChange }: { id: string; value: string; disabled: boolean; onChange: (model: string) => void }) {
  const known = value === '' || findModel(value) !== undefined;
  return (
    <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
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
    </select>
  );
}

function TeamSection() {
  const settings = useStore((s) => s.settings);
  const messagePolicy = settings?.messagePolicy ?? 'anyone';
  const workspaceDir = settings?.workspaceDir ?? '';
  const maxConcurrent = settings?.maxConcurrentAgents;
  const updateSettings = useStore((s) => s.updateSettings);

  const [maxText, setMaxText] = useState(maxConcurrent === undefined ? '' : String(maxConcurrent));
  const editingMax = useRef(false);
  useEffect(() => {
    if (!editingMax.current) setMaxText(maxConcurrent === undefined ? '' : String(maxConcurrent));
  }, [maxConcurrent]);
  const commitMax = () => {
    editingMax.current = false;
    const n = Math.min(32, Math.max(1, Math.round(Number(maxText))));
    if (!Number.isFinite(n) || maxText.trim() === '') {
      setMaxText(maxConcurrent === undefined ? '' : String(maxConcurrent));
      return;
    }
    setMaxText(String(n));
    if (n !== maxConcurrent) void updateSettings({ maxConcurrentAgents: n });
  };

  const autoRounds = settings?.autoRounds;
  const [roundsText, setRoundsText] = useState(autoRounds === undefined ? '' : String(autoRounds));
  const editingRounds = useRef(false);
  useEffect(() => {
    if (!editingRounds.current) setRoundsText(autoRounds === undefined ? '' : String(autoRounds));
  }, [autoRounds]);
  const commitRounds = () => {
    editingRounds.current = false;
    const n = Math.min(AUTO_ROUNDS_MAX, Math.max(AUTO_ROUNDS_MIN, Math.round(Number(roundsText))));
    if (!Number.isFinite(n) || roundsText.trim() === '') {
      setRoundsText(autoRounds === undefined ? '' : String(autoRounds));
      return;
    }
    setRoundsText(String(n));
    if (n !== autoRounds) void updateSettings({ autoRounds: n });
  };

  return (
    <Section title="Team">
      <Row label="Worker model" htmlFor="gs-worker-model" hint="The model every worker an orchestrator spawns runs on.">
        <WorkerModelSelect id="gs-worker-model" value={settings?.workerModel ?? ''} disabled={settings === null} onChange={(workerModel) => void updateSettings({ workerModel })} />
      </Row>
      <Row label="Worker effort" hint="Lower effort is faster and uses fewer tokens; workers check their work less." stack>
        <EffortControl value={settings?.workerEffort ?? null} onChange={(workerEffort) => void updateSettings({ workerEffort })} />
      </Row>
      <Row label="Workers working at once" htmlFor="gs-max" hint="More workers than this wait for a free slot. Agents you talk to always run.">
        <input
          id="gs-max"
          className="txt num"
          type="number"
          inputMode="numeric"
          min={1}
          max={32}
          value={maxText}
          disabled={maxConcurrent === undefined}
          onFocus={() => {
            editingMax.current = true;
          }}
          onChange={(e) => setMaxText(e.target.value)}
          onBlur={commitMax}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </Row>
      <Row
        label="Rounds on its own"
        htmlFor="gs-rounds"
        hint="After an orchestrator delivers, it goes on with its own next step this many times, then waits for you. Every message from you starts the count again. 0: it always waits."
      >
        <input
          id="gs-rounds"
          className="txt num"
          type="number"
          inputMode="numeric"
          min={AUTO_ROUNDS_MIN}
          max={AUTO_ROUNDS_MAX}
          value={roundsText}
          disabled={autoRounds === undefined}
          onFocus={() => {
            editingRounds.current = true;
          }}
          onChange={(e) => setRoundsText(e.target.value)}
          onBlur={commitRounds}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </Row>
      <Row label="Agents can message" hint={MESSAGE_POLICY_OPTIONS.find((o) => o.value === messagePolicy)?.hint} stack>
        <Segmented
          full
          label="Agents can message"
          value={messagePolicy}
          options={MESSAGE_POLICY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          onChange={(value) => void updateSettings({ messagePolicy: value })}
        />
      </Row>
      <Row label="Workspace folder" hint="Where agents work, unless one has a folder of its own." stack>
        <div className="gs-folder">
          <span className="gs-path mono" title={workspaceDir}>
            {workspaceDir || '…'}
          </span>
          <button type="button" className="btn" disabled={workspaceDir === ''} onClick={() => useMenu.getState().openDialog({ kind: 'cwdAll' })}>
            Change…
          </button>
        </div>
      </Row>
    </Section>
  );
}

// ---------- Usage ----------

function UsageSection() {
  return (
    <Section title="Usage">
      <div className="gs-row stack">
        <CutoffSlider id="gs-cutoff" hint={`${CUTOFF_HINT} The control next to the usage bar sets the same thing.`} />
      </div>
    </Section>
  );
}

// ---------- Permissions ----------

function PermissionsSection() {
  const mode = useStore((s) => s.settings?.permissionMode);
  const updateSettings = useStore((s) => s.updateSettings);
  return (
    <Section title="Permissions">
      <div className="gs-radios" role="radiogroup" aria-label="Permissions">
        {allPermissionOptions(mode).map((o) => (
          <button key={o.mode} type="button" role="radio" aria-checked={o.mode === mode} className={`gs-radio${o.mode === mode ? ' on' : ''}`} onClick={() => void updateSettings({ permissionMode: o.mode as PermissionMode })}>
            <span className="gs-radio-dot" aria-hidden="true">
              {o.mode === mode && <Icon name="check" />}
            </span>
            <span className="gs-radio-text">
              <span className="gs-label">{o.label}</span>
              <span className="gs-hint">{o.hint}</span>
            </span>
          </button>
        ))}
      </div>
      <p className="gs-foot">The switch at the top of the window sets the same thing.</p>
    </Section>
  );
}

export function GlobalSettings() {
  const loaded = useStore((s) => s.settings !== null);
  return (
    <main className="main tab-view gs-main">
      <div className="gs-scroll">
        <div className="gs" data-loaded={loaded}>
          <header className="gs-head">
            <h1>Settings</h1>
            <p className="gs-hint">These apply to the whole console. Each agent&apos;s own settings are in its Settings tab.</p>
          </header>
          <PermissionsSection />
          <TeamSection />
          <UsageSection />
          <NotificationsSection />
        </div>
      </div>
    </main>
  );
}
