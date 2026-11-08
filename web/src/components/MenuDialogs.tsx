import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { CwdCheckResponse, TalkTarget } from '@console/shared';
import { deleteAgents, finishAgents, runBatch, startFreshSession } from '../lib/agentActions';
import { api, ApiRequestError } from '../lib/api';
import { commonValue } from '../lib/menuDefs';
import { finishNeedsConfirm } from '../lib/shelfLogic';
import { useMenu, type DialogState } from '../state/menuStore';
import { useShelf } from '../state/shelfStore';
import { useStore } from '../state/store';
import { Icon } from './Icon';
import { Sprite } from './Sprite';
import { SpritePicker } from './SpritePicker';

const errText = (e: unknown): string => (e instanceof ApiRequestError || e instanceof Error ? e.message : String(e));

interface ShellProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Right side of the footer: the buttons. */
  actions: ReactNode;
  /** Left side of the footer: a note or an error. */
  note?: ReactNode;
  onSubmit?: () => void;
}

/** A small modal built from the New agent form's shell (scrim, head, body, foot). Esc and a click outside close it. */
function Shell({ title, onClose, children, actions, note, onSubmit }: ShellProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit?.();
  };
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal sm" role="dialog" aria-modal="true" aria-label={title} onSubmit={submit}>
        <div className="m-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        <div className="m-body d-body">{children}</div>
        <div className="m-foot">
          <span className="d-note">{note}</span>
          <span className="m-actions">{actions}</span>
        </div>
      </form>
    </div>
  );
}

const Cancel = ({ onClose }: { onClose: () => void }) => (
  <button type="button" className="btn" onClick={onClose}>
    Cancel
  </button>
);

// ---------------------------------------------------------------------------------------------------------------

function ConfirmDialog({
  title,
  body,
  confirm,
  danger,
  onClose,
  onConfirm,
}: {
  title: string;
  body: ReactNode;
  confirm: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    await onConfirm();
    onClose();
  };
  return (
    <Shell
      title={title}
      onClose={onClose}
      onSubmit={() => void go()}
      actions={
        <>
          <Cancel onClose={onClose} />
          <button type="submit" className={`btn solid${danger ? ' danger' : ''}`} disabled={busy} autoFocus>
            {confirm}
          </button>
        </>
      }
    >
      {body}
    </Shell>
  );
}

function DeleteDialog({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const names = useStore(useShallow((s) => ids.map((id) => s.agents[id]?.config.name).filter((n): n is string => n !== undefined)));
  const one = names.length === 1;
  return (
    <ConfirmDialog
      title={one ? `Delete ${names[0]}?` : `Delete ${names.length} agents?`}
      confirm={one ? 'Delete' : `Delete ${names.length} agents`}
      danger
      onClose={onClose}
      onConfirm={() => deleteAgents(ids)}
      body={
        one ? (
          <p className="d-text">Its chat history is archived. It stops now, and any agent that reported to it will report to nobody.</p>
        ) : (
          <>
            <p className="d-text">These agents stop now. Their chat history is archived. Agents that reported to them will report to nobody.</p>
            <ul className="d-list">
              {names.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </>
        )
      }
    />
  );
}

function FreshDialog({ agentId, onClose }: { agentId: string; onClose: () => void }) {
  const name = useStore((s) => s.agents[agentId]?.config.name ?? 'this agent');
  return (
    <ConfirmDialog
      title="Start a fresh session?"
      confirm="Start fresh"
      onClose={onClose}
      onConfirm={() => startFreshSession(agentId)}
      body={
        <p className="d-text">
          Clears {name === 'this agent' ? name : `${name}'s`} memory. Settings stay. The old session stays readable in the chat.
        </p>
      }
    />
  );
}

// ---------------------------------------------------------------------------------------------------------------

/** "Mark as finished" for a working agent: it has to be stopped first. */
function FinishDialog({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const picked = useStore(useShallow((s) => ids.map((id) => s.agents[id]).filter((a) => a !== undefined)));
  const working = picked.filter(finishNeedsConfirm);
  const one = picked.length === 1;
  return (
    <ConfirmDialog
      title={one ? 'Stop its current work and finish?' : `Finish ${picked.length} agents?`}
      confirm={one ? 'Stop and finish' : `Finish ${picked.length} agents`}
      onClose={onClose}
      onConfirm={() => finishAgents(ids, true)}
      body={
        one ? (
          <p className="d-text">{picked[0]?.config.name} is working now. It moves to Completed, and Revive brings it back with the same conversation.</p>
        ) : (
          <>
            <p className="d-text">
              {working.length === 1 ? '1 of them is' : `${working.length} of them are`} working and will be stopped. They move to Completed, and Revive brings each back with the same conversation.
            </p>
            <ul className="d-list">
              {picked.map((a) => (
                <li key={a.config.id}>
                  {a.config.name}
                  {finishNeedsConfirm(a) ? ' (working)' : ''}
                </li>
              ))}
            </ul>
          </>
        )
      }
    />
  );
}

// ---------------------------------------------------------------------------------------------------------------

/** The sprite of one agent, read on its own so the list does not follow every agent update. */
function TargetSprite({ id }: { id: string }) {
  const sprite = useStore((s) => s.agents[id]?.config.sprite ?? 'knight');
  return <Sprite sprite={sprite} size={16} />;
}

function TalkDialog({ agentId, onClose }: { agentId: string; onClose: () => void }) {
  const name = useStore((s) => s.agents[agentId]?.config.name ?? 'agent');
  const [targets, setTargets] = useState<TalkTarget[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .talkTargets(agentId)
      .then((t) => {
        if (!live) return;
        setTargets(t);
        setPicked(t.find((x) => x.allowed)?.id ?? t[0]?.id ?? null);
      })
      .catch((e) => live && setError(errText(e)));
    return () => {
      live = false;
    };
  }, [agentId]);

  const target = targets?.find((t) => t.id === picked) ?? null;
  const blocked = target !== null && !target.allowed;
  const send = async () => {
    if (!target || blocked || topic.trim() === '' || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.talk(agentId, target.id, topic.trim());
      onClose();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };

  return (
    <Shell
      title={`${name}: talk to another agent`}
      onClose={onClose}
      onSubmit={() => void send()}
      note={error ? <span className="m-err" role="alert">{error}</span> : <>Tells {name} to use the message tool. It costs a turn.</>}
      actions={
        <>
          <Cancel onClose={onClose} />
          <button type="submit" className="btn solid" disabled={!target || blocked || topic.trim() === '' || busy}>
            {busy ? 'Sending…' : 'Send'}
          </button>
        </>
      }
    >
      <div className="set-sec">
        <div className="set-l">
          <span id="talk-target-l">Talk to</span>
        </div>
        {targets === null ? (
          <p className="d-text dim">{error ? '' : 'Loading…'}</p>
        ) : targets.length === 0 ? (
          <p className="d-text dim">There is no other agent.</p>
        ) : (
          <div className="pick-list" role="radiogroup" aria-labelledby="talk-target-l">
            {targets.map((t) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={t.id === picked}
                className={`pick${t.id === picked ? ' on' : ''}${t.allowed ? '' : ' no'}`}
                onClick={() => setPicked(t.id)}
              >
                <TargetSprite id={t.id} />
                <span className="pick-n">{t.name}</span>
                {!t.allowed && <span className="pick-tag">not allowed</span>}
                <span className="o-check">{t.id === picked && <Icon name="check" />}</span>
              </button>
            ))}
          </div>
        )}
        {blocked && target && (
          <p className="d-block" role="alert">
            {target.reason}
          </p>
        )}
      </div>
      <div className="set-sec last">
        <div className="set-l">
          <label htmlFor="talk-topic">About</label>
        </div>
        <textarea id="talk-topic" className="sp short" value={topic} maxLength={2000} placeholder="What should they discuss?" autoFocus onChange={(e) => setTopic(e.target.value)} />
      </div>
    </Shell>
  );
}

function MessageDialog({ title, note, placeholder, send, onClose }: { title: string; note: string; placeholder: string; send: (text: string) => Promise<string | null>; onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    if (text.trim() === '' || busy) return;
    setBusy(true);
    setError(null);
    const err = await send(text.trim());
    if (err) {
      setError(err);
      setBusy(false);
    } else onClose();
  };
  return (
    <Shell
      title={title}
      onClose={onClose}
      onSubmit={() => void go()}
      note={error ? <span className="m-err" role="alert">{error}</span> : note}
      actions={
        <>
          <Cancel onClose={onClose} />
          <button type="submit" className="btn solid" disabled={text.trim() === '' || busy}>
            {busy ? 'Sending…' : 'Send'}
          </button>
        </>
      }
    >
      <div className="set-sec last">
        <textarea
          className="sp"
          value={text}
          maxLength={4000}
          placeholder={placeholder}
          aria-label="Message"
          autoFocus
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void go();
          }}
        />
      </div>
    </Shell>
  );
}

function TeamDialog({ agentId, onClose }: { agentId: string; onClose: () => void }) {
  const name = useStore((s) => s.agents[agentId]?.config.name ?? 'the orchestrator');
  const teamNames = useStore(useShallow((s) => Object.values(s.agents).filter((a) => a.config.reportsTo === agentId).map((a) => a.config.name)));
  return (
    <MessageDialog
      title={`${name}: message its team`}
      note={teamNames.length > 0 ? `${name} sends it to ${teamNames.join(', ')}.` : 'Nobody reports to this orchestrator yet.'}
      placeholder="What should the team hear?"
      onClose={onClose}
      send={async (text) => {
        try {
          await api.teamMessage(agentId, text);
          return null;
        } catch (e) {
          return errText(e);
        }
      }}
    />
  );
}

function MessageAllDialog({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  return (
    <MessageDialog
      title={`Message ${ids.length} agents`}
      note="Sent as your message to each. A paused agent holds it until you resume."
      placeholder="What do you want to tell them?"
      onClose={onClose}
      send={async (text) => {
        const results = await runBatch(ids, { action: 'message', text }, 'Messaging');
        return results.length === 0 ? 'Could not send.' : null;
      }}
    />
  );
}

// ---------------------------------------------------------------------------------------------------------------

/** Debounced server check of a typed folder path: ok / missing (offer to create) / invalid (with the reason). */
function useFolderCheck(value: string): { check: CwdCheckResponse | null; checking: boolean } {
  const [check, setCheck] = useState<CwdCheckResponse | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    if (value.trim() === '') {
      setCheck(null);
      setChecking(false);
      return;
    }
    let live = true;
    setChecking(true);
    const t = setTimeout(() => {
      api
        .checkCwd(value)
        .then((r) => live && setCheck(r))
        .catch((e) => live && setCheck({ status: 'invalid', path: null, message: errText(e) }))
        .finally(() => live && setChecking(false));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [value]);
  return { check, checking };
}

function FolderField({ value, onChange, check, checking }: { value: string; onChange: (v: string) => void; check: CwdCheckResponse | null; checking: boolean }) {
  return (
    <div className="set-sec last">
      <div className="set-l">
        <label htmlFor="cwd-input">Folder</label>
        <span className="h">a full path</span>
      </div>
      <input id="cwd-input" className="txt mono" value={value} spellCheck={false} autoComplete="off" autoFocus placeholder="C:\projects\my-app" onChange={(e) => onChange(e.target.value)} />
      <p className={`d-status ${checking ? '' : (check?.status ?? '')}`} role="status">
        {checking
          ? 'Checking…'
          : check?.status === 'ok'
            ? 'Folder found.'
            : check?.status === 'missing'
              ? 'This folder does not exist yet. You can create it.'
              : (check?.message ?? '')}
      </p>
    </div>
  );
}

function CwdDialog({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const globalDir = useStore((s) => s.settings?.workspaceDir ?? '');
  const picked = useStore(useShallow((s) => ids.map((id) => s.agents[id]).filter((a) => a !== undefined)));
  const shared = commonValue(picked.map((a) => a.config.cwd));
  const anyCustom = picked.some((a) => a.config.cwd !== null);
  const [value, setValue] = useState(shared ?? globalDir);
  const { check, checking } = useFolderCheck(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const one = picked.length === 1 ? picked[0]!.config.name : null;

  const apply = async (path: string | null) => {
    setBusy(true);
    setError(null);
    try {
      if (ids.length === 1) await api.setCwd(ids[0]!, path, check?.status === 'missing');
      else {
        const results = await runBatch(ids, { action: 'cwd', path, create: check?.status === 'missing' }, 'Changing the folder');
        if (results.length === 0) throw new Error('Could not change the folder.');
      }
      onClose();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };

  const usable = check?.status === 'ok' || check?.status === 'missing';
  return (
    <Shell
      title={one ? `${one}: working folder` : `Working folder for ${ids.length} agents`}
      onClose={onClose}
      onSubmit={() => usable && !busy && void apply(value.trim())}
      note={error ? <span className="m-err" role="alert">{error}</span> : <>Applies from {ids.length === 1 ? 'its' : 'their'} next message. The conversation continues.</>}
      actions={
        <>
          {anyCustom && (
            <button type="button" className="btn" disabled={busy} onClick={() => void apply(null)} title="Remove the folder set on the agent and use the shared workspace folder">
              Use shared folder
            </button>
          )}
          <Cancel onClose={onClose} />
          <button type="submit" className="btn solid" disabled={!usable || busy || checking}>
            {check?.status === 'missing' ? 'Create folder and use' : 'Use folder'}
          </button>
        </>
      }
    >
      <FolderField value={value} onChange={setValue} check={check} checking={checking} />
    </Shell>
  );
}

function CwdAllDialog({ onClose }: { onClose: () => void }) {
  const globalDir = useStore((s) => s.settings?.workspaceDir ?? '');
  const custom = useStore((s) => Object.values(s.agents).filter((a) => a.config.cwd !== null).length);
  const count = useStore((s) => Object.keys(s.agents).length);
  const [value, setValue] = useState(globalDir);
  const { check, checking } = useFolderCheck(value);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const usable = check?.status === 'ok' || check?.status === 'missing';

  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      const path = value.trim();
      await api.workspaceAll(path, check?.status === 'missing');
      const settings = useStore.getState().settings;
      useStore.setState({ settings: settings ? { ...settings, workspaceDir: check?.path ?? path } : settings });
      onClose();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
      setConfirming(false);
    }
  };

  if (confirming) {
    return (
      <Shell
        title="Change the folder for all agents?"
        onClose={onClose}
        onSubmit={() => void apply()}
        actions={
          <>
            <button type="button" className="btn" onClick={() => setConfirming(false)} disabled={busy}>
              Back
            </button>
            <button type="submit" className="btn solid" disabled={busy} autoFocus>
              Change for all agents
            </button>
          </>
        }
      >
        <p className="d-text">
          This sets the shared workspace folder to <span className="mono">{check?.path ?? value}</span> and clears the folder set on{' '}
          {custom === 0 ? 'any agent (none have one now)' : custom === 1 ? '1 agent' : `${custom} agents`}, so all {count} {count === 1 ? 'agent uses' : 'agents use'} it.
        </p>
        <p className="d-text dim">Each agent picks it up with its next message; conversations continue.</p>
      </Shell>
    );
  }
  return (
    <Shell
      title="Working folder for all agents"
      onClose={onClose}
      onSubmit={() => usable && setConfirming(true)}
      note={error ? <span className="m-err" role="alert">{error}</span> : undefined}
      actions={
        <>
          <Cancel onClose={onClose} />
          <button type="submit" className="btn solid" disabled={!usable || checking}>
            Continue
          </button>
        </>
      }
    >
      <FolderField value={value} onChange={setValue} check={check} checking={checking} />
    </Shell>
  );
}

function SpriteDialog({ agentId, onClose }: { agentId: string; onClose: () => void }) {
  const agent = useStore((s) => s.agents[agentId]);
  const update = useStore((s) => s.updateAgent);
  if (!agent) return null;
  return (
    <Shell title={`${agent.config.name}: sprite`} onClose={onClose} actions={<Cancel onClose={onClose} />} note="Shows on the graph and in tabs.">
      <div className="set-sec last">
        <SpritePicker
          value={agent.config.sprite}
          onChange={(sprite) => {
            onClose();
            if (sprite !== agent.config.sprite) void update(agentId, { sprite });
          }}
        />
      </div>
    </Shell>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function Dialog({ dialog, onClose }: { dialog: DialogState; onClose: () => void }) {
  switch (dialog.kind) {
    case 'talk':
      return <TalkDialog agentId={dialog.agentId} onClose={onClose} />;
    case 'team':
      return <TeamDialog agentId={dialog.agentId} onClose={onClose} />;
    case 'messageAll':
      return <MessageAllDialog ids={dialog.ids} onClose={onClose} />;
    case 'cwd':
      return <CwdDialog ids={dialog.ids} onClose={onClose} />;
    case 'cwdAll':
      return <CwdAllDialog onClose={onClose} />;
    case 'confirmFresh':
      return <FreshDialog agentId={dialog.agentId} onClose={onClose} />;
    case 'confirmDelete':
      return <DeleteDialog ids={dialog.ids} onClose={onClose} />;
    case 'sprite':
      return <SpriteDialog agentId={dialog.agentId} onClose={onClose} />;
  }
}

/** Renders whichever menu dialog is open. */
export function DialogHost() {
  const dialog = useMenu((s) => s.dialog);
  const close = useMenu((s) => s.closeDialog);
  const finishAsk = useShelf((s) => s.finishAsk);
  const closeFinish = useShelf((s) => s.closeFinishAsk);
  if (finishAsk) return <FinishDialog key={finishAsk.ids.join(',')} ids={finishAsk.ids} onClose={closeFinish} />;
  if (!dialog) return null;
  return <Dialog key={JSON.stringify(dialog)} dialog={dialog} onClose={close} />;
}
