import type { AgentSummary, Milestones } from '@console/shared';
import { Icon } from './Icon';

/** The thin segmented bar under a node's sprite (mockup: .mbar). Filled = done, pulsing = current (only while the agent is working, as in the mockup). */
export function MilestoneBar({ milestones, working = false }: { milestones: Milestones | null; working?: boolean }) {
  if (!milestones || milestones.items.length === 0) return null;
  const done = new Set(milestones.done);
  return (
    <div className="mbar" title={`${milestones.done.length} of ${milestones.items.length} milestones`} role="img" aria-label={`${milestones.done.length} of ${milestones.items.length} milestones done`}>
      {milestones.items.map((_, i) => (
        <i key={i} className={done.has(i) ? 'd' : working && milestones.current === i ? 'c' : undefined} />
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
  const done = new Set(m.done);
  return (
    <ul className="ms">
      {m.items.map((label, i) => {
        const state = done.has(i) ? 'd' : m.current === i ? 'c' : 'e';
        return (
          <li key={i} className={state}>
            <span className="box">{state === 'd' && <Icon name="check" />}</span>
            {label}
            <span className="m">{state === 'd' ? 'done' : state === 'c' ? 'in progress' : 'pending'}</span>
          </li>
        );
      })}
    </ul>
  );
}
