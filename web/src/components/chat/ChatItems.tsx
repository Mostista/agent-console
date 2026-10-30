import { memo, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ToolCallItem, ToolResultItem } from '@console/shared';
import { formatClock, formatDuration, toolArgSummary, toolDisplayName } from '../../lib/format';
import { NOTE_CLAMP_LINES, clipOutput, isClampedNote, overflowsLines, type AgentEntry, type Block, type PendingUser } from '../../lib/transcript';
import { Icon } from '../Icon';
import { Markdown } from '../Markdown';
import { Sprite } from '../Sprite';
import { useStore } from '../../state/store';

// ---- user ----

export const UserMessage = memo(function UserMessage({
  agentId,
  text,
  ts,
  pending,
}: {
  agentId: string;
  text: string;
  ts: string | null;
  pending: PendingUser | null;
}) {
  const retry = useStore((s) => s.retryPending);
  const dismiss = useStore((s) => s.dismissPending);
  return (
    <div className={`msg${pending && !pending.failed ? ' pending' : ''}`}>
      <div className="u-av">
        <Icon name="person" />
      </div>
      <div>
        <div className="msg-name">
          You <span className="mono">{formatClock(ts)}</span>
          {pending && !pending.failed && <span className="mono q-tag">{pending.queued ? 'queued' : 'sending'}</span>}
        </div>
        <p className="msg-text user-text">{text}</p>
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
function ClampedBody({ body }: { body: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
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
      <p ref={ref} id={id} className={`note-text is-clamp${folded ? ' folded' : ''}`} style={{ ['--note-lines' as string]: NOTE_CLAMP_LINES }}>
        {body}
      </p>
      {overflow && (
        <button type="button" className="link-btn note-more" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Collapse' : 'Expand'}
        </button>
      )}
    </>
  );
}

/** A message from another agent, or the console's note about an answered request. Quiet on purpose: it is not the user and not this agent. */
export const ConsoleNote = memo(function ConsoleNote({ from, body, ts }: { from: string | null; body: string; ts: string | null }) {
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
                <b>{from}</b>
              </>
            )}
            <span className="mono">{formatClock(ts)}</span>
          </div>
          {isClampedNote(from) ? <ClampedBody body={body} /> : <p className="note-text">{body}</p>}
        </div>
      </div>
    </div>
  );
});

// ---- agent blocks ----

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

const ToolCard = memo(function ToolCard({ call, result }: { call: ToolCallItem; result: ToolResultItem | null }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const input = JSON.stringify(call.input, null, 2);
  const out = result ? clipOutput(result.preview, all) : null;
  const serverTruncated = result !== null && result.fullLength > result.preview.length;
  const status = result === null ? 'running' : result.ok ? 'ok' : 'error';
  return (
    <div className={`tool${open ? ' open' : ''}`}>
      <button type="button" className="tool-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chev" />
        <span className="t-name">{toolDisplayName(call.name)}</span>
        <span className="t-arg">{toolArgSummary(call.name, call.input)}</span>
        <span className="t-dur">{formatDuration(result?.durationMs)}</span>
        <span className={`t-ok ${status}`}>{status}</span>
      </button>
      {open && (
        <div className="tool-body">
          <div className="io-l">input</div>
          <pre>{input}</pre>
          <div className="io-l">output</div>
          {out === null ? (
            <pre className="dim">waiting for the tool to finish…</pre>
          ) : (
            <>
              <pre className={`${all ? 'full' : ''}${result && !result.ok ? ' bad' : ''}`}>{out.shown === '' ? '(no output)' : out.shown}</pre>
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

function renderBlock(b: Block, live: boolean) {
  switch (b.type) {
    case 'text':
      return <Markdown key={b.key} text={b.text} streaming={b.streaming && live} />;
    case 'thinking':
      return <ThinkingBlock key={b.key} text={b.text} durationMs={b.item?.durationMs ?? null} streaming={b.streaming} />;
    case 'tool':
      return <ToolCard key={b.key} call={b.call} result={b.result} />;
    case 'error':
      return (
        <pre key={b.key} className="err-block" role="alert">
          {b.message}
        </pre>
      );
  }
}

interface AgentMessageProps {
  entry: Pick<AgentEntry, 'ts' | 'blocks'>;
  name: string;
  sprite: string;
  live: boolean;
  /** Show a caret after the blocks (working, but nothing streaming yet). */
  caret: boolean;
}

function sameBlock(a: Block, b: Block): boolean {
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

/** The timeline is rebuilt on every update, so compare blocks by content to avoid re-rendering finished turns. */
function sameMessage(a: AgentMessageProps, b: AgentMessageProps): boolean {
  return (
    a.name === b.name &&
    a.sprite === b.sprite &&
    a.live === b.live &&
    a.caret === b.caret &&
    a.entry.ts === b.entry.ts &&
    a.entry.blocks.length === b.entry.blocks.length &&
    a.entry.blocks.every((blk, i) => sameBlock(blk, b.entry.blocks[i]!))
  );
}

/** An agent turn: sprite + name, then its blocks in order. `live` marks the group that is still being written. */
export const AgentMessage = memo(function AgentMessage({
  entry,
  name,
  sprite,
  live,
  caret,
}: AgentMessageProps) {
  return (
    <div className="msg">
      <Sprite sprite={sprite} size={32} working={live} />
      <div className="msg-body">
        <div className="msg-name">
          {name} <span className="mono">{formatClock(entry.ts)}</span>
        </div>
        {entry.blocks.map((b) => renderBlock(b, live))}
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
