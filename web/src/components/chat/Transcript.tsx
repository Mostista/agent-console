import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AgentSummary } from '@console/shared';
import { isBusy } from '../../lib/agentView';
import { buildTimeline } from '../../lib/transcript';
import { useStore } from '../../state/store';
import { Icon } from '../Icon';
import { AgentMessage, ConsoleNote, Divider, UserMessage } from './ChatItems';

/** Distance from the bottom (px) within which the view keeps following new content. */
const STICK_PX = 64;
/** Distance from the top (px) that triggers loading older items. */
const LOAD_OLDER_PX = 160;

export function Transcript({ agent }: { agent: AgentSummary }) {
  const id = agent.config.id;
  const t = useStore((s) => s.transcripts[id]);
  const loadTranscript = useStore((s) => s.loadTranscript);
  const loadOlder = useStore((s) => s.loadOlder);

  useEffect(() => {
    void loadTranscript(id);
  }, [id, loadTranscript]);

  const entries = useMemo(() => (t ? buildTimeline(t) : []), [t]);
  const busy = isBusy(agent.status.state);

  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const [away, setAway] = useState(false);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    stick.current = gap < STICK_PX;
    setAway(gap >= STICK_PX);
    if (el.scrollTop < LOAD_OLDER_PX) {
      const s = useStore.getState().transcripts[id];
      if (s?.hasMore && !s.loadingMore && s.load === 'ready') {
        anchor.current = { height: el.scrollHeight, top: el.scrollTop };
        void loadOlder(id);
      }
    }
  }, [id, loadOlder]);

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
  }, [t, busy]);

  const jump = () => {
    const el = scroller.current;
    if (!el) return;
    stick.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setAway(false);
  };

  // Messages still waiting to be echoed are listed after the live turn; they do not decide where the caret goes.
  const confirmed = entries.filter((e) => !(e.type === 'user' && e.pending));
  const last = confirmed[confirmed.length - 1];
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
        {entries.map((e) => {
          switch (e.type) {
            case 'user':
              return <UserMessage key={e.key} agentId={id} text={e.text} ts={e.ts} pending={e.pending} />;
            case 'note':
              return <ConsoleNote key={e.key} from={e.from} body={e.body} ts={e.ts} />;
            case 'divider':
              return <Divider key={e.key} label={e.label} tone={e.tone} />;
            case 'agent': {
              const isLast = e === last;
              return <AgentMessage key={e.key} entry={e} name={agent.config.name} sprite={agent.config.sprite} live={isLast && busy} caret={isLast && caretInLast} />;
            }
          }
        })}
        {caretRow && <AgentMessage entry={{ ts: null, blocks: [] }} name={agent.config.name} sprite={agent.config.sprite} live caret />}
      </>
    );
  }

  return (
    <div className="t-wrap">
      <div className="transcript" ref={scroller} onScroll={onScroll} data-testid="transcript">
        {body}
      </div>
      {away && (
        <button type="button" className="jump" onClick={jump}>
          <Icon name="down" />
          Jump to latest
        </button>
      )}
    </div>
  );
}
