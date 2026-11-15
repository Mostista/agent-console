import { Fragment, useEffect, useState } from 'react';
import type { TimelineEvent } from '@console/shared';
import { loadActivitySeen, newSinceSplit, saveActivitySeen } from '../lib/layoutPrefs';
import { getTeamTimeline } from '../lib/settingsApi';
import { applyFilter, mergeActivity, type TimelineFilter } from '../lib/timeline';
import { useNow } from '../lib/useNow';
import { useStore } from '../state/store';
import { Sprite } from './Sprite';
import { EventLine, TimelineChips, TimelineList, useTimelineEvents } from './TimelinePane';

const fetchTeam = () => getTeamTimeline(200);
const everyEvent = () => true;

/** One Activity row: the agent's sprite and name in front of its timeline line; the row opens that agent's panel. */
function ActivityRow({ event, now }: { event: TimelineEvent; now: number }) {
  const agent = useStore((s) => s.agents[event.agentId]);
  const setPanel = useStore((s) => s.setPanel);
  const who = agent ? (
    <span className="tl-who">
      <Sprite sprite={agent.config.sprite} size={16} />
      <b>{agent.config.name}</b>
    </span>
  ) : (
    <span className="tl-who">
      <b>removed agent</b>
    </span>
  );
  return <EventLine event={event} now={now} who={who} onOpen={agent ? () => setPanel(agent.config.id) : undefined} />;
}

/**
 * When the Activity view was last visible, read once when it opens (and again when the page comes back), and stored when it
 * closes or the page is hidden.
 */
function useLastSeen(): number | null {
  const [seenAt, setSeenAt] = useState<number | null>(() => loadActivitySeen());
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') saveActivitySeen(Date.now());
      else setSeenAt(loadActivitySeen());
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      saveActivitySeen(Date.now());
    };
  }, []);
  return seenAt;
}

/** The inbox column's Activity view: every agent's timeline in one feed, newest first, with the Timeline tab's filter chips. */
export function ActivityFeed() {
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const now = useNow();
  const seenAt = useLastSeen();
  const { events, load, retry } = useTimelineEvents('team', fetchTeam, everyEvent, mergeActivity);
  const shown = applyFilter(events, filter);
  const split = newSinceSplit(shown, seenAt);
  return (
    <div className="tl-wrap">
      <TimelineChips filter={filter} onFilter={setFilter} />
      <TimelineList
        events={events}
        shown={shown}
        load={load}
        filter={filter}
        empty="Nothing has happened yet."
        retry={retry}
        row={(e) =>
          e.id === split ? (
            <Fragment key={e.id}>
              <li className="fin-note" data-new-since>
                <span>New since you last looked</span>
              </li>
              <ActivityRow event={e} now={now} />
            </Fragment>
          ) : (
            <ActivityRow key={e.id} event={e} now={now} />
          )
        }
      />
    </div>
  );
}
