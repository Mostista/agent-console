import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  BRIEF_LIMIT_MAX,
  BRIEF_LIMIT_MIN,
  GATE_COMMAND_MAX,
  WORKER_MAX_TURNS_MAX,
  WORKER_MAX_TURNS_MIN,
  type EvaluatorMode,
  type GateMode,
  type MessagePolicy,
  type NotificationSettings,
  type OrchestratorAdvisor,
  type OrchestratorEffort,
  type OrchestratorModel,
  type OrchestratorTools,
  type OwnershipMode,
  type PermissionMode,
  type RepoDigestMode,
  type WorkerModelMode,
  type WorkerCap,
  type WorkerCacheTtl,
  type WorkerEffort,
} from '@console/shared';
import { clampEvery, MILESTONE_EVERY_MAX, MILESTONE_EVERY_MIN, normalizeNotifications, type NotifyKind } from '../lib/notifications';
import { playChime, sendTest, useNotificationPermission, type PermissionState } from '../lib/notificationsRuntime';
import { allPermissionOptions } from '../lib/models';
import { saveNotifications } from '../lib/settingsApi';
import { useMenu } from '../state/menuStore';
import { useStore } from '../state/store';
import { CUTOFF_HINT, CutoffSlider } from './CutoffSlider';
import { Icon } from './Icon';
import { Segmented } from './Segmented';

const MESSAGE_POLICY_OPTIONS: ReadonlyArray<{ value: MessagePolicy; label: string; hint: string }> = [
  { value: 'anyone', label: 'Anyone', hint: 'Every agent can message every other agent.' },
  { value: 'team', label: 'Their team', hint: 'An agent can message its orchestrator and the others under it. An agent with no orchestrator can message no one.' },
  { value: 'orchestrator', label: 'Only their orchestrator', hint: 'An agent can message only the orchestrator it reports to, which can message its own workers.' },
];

const EVENTS: ReadonlyArray<{ kind: NotifyKind; label: string; hint: string }> = [
  { kind: 'waiting', label: 'An agent is waiting on you', hint: 'It needs your approval to carry on.' },
  { kind: 'finished', label: 'An agent finished', hint: 'Shows what it did.' },
  { kind: 'anyRequest', label: 'Any new request', hint: 'Questions and suggestions that do not hold an agent up.' },
  { kind: 'errors', label: 'Errors and limits', hint: 'An agent crashes, or you near the 5-hour or weekly Max limit.' },
  { kind: 'milestones', label: 'Milestones', hint: 'A notification after every few milestones.' },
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

  const milestonesOn = n.milestones.enabled;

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
              <div className={`gs-sub${milestonesOn ? '' : ' off'}`}>
                <label className="gs-every">
                  <span>Every</span>
                  <input
                    className="txt num"
                    type="number"
                    inputMode="numeric"
                    min={MILESTONE_EVERY_MIN}
                    max={MILESTONE_EVERY_MAX}
                    value={everyText}
                    disabled={!milestonesOn}
                    aria-label="Notify after every this many milestones"
                    onFocus={() => {
                      editingEvery.current = true;
                    }}
                    onChange={(ev) => setEveryText(ev.target.value)}
                    onBlur={commitEvery}
                    onKeyDown={(ev) => ev.key === 'Enter' && ev.currentTarget.blur()}
                  />
                  <span>{n.milestones.every === 1 ? 'milestone' : 'milestones'}</span>
                </label>
                <Segmented
                  label="Count milestones"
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

// ---------- Agents ----------

function AgentsSection() {
  const messagePolicy = useStore((s) => s.settings?.messagePolicy ?? 'anyone');
  const workspaceDir = useStore((s) => s.settings?.workspaceDir ?? '');
  const maxConcurrent = useStore((s) => s.settings?.maxConcurrentAgents);
  const updateSettings = useStore((s) => s.updateSettings);
  const orchestratorModel = useStore((s) => s.settings?.orchestratorModel ?? 'claude-sonnet-5-5');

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

  return (
    <Section title="Agents">
      <Row label="Agents can message" hint={MESSAGE_POLICY_OPTIONS.find((o) => o.value === messagePolicy)?.hint} stack>
        <Segmented
          full
          label="Agents can message"
          value={messagePolicy}
          options={MESSAGE_POLICY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          onChange={(value) => void updateSettings({ messagePolicy: value })}
        />
      </Row>
      <Row label="Orchestrator model" hint="Model for new orchestrators; an agent's own model setting wins." stack>
        <Segmented full label="Orchestrator model" value={orchestratorModel} options={ORCHESTRATOR_MODEL_OPTIONS} onChange={(value) => void updateSettings({ orchestratorModel: value })} />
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
      <Row label="Agents working at once" htmlFor="gs-max" hint="Others wait for a free slot.">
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
      <div className="gs-row stack">
        <CutoffSlider id="gs-cutoff" hint={`${CUTOFF_HINT} The control next to the usage bar sets the same thing.`} />
      </div>
    </Section>
  );
}

// ---------- Team ----------

const TEAM_TOGGLES: ReadonlyArray<{ key: 'teamActions' | 'autoRevive' | 'rosterReminders' | 'stallRule' | 'claimGuard' | 'teamShapes' | 'finishWaits'; label: string; hint?: string; on?: boolean }> = [
  { key: 'teamActions', label: 'Orchestrators may retire their workers' },
  { key: 'autoRevive', label: 'Messaging a retired worker revives it' },
  { key: 'rosterReminders', label: 'Roster reminders', hint: 'A one-line roster after each worker report and a nudge when the whole team is idle.' },
  { key: 'stallRule', label: 'Stall rule', hint: 'Two orchestrator turns with no board, file or worker change get one nudge.' },
  { key: 'claimGuard', label: 'Claim guard', hint: 'An orchestrator saying it is done while a worker is still working gets one nudge.' },
  { key: 'finishWaits', label: 'Finish waits for workers', hint: "A finish while own workers are running answers 'waiting' instead of an error." },
  { key: 'teamShapes', label: 'Team shapes', hint: 'The team tool can return the three team shapes, and the playbook points to them.', on: false },
];

function TeamSection() {
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  return (
    <Section title="Team">
      {TEAM_TOGGLES.map((t) => (
        <Row key={t.key} label={t.label} hint={t.hint}>
          <Toggle checked={settings?.[t.key] ?? t.on ?? true} label={t.label} disabled={settings === null} onChange={(next) => void updateSettings({ [t.key]: next })} />
        </Row>
      ))}
    </Section>
  );
}

// ---------- Token savers ----------

const ORCHESTRATOR_TOOL_OPTIONS: ReadonlyArray<{ value: OrchestratorTools; label: string }> = [
  { value: 'full', label: 'Full' },
  { value: 'coordinator', label: 'Coordinator' },
];
const CACHE_TTL_OPTIONS: ReadonlyArray<{ value: WorkerCacheTtl; label: string }> = [
  { value: '1h', label: '1 hour' },
  { value: '5m', label: '5 minutes' },
];

const ORCH_CACHE_TTL_OPTIONS: ReadonlyArray<{ value: WorkerCacheTtl; label: string }> = CACHE_TTL_OPTIONS;
const EFFORT_OPTIONS: ReadonlyArray<{ value: OrchestratorEffort; label: string }> = [
  { value: 'default', label: 'Default' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
];
const ADVISOR_OPTIONS: ReadonlyArray<{ value: OrchestratorAdvisor; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'opus', label: 'Opus' },
];
const WORKER_EFFORT_OPTIONS: ReadonlyArray<{ value: WorkerEffort; label: string }> = EFFORT_OPTIONS;
const ORCHESTRATOR_MODEL_OPTIONS: ReadonlyArray<{ value: OrchestratorModel; label: string }> = [
  { value: 'claude-opus-5-5', label: 'Opus 5.5' },
  { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
];
const EVALUATOR_OPTIONS: ReadonlyArray<{ value: EvaluatorMode; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'firstFinish', label: 'First finish' },
];
const GATE_OPTIONS: ReadonlyArray<{ value: GateMode; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'report', label: 'On report' },
  { value: 'report+finish', label: 'Report + finish' },
];
const OWNERSHIP_OPTIONS: ReadonlyArray<{ value: OwnershipMode; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'warn', label: 'Warn' },
  { value: 'block', label: 'Block' },
];

const WORKER_CAP_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '0', label: 'Off' },
  { value: '1', label: '1' },
  { value: '2', label: '2' },
  { value: '3', label: '3' },
  { value: '6', label: '6' },
];
const REPO_DIGEST_OPTIONS: ReadonlyArray<{ value: RepoDigestMode; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'outline', label: 'Outline' },
];
const WORKER_MODEL_OPTIONS: ReadonlyArray<{ value: WorkerModelMode; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
];

/** 0 stays 0 (off); 1-299 round up to the minimum; above the maximum clamps. */
export function clampBriefLimit(n: number): number {
  const v = Math.round(n);
  if (v <= 0) return 0;
  return Math.min(BRIEF_LIMIT_MAX, Math.max(BRIEF_LIMIT_MIN, v));
}

/** 0 stays 0 (off); 1-4 round up to the minimum; above the maximum clamps. */
export function clampTurnLimit(n: number): number {
  const v = Math.round(n);
  if (v <= 0) return 0;
  return Math.min(WORKER_MAX_TURNS_MAX, Math.max(WORKER_MAX_TURNS_MIN, v));
}

function TokenSaversSection() {
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  const turnLimit = settings?.workerMaxTurns;
  const [turnText, setTurnText] = useState(turnLimit === undefined ? '' : String(turnLimit));
  const editingTurns = useRef(false);
  useEffect(() => {
    if (!editingTurns.current) setTurnText(turnLimit === undefined ? '' : String(turnLimit));
  }, [turnLimit]);
  const commitTurns = () => {
    editingTurns.current = false;
    if (turnText.trim() === '' || !Number.isFinite(Number(turnText))) {
      setTurnText(turnLimit === undefined ? '' : String(turnLimit));
      return;
    }
    const n = clampTurnLimit(Number(turnText));
    setTurnText(String(n));
    if (n !== turnLimit) void updateSettings({ workerMaxTurns: n });
  };

  const briefLimit = settings?.briefLimit;
  const [briefText, setBriefText] = useState(briefLimit === undefined ? '' : String(briefLimit));
  const editingBrief = useRef(false);
  useEffect(() => {
    if (!editingBrief.current) setBriefText(briefLimit === undefined ? '' : String(briefLimit));
  }, [briefLimit]);
  const commitBrief = () => {
    editingBrief.current = false;
    if (briefText.trim() === '' || !Number.isFinite(Number(briefText))) {
      setBriefText(briefLimit === undefined ? '' : String(briefLimit));
      return;
    }
    const n = clampBriefLimit(Number(briefText));
    setBriefText(String(n));
    if (n !== briefLimit) void updateSettings({ briefLimit: n });
  };

  const tools = settings?.tokenTools ?? { caveman: false, rtk: false };
  const rtkMissing = settings?.tokenToolsStatus?.rtk === 'missing';
  const loading = settings === null;
  return (
    <Section title="Token savers">
      <Row label="Orchestrator tools" hint="Coordinator: Read, Glob, Grep, Bash only; the orchestrator plans and checks, workers write." stack>
        <Segmented
          full
          label="Orchestrator tools"
          value={settings?.orchestratorTools ?? 'coordinator'}
          options={ORCHESTRATOR_TOOL_OPTIONS}
          onChange={(value) => void updateSettings({ orchestratorTools: value })}
        />
      </Row>
      <Row label="Worker cache TTL" hint="5m is cheaper per request for workers that keep calling tools." stack>
        <Segmented full label="Worker cache TTL" value={settings?.workerCacheTtl ?? '5m'} options={CACHE_TTL_OPTIONS} onChange={(value) => void updateSettings({ workerCacheTtl: value })} />
      </Row>
      <Row label="Orchestrator cache TTL" hint="5m is cheaper per request for an orchestrator that keeps calling tools; 1 hour survives long pauses." stack>
        <Segmented full label="Orchestrator cache TTL" value={settings?.orchestratorCacheTtl ?? '1h'} options={ORCH_CACHE_TTL_OPTIONS} onChange={(value) => void updateSettings({ orchestratorCacheTtl: value })} />
      </Row>
      <Row label="Orchestrator effort" hint="Sets the thinking effort of orchestrators that have none of their own." stack>
        <Segmented full label="Orchestrator effort" value={settings?.orchestratorEffort ?? 'low'} options={EFFORT_OPTIONS} onChange={(value) => void updateSettings({ orchestratorEffort: value })} />
      </Row>
      <Row label="Orchestrator advisor" hint="A Sonnet orchestrator may consult Opus, if the CLI offers it in headless runs." stack>
        <Segmented full label="Orchestrator advisor" value={settings?.orchestratorAdvisor ?? 'off'} options={ADVISOR_OPTIONS} onChange={(value) => void updateSettings({ orchestratorAdvisor: value })} />
      </Row>
      <Row label="Ask the advisor" hint="With the advisor on, the playbook asks for one advisor call before the plan and one before finish.">
        <Toggle checked={settings?.advisorPrompt ?? false} label="Ask the advisor" disabled={loading} onChange={(next) => void updateSettings({ advisorPrompt: next })} />
      </Row>
      <Row label="Worker effort" hint="Thinking effort for workers whose config has none." stack>
        <Segmented full label="Worker effort" value={settings?.workerEffort ?? 'default'} options={WORKER_EFFORT_OPTIONS} onChange={(value) => void updateSettings({ workerEffort: value })} />
      </Row>
      <Row label="Automatic board" hint="Spawning with items sets owner and doing, finish closes them, and the orchestrator skips solo board turns.">
        <Toggle checked={settings?.boardAuto ?? true} label="Automatic board" disabled={loading} onChange={(next) => void updateSettings({ boardAuto: next })} />
      </Row>
      <Row label="Text-first checks" hint="Agents check the app with text or the DOM first, and take at most one small screenshot.">
        <Toggle checked={settings?.textFirstChecks ?? true} label="Text-first checks" disabled={loading} onChange={(next) => void updateSettings({ textFirstChecks: next })} />
      </Row>
      <Row label="Brief length limit" htmlFor="gs-brief" hint={`0 is off. Otherwise ${BRIEF_LIMIT_MIN} to ${BRIEF_LIMIT_MAX} characters; the spawn reply says when a brief is over it.`}>
        <input
          id="gs-brief"
          className="txt num"
          type="number"
          inputMode="numeric"
          min={0}
          max={BRIEF_LIMIT_MAX}
          value={briefText}
          disabled={loading}
          onFocus={() => {
            editingBrief.current = true;
          }}
          onChange={(e) => setBriefText(e.target.value)}
          onBlur={commitBrief}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </Row>
      <Row label="Worker turn limit" htmlFor="gs-turns" hint={`0 is off. Otherwise ${WORKER_MAX_TURNS_MIN} to ${WORKER_MAX_TURNS_MAX} turns per task; the report says when a worker stopped at it.`}>
        <input
          id="gs-turns"
          className="txt num"
          type="number"
          inputMode="numeric"
          min={0}
          max={WORKER_MAX_TURNS_MAX}
          value={turnText}
          disabled={loading}
          onFocus={() => {
            editingTurns.current = true;
          }}
          onChange={(e) => setTurnText(e.target.value)}
          onBlur={commitTurns}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </Row>
      <Row label="Caveman terse style for workers" hint="Workers answer in short sentences. Applies to workers started or restarted afterwards.">
        <Toggle checked={tools.caveman} label="Caveman terse style for workers" disabled={loading} onChange={(next) => void updateSettings({ tokenTools: { ...tools, caveman: next } })} />
      </Row>
      <Row label="rtk Bash filter" hint={rtkMissing ? 'rtk.exe not found. Install rtk or set RTK_PATH, then restart the console.' : 'Shortens Bash output before agents read it.'}>
        <Toggle checked={tools.rtk} label="rtk Bash filter" disabled={loading} onChange={(next) => void updateSettings({ tokenTools: { ...tools, rtk: next } })} />
      </Row>
    </Section>
  );
}

// ---------- Quality gates ----------

function QualityGatesSection() {
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  const loading = settings === null;
  const saved = settings?.gateCommand;
  const [command, setCommand] = useState(saved ?? '');
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setCommand(saved ?? '');
  }, [saved]);
  const commitCommand = () => {
    editing.current = false;
    const next = command.trim();
    setCommand(next);
    if (next !== saved) void updateSettings({ gateCommand: next });
  };
  return (
    <Section title="Quality gates">
      <Row label="Typed report" hint="Workers report under Done, Verified, Files, Open, For siblings; a missing Verified gets one bounce.">
        <Toggle checked={settings?.briefSchema ?? true} label="Typed report" disabled={loading} onChange={(next) => void updateSettings({ briefSchema: next })} />
      </Row>
      <Row label="Gate" hint="Runs the brief's check command when a worker reports, and the team command when the orchestrator finishes." stack>
        <Segmented full label="Gate" value={settings?.gate ?? 'report'} options={GATE_OPTIONS} onChange={(value) => void updateSettings({ gate: value })} />
      </Row>
      <Row label="Gate command" htmlFor="gs-gate-cmd" hint="Runs when the orchestrator finishes and the gate is on Report + finish. Empty runs nothing.">
        <input
          id="gs-gate-cmd"
          className="txt"
          type="text"
          maxLength={GATE_COMMAND_MAX}
          value={command}
          disabled={loading}
          onFocus={() => {
            editing.current = true;
          }}
          onChange={(e) => setCommand(e.target.value)}
          onBlur={commitCommand}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </Row>
      <Row label="File ownership" hint="A worker writing outside the files its brief owns is warned, or blocked." stack>
        <Segmented full label="File ownership" value={settings?.ownership ?? 'block'} options={OWNERSHIP_OPTIONS} onChange={(value) => void updateSettings({ ownership: value })} />
      </Row>
      <Row label="Review workers" hint="Orchestrators may spawn a read-only reviewer that answers PASS or FIX with up to five findings.">
        <Toggle checked={settings?.reviewWorkers ?? false} label="Review workers" disabled={loading} onChange={(next) => void updateSettings({ reviewWorkers: next })} />
      </Row>
      <Row label="Reviewers must run" hint="A reviewer gets the check command and a headless page check; PASS without a run becomes FIX.">
        <Toggle checked={settings?.reviewerRuns ?? true} label="Reviewers must run" disabled={loading} onChange={(next) => void updateSettings({ reviewerRuns: next })} />
      </Row>
      <Row label="Evaluator" hint="On the first finish a fresh read-only Sonnet process checks the brief against the files; misses refuse that finish once." stack>
        <Segmented full label="Evaluator" value={settings?.evaluator ?? 'off'} options={EVALUATOR_OPTIONS} onChange={(value) => void updateSettings({ evaluator: value })} />
      </Row>
      <Row label="Test writer" hint="Orchestrators may spawn a worker that writes an acceptance script from the brief and contract alone.">
        <Toggle checked={settings?.testWriter ?? false} label="Test writer" disabled={loading} onChange={(next) => void updateSettings({ testWriter: next })} />
      </Row>
    </Section>
  );
}

// ---------- Spawn discipline ----------

function SpawnDisciplineSection() {
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  const loading = settings === null;
  return (
    <Section title="Spawn discipline">
      <Row label="Scaling rules" hint="The playbook says when to do the task alone, when one worker is enough, and when two or three fit.">
        <Toggle checked={settings?.scalingRules ?? false} label="Scaling rules" disabled={loading} onChange={(next) => void updateSettings({ scalingRules: next })} />
      </Row>
      <Row label="Worker cap" hint="Most live workers an orchestrator may have. A spawn past it starts nobody and says so; retire a worker to make room." stack>
        <Segmented
          full
          label="Worker cap"
          value={String(settings?.workerCap ?? 0)}
          options={WORKER_CAP_OPTIONS}
          onChange={(value) => void updateSettings({ workerCap: Number(value) as WorkerCap })}
        />
      </Row>
      <Row label="Red-first check" hint="Runs a brief's check before the worker starts. A check that already passes, or cannot run, is reported to the orchestrator.">
        <Toggle checked={settings?.redFirstCheck ?? false} label="Red-first check" disabled={loading} onChange={(next) => void updateSettings({ redFirstCheck: next })} />
      </Row>
      <Row label="Done evidence" hint="With the typed report on, a worker's first report must show what it ran and saw for each Done-when bullet; a miss bounces once.">
        <Toggle checked={settings?.doneEvidence ?? false} label="Done evidence" disabled={loading} onChange={(next) => void updateSettings({ doneEvidence: next })} />
      </Row>
      <Row label="Finish nudge" hint="An agent working alone that stops without calling finish gets one reminder.">
        <Toggle checked={settings?.finishNudge ?? true} label="Finish nudge" disabled={loading} onChange={(next) => void updateSettings({ finishNudge: next })} />
      </Row>
      <Row label="Repo digest" hint="Outline puts the files, exports and test command of a non-empty work folder into each worker's brief." stack>
        <Segmented full label="Repo digest" value={settings?.repoDigest ?? 'off'} options={REPO_DIGEST_OPTIONS} onChange={(value) => void updateSettings({ repoDigest: value })} />
      </Row>
    </Section>
  );
}

// ---------- Team cost ----------

function TeamCostSection() {
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  const loading = settings === null;
  return (
    <Section title="Team cost">
      <Row label="Worker model" hint="Auto lets the orchestrator choose. Haiku workers cost far less per token and use more tokens." stack>
        <Segmented full label="Worker model" value={settings?.workerModel ?? 'auto'} options={WORKER_MODEL_OPTIONS} onChange={(value) => void updateSettings({ workerModel: value })} />
      </Row>
      <Row label="Workers write with Write" hint="Workers are told to create files with the Write tool, not through a Bash heredoc.">
        <Toggle checked={settings?.workerWriteHint ?? false} label="Workers write with Write" disabled={loading} onChange={(next) => void updateSettings({ workerWriteHint: next })} />
      </Row>
      <Row label="Workers use the check helper" hint="Build workers get the console's page check and are told to use it instead of finding a browser.">
        <Toggle checked={settings?.workerCheckHint ?? false} label="Workers use the check helper" disabled={loading} onChange={(next) => void updateSettings({ workerCheckHint: next })} />
      </Row>
      <Row label="Short worker reports" hint="Workers report what was done, what was verified and what is open, in a few lines.">
        <Toggle checked={settings?.briefReports ?? false} label="Short worker reports" disabled={loading} onChange={(next) => void updateSettings({ briefReports: next })} />
      </Row>
      <Row label="Verify once" hint="The orchestrator checks the finished whole once and does not re-check what a worker verified.">
        <Toggle checked={settings?.verifyOnce ?? false} label="Verify once" disabled={loading} onChange={(next) => void updateSettings({ verifyOnce: next })} />
      </Row>
      <Row label="Retire at the end" hint="The orchestrator retires its workers in one call at the end, not one by one.">
        <Toggle checked={settings?.lateRetire ?? false} label="Retire at the end" disabled={loading} onChange={(next) => void updateSettings({ lateRetire: next })} />
      </Row>
      <Row label="Batch worker reports" hint="Reports are held until every running worker has reported, then delivered together.">
        <Toggle checked={settings?.reportBatch ?? false} label="Batch worker reports" disabled={loading} onChange={(next) => void updateSettings({ reportBatch: next })} />
      </Row>
      <Row label="Attach the request to briefs" hint="The console appends the user's request to each brief, so the orchestrator writes only the piece.">
        <Toggle checked={settings?.briefAttach ?? false} label="Attach the request to briefs" disabled={loading} onChange={(next) => void updateSettings({ briefAttach: next })} />
      </Row>
      <Row label="Lean team" hint="The orchestrator groups the pieces into as few workers as keeps their files disjoint, instead of one worker per piece.">
        <Toggle checked={settings?.leanTeam ?? false} label="Lean team" disabled={loading} onChange={(next) => void updateSettings({ leanTeam: next })} />
      </Row>
      <Row label="Long Bash commands" hint="A command too long for Git Bash on Windows is moved into a file and run from there, instead of failing and being sent again.">
        <Toggle checked={settings?.longBashFix ?? false} label="Long Bash commands" disabled={loading} onChange={(next) => void updateSettings({ longBashFix: next })} />
      </Row>
      <Row label="Workers write lean code" hint="Workers are told to write the smallest code that meets the brief, with no extras.">
        <Toggle checked={settings?.workerLeanCode ?? false} label="Workers write lean code" disabled={loading} onChange={(next) => void updateSettings({ workerLeanCode: next })} />
      </Row>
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
          <NotificationsSection />
          <AgentsSection />
          <TeamSection />
          <QualityGatesSection />
          <SpawnDisciplineSection />
          <TeamCostSection />
          <TokenSaversSection />
          <PermissionsSection />
        </div>
      </div>
    </main>
  );
}
