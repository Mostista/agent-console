import type { Milestones } from '@console/shared';

/** Hover text for an item that `finish` closed itself (the agent never ticked it). */
export const CLOSED_AT_FINISH_TITLE = 'closed at finish, not ticked by the agent';

/** How one milestone shows: 'd' ticked (or closed), 'c' current, 'e' pending. `closed` marks a 'd' that `finish` closed. */
export interface MilestoneItemView {
  label: string;
  state: 'd' | 'c' | 'e';
  closed: boolean;
}

export function milestoneItems(m: Milestones): MilestoneItemView[] {
  const done = new Set(m.done);
  const closed = new Set(m.closedAtFinish ?? []);
  return m.items.map((label, i) => {
    const isDone = done.has(i);
    return { label, state: isDone ? 'd' : m.current === i ? 'c' : 'e', closed: isDone && closed.has(i) };
  });
}

/** Titles of the items `finish` closed, in list order (the completion report lists them). */
export function closedAtFinishTitles(m: Milestones | null): string[] {
  return m ? milestoneItems(m).filter((it) => it.closed).map((it) => it.label) : [];
}

/** The bar's hover text: the count still reads n/n; closed items are added in a clause. */
export function milestoneBarTitle(m: Milestones): string {
  const closed = closedAtFinishTitles(m).length;
  return `${m.done.length} of ${m.items.length} milestones${closed > 0 ? `, ${closed} closed at finish` : ''}`;
}
