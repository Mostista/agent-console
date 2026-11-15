import { useState } from 'react';
import type { TimelineEvent } from '@console/shared';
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

/** The inbox column's Activity view: every agent's timeline in one feed, newest first, with the Timeline tab's filter chips. */
export function ActivityFeed() {
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const now = useNow();
  const { events, load, retry } = useTimelineEvents('team', fetchTeam, everyEvent, mergeActivity);
  const shown = applyFilter(events, filter);
  return (
    <div className="tl-wrap">
      <TimelineChips filter={filter} onFilter={setFilter} />
      <TimelineList events={events} shown={shown} load={load} filter={filter} empty="Nothing has happened yet." retry={retry} row={(e) => <ActivityRow key={e.id} event={e} now={now} />} />
    </div>
  );
}
