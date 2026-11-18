import '../styles/shelf.css';
import { Fragment } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { AgentSummary, CompletionReport } from '@console/shared';
import { menuActions } from '../lib/agentActions';
import { closedAtFinishTitles } from '../lib/board';
import { checkLine, checkNeedsUser, lineCounts } from '../lib/changes';
import { splitAfterSeparators } from '../lib/pathBreaks';
import { Icon } from './Icon';
import { useStore } from '../state/store';
import { Sprite } from './Sprite';

/**
 * A report: Outcome, Worked with, Decisions worth knowing, the files changed, the pages the console opened itself, (for the finished
 * agent's own report) what the console closed at delivery, and last what the agent would do next. With `pickNext` each next step is a
 * button that sends it (the open delivery of a resting agent).
 * Shown in the shelf's report popover, as the last card of a finished agent's chat and in each delivery card. `onOpenAgent` runs
 * before a "Worked with" chip opens that agent's chat (the popover closes itself there).
 */
export function ReportBody({
  agent,
  report,
  onOpenAgent,
  pickNext,
}: {
  agent: AgentSummary;
  report: CompletionReport;
  onOpenAgent?: () => void;
  pickNext?: { onPick: (step: string) => void; disabled: boolean };
}) {
  const workedWith = report.workedWith ?? [];
  const decisions = report.decisions ?? [];
  const next = report.next ?? [];
  const files = report.files ?? [];
  const checks = report.checks ?? [];
  // The board's "closed at delivery" items belong to the finish, not to a delivery's report.
  const closedAtFinish = report === agent.finished?.report ? closedAtFinishTitles(agent.status.board) : [];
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

      {files.length > 0 && (
        <>
          <h3>Files changed</h3>
          <ul className="rp-files">
            {files.map((f) => (
              <li key={f.path}>
                <span className="rp-f-main">
                  <span className="mono" title={f.path}>
                    {splitAfterSeparators(f.label).map((piece, k) => (
                      <Fragment key={k}>
                        {k > 0 && <wbr />}
                        {piece}
                      </Fragment>
                    ))}
                  </span>
                  {f.created && <span className="tag dim rp-new">new</span>}
                  {f.by.some((n) => n !== agent.config.name) && <span className="rp-by"> by {f.by.join(', ')}</span>}
                </span>
                <span className="rp-f-n mono">{lineCounts(f.added, f.removed)}</span>
              </li>
            ))}
            {(report.filesTotal ?? 0) > files.length && <li className="rp-more">and {(report.filesTotal ?? 0) - files.length} more</li>}
          </ul>
        </>
      )}

      {checks.length > 0 && (
        <>
          <h3 title="The console opened these pages itself when the agent delivered">Checked by the console</h3>
          <ul className="rp-checks">
            {checks.map((c) => {
              const need = checkNeedsUser(c);
              return (
                <li key={c.path} className={need ? 'need' : c.ok ? 'ok' : 'none'}>
                  <div className="rp-c-line">
                    {c.ok ? <Icon name="check" className="rp-tick" /> : <span className="rp-tick" aria-hidden="true" />}
                    <span>
                      <span className="mono" title={c.path}>
                        {c.label}
                      </span>{' '}
                      <span className="rp-c-what">{checkLine(c)}</span>
                    </span>
                  </div>
                  {need && c.errors.length > 0 && (
                    <ul className="rp-c-errs mono">
                      {c.errors.map((e, i) => (
                        <li key={i}>{e}</li>
                      ))}
                      {c.found > c.errors.length && <li>and {c.found - c.errors.length} more</li>}
                    </ul>
                  )}
                </li>
              );
            })}
            {(report.pagesNotChecked ?? 0) > 0 && (
              <li className="rp-more">
                {report.pagesNotChecked} more changed {report.pagesNotChecked === 1 ? 'page was' : 'pages were'} not opened
              </li>
            )}
          </ul>
        </>
      )}

      {closedAtFinish.length > 0 && (
        <>
          <h3>Closed by the console</h3>
          <ul className="rp-list" title="Closed by the console when the agent delivered; the agent did not tick them">
            {closedAtFinish.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </>
      )}

      {next.length > 0 && (
        <>
          <h3 title={pickNext ? 'What it would do next. Click one to send it as your message, or write your own.' : 'What it would do next'}>Next</h3>
          {pickNext ? (
            <div className="dl-next" role="group" aria-label="Send a next step">
              {next.map((s, i) => (
                <button key={i} type="button" className="btn" disabled={pickNext.disabled} title="Send this step to the agent as your message" onClick={() => pickNext.onPick(s)}>
                  {s}
                </button>
              ))}
            </div>
          ) : (
            <ul className="rp-list">
              {next.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
