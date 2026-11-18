import { Fragment, memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { AgentSummary, FinishedInfo, ToolCallItem, ToolResultItem } from '@console/shared';
import { copyText } from '../../lib/clipboard';
import { formatClock, formatDuration, shortModel, toolArgSummary, toolDisplayName } from '../../lib/format';
import { openPathWithToast } from '../../lib/openPath';
import { findPathsInText, pathToFileUrl } from '../../lib/paths';
import { splitAfterSeparators } from '../../lib/pathBreaks';
import { deliveryMeta, reportMeta } from '../../lib/shelfLogic';
import {
  NOTE_CLAMP_LINES,
  agentText,
  clipOutput,
  SPAWN_TOOL,
  findWorker,
  isClampedNote,
  overflowsLines,
  spawnInfo,
  toolStatus,
  type AgentEntry,
  type Block,
  type DeliveryContinues,
  type ImageSource,
  type NoteRole,
  type PendingUser,
} from '../../lib/transcript';
import { Icon } from '../Icon';
import { Markdown } from '../Markdown';
import { ReportBody } from '../ReportBody';
import { Sprite } from '../Sprite';
import { useStore } from '../../state/store';
import { useChat } from './ChatContext';
import { ImageRow } from './Images';

/** "Mon 31 Oct 2026, 14:05:09": the full time, shown as a tooltip on the short clock. */
function fullTime(iso: string | null): string | undefined {
  if (!iso) return undefined;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? undefined : new Date(t).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function Clock({ ts }: { ts: string | null }) {
  return (
    <span className="mono" title={fullTime(ts)}>
      {formatClock(ts)}
    </span>
  );
}

/** "Copy" in the message header, visible on hover (and always on touch / keyboard focus). */
function CopyMessage({ getText }: { getText: () => string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const t = setTimeout(() => setState('idle'), 1500);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <button
      type="button"
      className={`msg-copy${state === 'done' ? ' done' : ''}`}
      title="Copy message"
      aria-label="Copy message"
      onClick={() => void copyText(getText()).then((ok) => setState(ok ? 'done' : 'failed'))}
    >
      {state === 'done' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}
    </button>
  );
}

/** Plain text (a user's message) with file and folder paths made clickable, the same way the markdown does it. */
function PathText({ text }: { text: string }) {
  const { cwd } = useChat();
  const parts = useMemo(() => {
    const found = findPathsInText(text, cwd);
    const out: Array<string | { raw: string; path: string; dir: boolean }> = [];
    let at = 0;
    for (const f of found) {
      if (f.start > at) out.push(text.slice(at, f.start));
      out.push(f);
      at = f.end;
    }
    if (at < text.length) out.push(text.slice(at));
    return out;
  }, [text, cwd]);
  const onClick = (e: MouseEvent, path: string, reveal: boolean) => {
    e.preventDefault();
    void openPathWithToast(path, reveal);
  };
  return (
    <>
      {parts.map((p, i) =>
        typeof p === 'string' ? (
          p
        ) : (
          <span className="fl-wrap" key={i}>
            <a className="fl" data-kind={p.dir ? 'dir' : 'file'} href={pathToFileUrl(p.path)} title={p.path} onClick={(e) => onClick(e, p.path, false)}>
              {splitAfterSeparators(p.raw).map((piece, k) => (
                <Fragment key={k}>
                  {k > 0 && <wbr />}
                  {piece}
                </Fragment>
              ))}
            </a>
            <button type="button" className="fl-reveal" title="Show in folder" aria-label="Show in folder" onClick={(e) => onClick(e, p.path, true)} />
          </span>
        ),
      )}
    </>
  );
}

// ---- user ----

export const UserMessage = memo(function UserMessage({
  agentId,
  text,
  ts,
  pending,
  images,
}: {
  agentId: string;
  text: string;
  ts: string | null;
  pending: PendingUser | null;
  images: readonly ImageSource[];
}) {
  const retry = useStore((s) => s.retryPending);
  const dismiss = useStore((s) => s.dismissPending);
  const waiting = pending !== null && !pending.failed;
  return (
    <div className={`msg user${waiting ? ' pending' : ''}`}>
      <div className="u-av">
        <Icon name="person" />
      </div>
      <div className="msg-body">
        <div className="msg-name">
          You <Clock ts={ts} />
          {waiting && (
            <span
              className="mono q-tag"
              title={pending.held ? 'Stored by the console. The agent reads it then.' : pending.queued ? 'The agent is busy. It will read this as soon as its current turn is done.' : 'Waiting for the agent to pick this up.'}
            >
              {pending.held ?? (pending.queued ? 'queued' : 'sending')}
            </span>
          )}
          {text.trim() !== '' && <CopyMessage getText={() => text} />}
        </div>
        {text.trim() !== '' && (
          <p className="msg-text user-text">
            <PathText text={text} />
          </p>
        )}
        <ImageRow sources={images} />
        {pending?.failed && (
          <p className="msg-err" role="alert">
            Not sent: {pending.failed}{' '}
            <button type="button" className="link-btn" onClick={() => void retry(agentId, pending.localId)}>
              Retry
            </button>
            <button type="button" className="link-btn" onClick={() => dismiss(agentId, pending.localId)}>
              Dismiss
            </button>
          </p>
        )}
      </div>
    </div>
  );
});

// ---- messages the console wrote into the stream ----

/** The body of a message from another agent: about six lines with a fade, "Expand" / "Collapse" only when it really is longer. */
function ClampedBody({ body, markdown = false }: { body: string; markdown?: boolean }) {
  const ref = useRef<HTMLDivElement & HTMLParagraphElement>(null);
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [overflow, setOverflow] = useState(false);
  // Measure the laid-out height, not the characters: it depends on the panel width, which the user can drag.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setOverflow(overflowsLines(el.scrollHeight, parseFloat(getComputedStyle(el).lineHeight)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [body]);
  const folded = overflow && !expanded;
  return (
    <>
      {markdown ? (
        <div ref={ref} id={id} className={`res-body is-clamp${folded ? ' folded' : ''}`} style={{ ['--note-lines' as string]: NOTE_CLAMP_LINES }}>
          <Markdown text={body} />
        </div>
      ) : (
        <p ref={ref} id={id} className={`note-text is-clamp${folded ? ' folded' : ''}`} style={{ ['--note-lines' as string]: NOTE_CLAMP_LINES }}>
          {body}
        </p>
      )}
      {overflow && (
        <button type="button" className="link-btn note-more" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Collapse' : 'Expand'}
        </button>
      )}
    </>
  );
}

/**
 * A message from the agent's parent or another agent, or a console note (such as the answer to a request). Quiet on purpose: it is
 * not the user and not this agent. A parent's message carries a small "lead" tag after the name.
 */
export const ConsoleNote = memo(function ConsoleNote({ from, role, body, ts }: { from: string | null; role: NoteRole; body: string; ts: string | null }) {
  const sender = useStore((s) => (from === null ? undefined : Object.values(s.agents).find((a) => a.config.name === from)));
  return (
    <div className="msg note">
      {from === null ? (
        <div className="u-av">
          <Icon name="grid" />
        </div>
      ) : (
        <Sprite sprite={sender?.config.sprite ?? 'knight'} size={32} idle />
      )}
      <div className="msg-body">
        <div className="note-card">
          <div className="note-head">
            {from === null ? (
              <span>console</span>
            ) : (
              <>
                <span>message from</span>
                {sender && <Sprite sprite={sender.config.sprite} size={16} />}
                <b title={from}>{from}</b>
                {role === 'parent' && (
                  <span className="note-tag" title="The orchestrator this agent works for">
                    lead
                  </span>
                )}
              </>
            )}
            <Clock ts={ts} />
          </div>
          {isClampedNote(from) ? <ClampedBody body={body} /> : <p className="note-text">{body}</p>}
        </div>
      </div>
    </div>
  );
});

/** A worker's final answer, delivered to its parent. Collapsible like a message from another agent; the name opens the worker's chat. */
export const ResultCard = memo(function ResultCard({ agentId, from, failed, body, ts }: { agentId: string; from: string; failed: boolean; body: string; ts: string | null }) {
  const sub = useStore((s) => findWorker(s.agents, agentId, from));
  const show = useStore((s) => s.showAgent);
  return (
    <div className={`msg note result${failed ? ' bad' : ''}`}>
      <Sprite sprite={sub?.config.sprite ?? 'knight'} size={32} idle />
      <div className="msg-body">
        <div className="note-card">
          <div className="note-head">
            <span>Result from</span>
            {sub ? (
              <button type="button" className="res-name" title={`Open ${from}'s chat`} onClick={() => show(sub.config.id)}>
                {from}
              </button>
            ) : (
              <b title={from}>{from}</b>
            )}
            {failed && <span className="res-tag">failed</span>}
            <Clock ts={ts} />
          </div>
          {failed ? (
            <p className="note-text res-fail">{body === '' ? 'No reason was given.' : body}</p>
          ) : body === '' ? (
            <p className="note-text res-empty">The worker finished without a written result.</p>
          ) : (
            <ClampedBody body={body} markdown />
          )}
        </div>
      </div>
    </div>
  );
});

/** The last card of a finished agent's chat: "Finished", the finish time, duration and tokens, then the completion report. */
export const FinishedCard = memo(function FinishedCard({ agent }: { agent: AgentSummary & { finished: FinishedInfo } }) {
  return (
    <div className="msg note result">
      <Sprite sprite={agent.config.sprite} size={32} idle />
      <div className="msg-body">
        <div className="note-card">
          <div className="note-head">
            <b>Finished</b>
            <span className="mono">{reportMeta(agent.finished)}</span>
          </div>
          <ReportBody agent={agent} report={agent.finished.report} />
        </div>
      </div>
    </div>
  );
});

/**
 * An accepted `deliver`: "Delivered", the round's time, duration and tokens, then its report. Under it: that the agent went on by
 * itself with its first next step, or (on the open delivery of a resting agent, see isOpenDelivery) each next step as a button that
 * sends it as the user's message.
 */
export const DeliveryCard = memo(function DeliveryCard({ agent, info, continues, open }: { agent: AgentSummary; info: FinishedInfo; continues: DeliveryContinues | null; open: boolean }) {
  const send = useStore((s) => s.sendMessage);
  const [sending, setSending] = useState(false);
  const next = info.report.next ?? [];
  const id = agent.config.id;
  const pick = (step: string) => {
    setSending(true);
    void send(id, step).finally(() => setSending(false));
  };
  return (
    <div className="msg note result">
      <Sprite sprite={agent.config.sprite} size={32} idle />
      <div className="msg-body">
        <div className="note-card">
          <div className="note-head">
            <b>Delivered</b>
            <span className="mono">{deliveryMeta(info)}</span>
          </div>
          <ReportBody agent={agent} report={info.report} {...(open && !continues ? { pickNext: { onPick: pick, disabled: sending } } : {})} />
          {continues ? (
            <p className="dl-line">
              Went on by itself with the first step (round {continues.round} of {continues.of}).
            </p>
          ) : open && next.length === 0 ? (
            <p className="dl-line">It found nothing more worth doing.</p>
          ) : null}
        </div>
      </div>
    </div>
  );
});

// ---- agent blocks ----

/** `spawn` tool call: "Started <name>", the first line of its task and the model the worker runs on; the card opens the worker's chat. */
const SpawnCard = memo(function SpawnCard({ agentId, call, result }: { agentId: string; call: ToolCallItem; result: ToolResultItem | null }) {
  const info = spawnInfo(call.input, result);
  const sub = useStore((s) => (info ? findWorker(s.agents, agentId, info.name) : undefined));
  const show = useStore((s) => s.showAgent);
  if (!info) return null;
  const body = (
    <>
      <span className="sp-line">
        {sub && <Sprite sprite={sub.config.sprite} size={16} />}
        <span className="sp-verb">{info.refused ? 'Could not start' : 'Started'}</span>
        <b className="sp-name" title={info.name}>
          {info.name}
        </b>
        {sub && (
          <span className="sp-model mono" title={sub.config.model}>
            {shortModel(sub.config.model)}
          </span>
        )}
        {sub && <Icon name="chev" className="sp-go" />}
      </span>
      {info.taskLine !== '' && <span className="sp-task">{info.taskLine}</span>}
      {info.refused && <span className="sp-err">{info.refused}</span>}
    </>
  );
  const cls = `spawn${info.refused ? ' bad' : ''}`;
  return sub ? (
    <button type="button" className={cls} title={`Open ${info.name}'s chat`} onClick={() => show(sub.config.id)}>
      {body}
    </button>
  ) : (
    <div className={`${cls} plain`}>{body}</div>
  );
});

function thinkingLabel(streaming: boolean, durationMs: number | null): string {
  if (streaming) return 'Thinking…';
  if (durationMs === null) return 'Thinking';
  return durationMs >= 60_000 ? `Thinking · ${formatDuration(durationMs)}` : `Thinking · ${Math.max(1, Math.round(durationMs / 1000))}s`;
}

const ThinkingBlock = memo(function ThinkingBlock({ text, durationMs, streaming }: { text: string; durationMs: number | null; streaming: boolean }) {
  const [open, setOpen] = useState(false);
  const label = thinkingLabel(streaming, durationMs);
  if (text.trim() === '') {
    return <div className="think static">{label}</div>;
  }
  return (
    <>
      <button type="button" className={`think${open ? ' open' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chev" />
        {label}
      </button>
      {open && <div className="think-body">{text}</div>}
    </>
  );
});

const ToolCard = memo(function ToolCard({ call, result, images }: { call: ToolCallItem; result: ToolResultItem | null; images: readonly ImageSource[] }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const input = JSON.stringify(call.input, null, 2);
  const out = result ? clipOutput(result.preview, all) : null;
  const serverTruncated = result !== null && result.fullLength > result.preview.length;
  const status = toolStatus(call.name, result);
  return (
    <div className={`tool${open ? ' open' : ''}`}>
      <button type="button" className="tool-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chev" />
        <span className="t-name">{toolDisplayName(call.name)}</span>
        <span className="t-arg">{toolArgSummary(call.name, call.input)}</span>
        <span className="t-dur">{formatDuration(result?.durationMs)}</span>
        <span className={`t-ok ${status.tone}`}>{status.label}</span>
      </button>
      {images.length > 0 && (
        <div className="tool-images">
          <ImageRow sources={images} />
        </div>
      )}
      {open && (
        <div className="tool-body">
          <div className="io-l">input</div>
          <pre>{input}</pre>
          <div className="io-l">output</div>
          {out === null ? (
            <pre className="dim">waiting for the tool to finish…</pre>
          ) : (
            <>
              <pre className={`${all ? 'full' : ''}${result && !result.ok ? ' bad' : ''}`}>{out.shown === '' ? (images.length > 0 ? '(image)' : '(no output)') : out.shown}</pre>
              {out.clipped && (
                <button type="button" className="link-btn more" onClick={() => setAll(true)}>
                  Show all ({result!.preview.length.toLocaleString()} chars)
                </button>
              )}
              {serverTruncated && (
                <div className="io-note">Output was cut off by the server: {result!.fullLength.toLocaleString()} characters in total.</div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
});

function renderBlock(b: Block, live: boolean, agentId: string) {
  switch (b.type) {
    case 'text':
      return <Markdown key={b.key} text={b.text} streaming={b.streaming && live} previews />;
    case 'thinking':
      return <ThinkingBlock key={b.key} text={b.text} durationMs={b.item?.durationMs ?? null} streaming={b.streaming} />;
    case 'tool':
      if (b.call.name === SPAWN_TOOL && spawnInfo(b.call.input, null)) return <SpawnCard key={b.key} agentId={agentId} call={b.call} result={b.result} />;
      return <ToolCard key={b.key} call={b.call} result={b.result} images={b.images} />;
    case 'error':
      return (
        <pre key={b.key} className="err-block" role="alert">
          {b.message}
        </pre>
      );
  }
}

interface AgentMessageProps {
  /** The agent whose chat this is: a `spawn` card looks up that agent's workers. */
  agentId: string;
  entry: Pick<AgentEntry, 'ts' | 'blocks'>;
  name: string;
  sprite: string;
  live: boolean;
  /** Show a caret after the blocks (working, but nothing streaming yet). */
  caret: boolean;
}

function sameBlock(a: Block, b: Block): boolean {
  if (a === b) return true; // finished blocks keep their identity across timeline rebuilds
  if (a.type !== b.type || a.key !== b.key) return false;
  switch (a.type) {
    case 'text':
    case 'thinking':
      return a.text === (b as typeof a).text && a.streaming === (b as typeof a).streaming && a.item === (b as typeof a).item;
    case 'tool':
      return a.call === (b as typeof a).call && a.result === (b as typeof a).result;
    case 'error':
      return a.message === (b as typeof a).message;
  }
}

/**
 * The timeline is rebuilt on every update, but finished entries and blocks keep their object identity (buildTimeline's memo), so the
 * common case is one reference check. Only the live tail differs: it is compared block by block, again by identity first.
 * (Items are immutable and unique by seq, so their object identity is their version.)
 */
function sameMessage(a: AgentMessageProps, b: AgentMessageProps): boolean {
  return (
    a.agentId === b.agentId &&
    a.name === b.name &&
    a.sprite === b.sprite &&
    a.live === b.live &&
    a.caret === b.caret &&
    (a.entry === b.entry ||
      (a.entry.ts === b.entry.ts && a.entry.blocks.length === b.entry.blocks.length && a.entry.blocks.every((blk, i) => sameBlock(blk, b.entry.blocks[i]!))))
  );
}

/** An agent turn: sprite + name, then its blocks in order. `live` marks the group that is still being written. */
export const AgentMessage = memo(function AgentMessage({
  agentId,
  entry,
  name,
  sprite,
  live,
  caret,
}: AgentMessageProps) {
  const hasText = entry.blocks.some((b) => b.type === 'text' && b.text.trim() !== '');
  return (
    <div className="msg agent">
      <Sprite sprite={sprite} size={32} working={live} />
      <div className="msg-body">
        <div className="msg-name">
          {name} <Clock ts={entry.ts} />
          {hasText && !live && <CopyMessage getText={() => agentText(entry.blocks)} />}
        </div>
        {entry.blocks.map((b) => renderBlock(b, live, agentId))}
        {caret && (
          <p className="msg-text">
            <span className="caret" />
          </p>
        )}
      </div>
    </div>
  );
}, sameMessage);

export function Divider({ label, tone }: { label: string; tone: 'muted' | 'danger' }) {
  return (
    <div className={`fin-note${tone === 'danger' ? ' bad' : ''}`}>
      <span>{label}</span>
    </div>
  );
}
