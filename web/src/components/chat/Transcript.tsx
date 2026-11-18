import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AgentSummary } from '@console/shared';
import { isBusy } from '../../lib/agentView';
import { buildTimeline, createTimelineMemo, isOpenDelivery } from '../../lib/transcript';
import { useStore } from '../../state/store';
import { Icon } from '../Icon';
import { ChatContext, type ChatCtx } from './ChatContext';
import { isFinished } from '../../lib/shelfLogic';
import { AgentMessage, ConsoleNote, DeliveryCard, Divider, FinishedCard, ResultCard, UserMessage } from './ChatItems';
import { Lightbox } from './Images';

/** Distance from the bottom (px) within which the view keeps following new content. */
const STICK_PX = 64;
/** Distance from the top (px) that triggers loading older items. */
const LOAD_OLDER_PX = 160;

export function Transcript({ agent }: { agent: AgentSummary }) {
  const id = agent.config.id;
  const t = useStore((s) => s.transcripts[id]);
  const workspaceDir = useStore((s) => s.settings?.workspaceDir ?? null);
  const loadTranscript = useStore((s) => s.loadTranscript);
  const loadOlder = useStore((s) => s.loadOlder);

  useEffect(() => {
    void loadTranscript(id);
  }, [id, loadTranscript]);

  // One memo per agent: only items appended since the last render are processed, finished entries keep their identity.
  const memo = useMemo(() => createTimelineMemo(), [id]);
  const entries = useMemo(() => (t ? buildTimeline(t, memo) : []), [t, memo]);
  const busy = isBusy(agent.status.state);
  // The report card appears when the agent finishes: it counts as new content for the scroll position.
  const finishedAt = agent.finished?.at ?? null;

  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const [away, setAway] = useState(false);
  /** New content arrived while the user was reading further up: the jump button shows a dot. */
  const [unread, setUnread] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);

  // Relative paths in messages are resolved against the folder the agent runs in.
  const cwd = agent.config.cwd ?? workspaceDir;
  const ctx = useMemo<ChatCtx>(() => ({ cwd, openImage: (src, alt = 'image') => setLightbox({ src, alt }) }), [cwd]);
  const closeLightbox = useCallback(() => setLightbox(null), []);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    stick.current = gap < STICK_PX;
    setAway(gap >= STICK_PX);
    if (gap < STICK_PX) setUnread(false);
    if (el.scrollTop < LOAD_OLDER_PX) {
      const s = useStore.getState().transcripts[id];
      if (s?.hasMore && !s.loadingMore && s.load === 'ready') {
        anchor.current = { height: el.scrollHeight, top: el.scrollTop };
        void loadOlder(id);
      }
    }
  }, [id, loadOlder]);

  // Sending a message always brings the view to the bottom, like any chat: the user wants to see it land.
  const pendingCount = t?.pending.length ?? 0;
  const lastPending = useRef(pendingCount);
  if (pendingCount > lastPending.current) stick.current = true;
  lastPending.current = pendingCount;

  // Keep the view where the user is: pinned to the bottom, or anchored when older items are prepended.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !t) return;
    if (anchor.current && !t.loadingMore) {
      el.scrollTop = anchor.current.top + (el.scrollHeight - anchor.current.height);
      anchor.current = null;
      return;
    }
    if (stick.current) el.scrollTop = el.scrollHeight;
    else setUnread(true);
  }, [t, busy, finishedAt]);

  // Images and highlighted code change the height after the first layout: stay at the bottom if we were there.
  const onMediaLoad = useCallback(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, []);

  const jump = () => {
    const el = scroller.current;
    if (!el) return;
    stick.current = true;
    el.scrollTop = el.scrollHeight; // instant: a smooth scroll would fire scroll events that turn following off again
    setAway(false);
    setUnread(false);
  };

  // Messages still waiting to be echoed are listed after the live turn; they do not decide where the caret goes.
  // (Pending messages are always the tail of the timeline, so the last confirmed entry is found without a scan.)
  const last = entries[entries.length - 1 - pendingCount];
  const lastBlock = last?.type === 'agent' ? last.blocks[last.blocks.length - 1] : undefined;
  const lastStreaming = lastBlock !== undefined && 'streaming' in lastBlock && lastBlock.streaming;
  // While working, show a caret: inside the newest agent message, or in a fresh one when the user spoke last.
  const caretInLast = busy && last?.type === 'agent' && !lastStreaming;
  const caretRow = busy && (last === undefined || last.type !== 'agent');

  let body;
  if (!t || t.load === 'idle' || (t.load === 'loading' && entries.length === 0)) {
    body = <div className="t-empty">Loading transcript…</div>;
  } else if (t.load === 'error' && entries.length === 0) {
    body = (
      <div className="t-empty bad" role="alert">
        Could not load the transcript: {t.error}{' '}
        <button type="button" className="link-btn" onClick={() => void loadTranscript(id)}>
          Retry
        </button>
      </div>
    );
  } else if (entries.length === 0 && !busy) {
    body = <div className="t-empty">No messages yet. Say hello to {agent.config.name}.</div>;
  } else {
    body = (
      <>
        {t.hasMore && <div className="t-more">{t.loadingMore ? 'Loading earlier messages…' : 'Scroll up for earlier messages'}</div>}
        {entries.map((e, i) => {
          switch (e.type) {
            case 'user':
              return <UserMessage key={e.key} agentId={id} text={e.text} ts={e.ts} pending={e.pending} images={e.images} />;
            case 'note':
              return <ConsoleNote key={e.key} from={e.from} role={e.role} body={e.body} ts={e.ts} />;
            case 'delivery':
              return <DeliveryCard key={e.key} agent={agent} info={e.info} continues={e.continues} open={!busy && !agent.finished && isOpenDelivery(entries, i)} />;
            case 'result':
              return <ResultCard key={e.key} agentId={id} from={e.from} failed={e.failed} body={e.body} ts={e.ts} />;
            case 'divider':
              return <Divider key={e.key} label={e.label} tone={e.tone} />;
            case 'agent': {
              const isLast = e === last;
              return <AgentMessage key={e.key} agentId={id} entry={e} name={agent.config.name} sprite={agent.config.sprite} live={isLast && busy} caret={isLast && caretInLast} />;
            }
          }
        })}
        {caretRow && <AgentMessage agentId={id} entry={{ ts: null, blocks: [] }} name={agent.config.name} sprite={agent.config.sprite} live caret />}
        {isFinished(agent) && <FinishedCard agent={agent} />}
      </>
    );
  }

  return (
    <ChatContext.Provider value={ctx}>
      <div className="t-wrap">
        <div className="transcript" ref={scroller} onScroll={onScroll} onLoadCapture={onMediaLoad} data-testid="transcript">
          {body}
        </div>
        {away && (
          <button type="button" className={`jump${unread ? ' unread' : ''}`} onClick={jump} aria-label={unread ? 'Jump to latest (new messages)' : 'Jump to latest'} title="Jump to latest">
            <Icon name="down" />
          </button>
        )}
      </div>
      <Lightbox image={lightbox} onClose={closeLightbox} />
    </ChatContext.Provider>
  );
}
