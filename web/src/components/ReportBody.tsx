import '../styles/shelf.css';
import { useShallow } from 'zustand/react/shallow';
import type { AgentSummary, FinishedInfo } from '@console/shared';
import { menuActions } from '../lib/agentActions';
import { closedAtFinishTitles } from '../lib/board';
import { useStore } from '../state/store';
import { Sprite } from './Sprite';

/**
 * A finished agent's completion report: Outcome, Worked with, Decisions worth knowing and what the console closed at finish.
 * Shown in the shelf's report popover and as the last card of the agent's chat. `onOpenAgent` runs before a "Worked with" chip
 * opens that agent's chat (the popover closes itself there).
 */
export function ReportBody({ agent, onOpenAgent }: { agent: AgentSummary & { finished: FinishedInfo }; onOpenAgent?: () => void }) {
  const report = agent.finished.report;
  const workedWith = report.workedWith ?? [];
  const decisions = report.decisions ?? [];
  const closedAtFinish = closedAtFinishTitles(agent.status.board);
  const others = useStore(useShallow((s) => workedWith.map((w) => s.agents[w.agentId])));

  return (
    <div className="rp-report">
      <h3>Outcome</h3>
      <p className="rp-outcome">{report.outcome.trim() === '' ? 'No outcome was written.' : report.outcome}</p>

      <h3>Worked with</h3>
      {workedWith.length === 0 ? (
        <p className="rp-none">Worked alone</p>
      ) : (
        <div className="rp-chips">
          {workedWith.map((w, i) => {
            const other = others[i];
            const label = other?.config.name ?? w.name;
            return other ? (
              <button
                key={w.agentId}
                type="button"
                className="rp-chip"
                title={`Open ${label}'s chat`}
                onClick={() => {
                  onOpenAgent?.();
                  menuActions.openChat(w.agentId, 'node');
                }}
              >
                <Sprite sprite={other.config.sprite} size={16} />
                <span>{label}</span>
              </button>
            ) : (
              <span key={w.agentId} className="rp-chip gone" title="No longer exists">
                <span>{label}</span>
              </span>
            );
          })}
        </div>
      )}

      {decisions.length > 0 && (
        <>
          <h3>Decisions worth knowing</h3>
          <ul className="rp-list">
            {decisions.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>
        </>
      )}

      {closedAtFinish.length > 0 && (
        <>
          <h3>Closed at finish</h3>
          <ul className="rp-list" title="Closed by the console when the agent finished; the agent did not tick them">
            {closedAtFinish.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
