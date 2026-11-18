import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { AgentSummary, TimelineEvent } from '@console/shared';
import { relativeTime } from '../lib/inbox';
import { onServerMessage } from '../lib/serverEvents';
import { getTimeline } from '../lib/settingsApi';
import { TIMELINE_FILTERS, applyFilter, mergeTimeline, splitAround, type TimelineFilter } from '../lib/timeline';
import { useNow } from '../lib/useNow';
import { useStore } from '../state/store';

/** Small line glyphs on the 16px grid, one per kind. */
const GLYPHS: Record<string, ReactNode> = {
  started: <path d="M5.5 3.5l7 4.5-7 4.5z" />,
  milestone: <path d="M3.5 13.5v-11M3.5 3h8l-1.8 2.8L11.5 8.5h-8" />,
  message_sent: <path d="M3 8h9M8.5 4l4 4-4 4" />,
  message_received: <path d="M13 8H4M7.5 4l-4 4 4 4" />,
  request: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 4.8v3.6M8 10.6v.3" />
    </>
  ),
  handoff: <path d="M3 5.5h9M9.5 3l2.5 2.5L9.5 8M13 10.5H4M6.5 8L4 10.5 6.5 13" />,
  finished: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M5.5 8.3l1.8 1.8 3.2-3.8" />
    </>
  ),
  delivered: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M5.5 8.3l1.8 1.8 3.2-3.8" />
    </>
  ),
  // a line that branches off to a second dot: something was started from here
  spawned: (
    <>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="11.5" cy="12.5" r="1.5" />
      <path d="M4.5 5v5.5a2 2 0 0 0 2 2H10" />
    </>
  ),
  revived: <path d="M12.5 8a4.5 4.5 0 1 1-1.4-3.2M12.5 2.8v2.4H10" />,
  error: <path d="M8 2.8L14 13H2zM8 6.8v3M8 11.6v.2" />,
};

function Glyph({ kind }: { kind: string }) {
  return (
    <span className="tl-g" aria-hidden="true">
      <svg className="ico" viewBox="0 0 16 16">
        {GLYPHS[kind] ?? <circle cx="8" cy="8" r="1.8" />}
      </svg>
    </span>
  );
}

/**
 * One timeline row: the glyph for its kind, one line of text (the other agent's name is a link to its chat) and the relative time.
 * `who`: shown in front of the text (the team Activity feed puts the agent's sprite and name there). `onOpen`: the whole row is a button.
 */
export function EventLine({ event, now, who, onOpen }: { event: TimelineEvent; now: number; who?: ReactNode; onOpen?: () => void }) {
  const other = useStore((s) => (event.otherAgentId ? s.agents[event.otherAgentId] : undefined));
  const openTab = useStore((s) => s.openTab);
  const name = other?.config.name;
  const link = (label: string) => (
    <button
      type="button"
      className="tl-link"
      title={`Open ${label}'s chat`}
      onClick={(e) => {
        e.stopPropagation();
        openTab(other!.config.id);
      }}
    >
      {label}
    </button>
  );
  let text: ReactNode = event.text;
  if (name) {
    const parts = splitAround(event.text, name);
    text = parts ? (
      <>
        {parts.before}
        {link(parts.match)}
        {parts.after}
      </>
    ) : (
      <>
        {event.text} {link(name)}
      </>
    );
  }
  const when = new Date(event.at);
  const open = onOpen
    ? {
        role: 'button',
        tabIndex: 0,
        onClick: onOpen,
        onKeyDown: (e: KeyboardEvent) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onOpen();
          }
        },
      }
    : {};
  return (
    <li className={`tl-ev k-${event.kind}${onOpen ? ' go' : ''}`} {...open}>
      <Glyph kind={event.kind} />
      <span className="tl-text">
        {who}
        {text}
      </span>
      <time className="tl-t" dateTime={event.at} title={Number.isNaN(when.getTime()) ? undefined : when.toLocaleString()}>
        {relativeTime(event.at, now)}
      </time>
    </li>
  );
}

/** The filter chips: one row that scrolls sideways when the space is narrow, with a fade on the edge that has more. */
export function TimelineChips({ filter, onFilter }: { filter: TimelineFilter; onFilter: (f: TimelineFilter) => void }) {
  const chips = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ l: false, r: false });
  const measure = () => {
    const el = chips.current;
    if (!el) return;
    const l = el.scrollLeft > 2;
    const r = el.scrollWidth - el.scrollLeft - el.clientWidth > 2;
    setEdge((e) => (e.l === l && e.r === r ? e : { l, r }));
  };
  useEffect(() => {
    const el = chips.current;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className={`tl-bar${edge.l ? ' fade-l' : ''}${edge.r ? ' fade-r' : ''}`}>
      <div ref={chips} className="tl-chips" role="group" aria-label="Filter events" onScroll={measure}>
        {TIMELINE_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`tl-chip${f.id === filter ? ' on' : ''}`}
            aria-pressed={f.id === filter}
            onClick={(e) => {
              onFilter(f.id);
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }}
          >
            {f.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export type TimelineLoad = 'loading' | 'ready' | 'error';

/**
 * Timeline events for one view: fetched with `fetch` (newest first), live `timeline.appended` events that `accept` takes are merged
 * in with `merge`, and after the socket reconnects the list is fetched again and merged. `key` changes start a fresh list.
 */
export function useTimelineEvents(
  key: string,
  fetch: () => Promise<TimelineEvent[]>,
  accept: (e: TimelineEvent) => boolean,
  merge: (current: readonly TimelineEvent[], incoming: readonly TimelineEvent[]) => TimelineEvent[] = mergeTimeline,
) {
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [load, setLoad] = useState<TimelineLoad>('loading');
  const [attempt, setAttempt] = useState(0);
  const fetchRef = useRef(fetch);
  fetchRef.current = fetch;
  const acceptRef = useRef(accept);
  acceptRef.current = accept;

  // After the socket reconnects, events may have been missed: fetch again and merge.
  const conn = useStore((s) => s.conn);
  const prevConn = useRef(conn);
  useEffect(() => {
    if (prevConn.current === 'closed' && conn === 'open') setAttempt((n) => n + 1);
    prevConn.current = conn;
  }, [conn]);

  const shownFor = useRef(key);
  useEffect(() => {
    let alive = true;
    if (shownFor.current !== key) {
      shownFor.current = key;
      setEvents([]);
      setLoad('loading');
    }
    const stop = onServerMessage((m) => {
      if (m.type === 'timeline.appended' && acceptRef.current(m.event)) setEvents((cur) => merge(cur, [m.event]));
    });
    fetchRef
      .current()
      .then((list) => {
        if (!alive) return;
        setEvents((cur) => merge(cur, list));
        setLoad('ready');
      })
      .catch(() => {
        if (alive) setLoad((l) => (l === 'ready' ? l : 'error'));
      });
    return () => {
      alive = false;
      stop();
    };
  }, [key, attempt]);

  const retry = () => {
    setLoad('loading');
    setAttempt((n) => n + 1);
  };
  return { events, load, retry };
}

/** The list under the chips, or the loading, error or empty line. `empty`: what to say when there are no events at all. */
export function TimelineList({ events, shown, load, filter, empty, retry, row }: { events: readonly TimelineEvent[]; shown: readonly TimelineEvent[]; load: TimelineLoad; filter: TimelineFilter; empty: string; retry: () => void; row: (e: TimelineEvent) => ReactNode }) {
  const label = TIMELINE_FILTERS.find((f) => f.id === filter)?.label ?? '';
  if (shown.length > 0) return <ul className="tl-list">{shown.map(row)}</ul>;
  if (load === 'loading') return <div className="rq-empty tl-empty">Loading…</div>;
  if (load === 'error' && events.length === 0) {
    return (
      <div className="rq-empty tl-empty">
        Could not load the timeline.{' '}
        <button type="button" className="tl-link" onClick={retry}>
          Try again
        </button>
      </div>
    );
  }
  return <div className="rq-empty tl-empty">{events.length === 0 ? empty : `Nothing under ${label}.`}</div>;
}

/** The agent panel's Timeline tab: what the agent did, newest first, with filter chips. Live events are added as they arrive. */
export function TimelinePane({ agent }: { agent: AgentSummary }) {
  const id = agent.config.id;
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const now = useNow();
  const { events, load, retry } = useTimelineEvents(
    id,
    () => getTimeline(id, 200),
    (e) => e.agentId === id,
  );
  const shown = applyFilter(events, filter);
  return (
    <div className="tl-wrap">
      <TimelineChips filter={filter} onFilter={setFilter} />
      <TimelineList events={events} shown={shown} load={load} filter={filter} empty="No events yet." retry={retry} row={(e) => <EventLine key={e.id} event={e} now={now} />} />
    </div>
  );
}

