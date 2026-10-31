import type { AgentSummary, Milestones } from '@console/shared';
import { CLOSED_AT_FINISH_TITLE, milestoneBarTitle, milestoneItems } from '../lib/milestones';
import { Icon } from './Icon';

/** The thin segmented bar under a node's sprite (mockup: .mbar). Filled = done, pulsing = current (only while the agent is working, as in the mockup). */
export function MilestoneBar({ milestones, working = false }: { milestones: Milestones | null; working?: boolean }) {
  if (!milestones || milestones.items.length === 0) return null;
  const items = milestoneItems(milestones);
  return (
    <div className="mbar" title={milestoneBarTitle(milestones)} role="img" aria-label={`${milestones.done.length} of ${milestones.items.length} milestones done`}>
      {items.map((it, i) => (
        <i key={i} className={it.state === 'd' ? (it.closed ? 'd x' : 'd') : working && it.state === 'c' ? 'c' : undefined} />
      ))}
    </div>
  );
}

/** The agent panel's Milestones tab (mockup: .ms): a check for each finished one, a marker on the current one. */
export function MilestonesPane({ agent }: { agent: AgentSummary }) {
  const m = agent.status.milestones;
  if (!m || m.items.length === 0) {
    return (
      <div className="ms-wrap">
        <div className="rq-empty">No milestones yet. {agent.config.name} sets them with the milestones tool when it plans its work.</div>
      </div>
    );
  }
  return (
    <ul className="ms">
      {milestoneItems(m).map(({ label, state, closed }, i) => (
        <li key={i} className={closed ? 'd x' : state} title={closed ? CLOSED_AT_FINISH_TITLE : undefined}>
          <span className="box">{state === 'd' && <Icon name="check" />}</span>
          {label}
          <span className="m">{closed ? 'closed at finish' : state === 'd' ? 'done' : state === 'c' ? 'in progress' : 'pending'}</span>
        </li>
      ))}
    </ul>
  );
}
