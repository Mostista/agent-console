import { isBusy } from '../lib/agentView';
import { formatPercent, formatTokens, formatWeekday } from '../lib/format';
import { useStore } from '../state/store';
import { Icon } from './Icon';

export function UsageBar() {
  const usage = useStore((s) => s.usage);
  const busyCount = useStore((s) => Object.values(s.agents).filter((a) => isBusy(a.status.state)).length);
  const pauseAll = useStore((s) => s.pauseAll);

  const week = usage?.windows.sevenDay ?? null;
  const five = usage?.windows.fiveHour ?? null;
  const weekPct = week ? formatPercent(week.utilization) : null;
  const reset = week ? formatWeekday(week.resetsAt) : '';

  return (
    <footer className="usage">
      <span className="u-l">Week</span>
      <div className="u-track" title={weekPct === null ? 'No usage data yet. It appears after the first agent run.' : `${weekPct}% of your weekly Max plan limit`}>
        <div className="u-fill" style={{ width: `${weekPct ?? 0}%` }} />
      </div>
      <span className="u-v">
        {weekPct === null ? <span>--</span> : <>{weekPct}%{reset && <span> · resets {reset}</span>}</>}
      </span>
      <span className="u-div" />
      <span className="u-v" title="Five-hour usage window">
        <span>5h</span> {five ? `${formatPercent(five.utilization)}%` : '--'}
      </span>
      <span className="u-div" />
      <span className="u-l">Past hour</span>
      <span className="u-v">{usage ? `${formatTokens(usage.pastHourTokens)} tok` : '--'}</span>
      <span className="u-sp" />
      <button type="button" className="btn" disabled={busyCount === 0} title={busyCount === 0 ? 'No agents are working' : `Stop ${busyCount} working agent${busyCount === 1 ? '' : 's'}`} onClick={() => void pauseAll()}>
        <Icon name="pause" />
        Pause all
      </button>
    </footer>
  );
}
