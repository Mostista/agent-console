import { useEffect, useRef, useState } from 'react';
import { ApiRequestError } from '../lib/api';
import { formatFiveHour, formatPercent, formatTokens, pauseResultText } from '../lib/format';
import { useStore } from '../state/store';
import { Icon } from './Icon';

type PauseState = { kind: 'idle' } | { kind: 'pausing' } | { kind: 'done'; text: string } | { kind: 'failed'; text: string };

const RESULT_MS = 4000;

/** "5h 32% · resets 14:00": the label and the reset part are muted, the percent is not (as the week cell). */
function FiveHour({ text }: { text: string }) {
  const m = /^5h (\S+)(?: · (.+))?$/.exec(text);
  if (!m) return <>{text}</>;
  return (
    <>
      <span>5h</span> {m[1]}
      {m[2] && <span> · {m[2]}</span>}
    </>
  );
}

export function UsageBar() {
  const usage = useStore((s) => s.usage);
  const pauseAll = useStore((s) => s.pauseAll);
  const [pause, setPause] = useState<PauseState>({ kind: 'idle' });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const week = usage?.windows.sevenDay ?? null;
  const five = usage?.windows.fiveHour ?? null;
  const weekPct = week ? formatPercent(week.utilization) : null;

  const onPause = async () => {
    if (pause.kind === 'pausing') return;
    if (timer.current) clearTimeout(timer.current);
    setPause({ kind: 'pausing' });
    let next: PauseState;
    try {
      const res = await pauseAll();
      next = { kind: 'done', text: pauseResultText(res.stopped) };
    } catch (e) {
      next = { kind: 'failed', text: `Could not pause: ${e instanceof ApiRequestError || e instanceof Error ? e.message : String(e)}` };
    }
    setPause(next);
    timer.current = setTimeout(() => setPause({ kind: 'idle' }), RESULT_MS);
  };

  const pausing = pause.kind === 'pausing';
  return (
    <footer className="usage">
      <span className="u-l">Week</span>
      <div className="u-track" title={weekPct === null ? 'No usage data yet. It appears after the first agent run.' : `${weekPct}% of your weekly Max plan limit`}>
        <div className="u-fill" style={{ width: `${weekPct ?? 0}%` }} />
      </div>
      <span className="u-v">{weekPct === null ? <span>--</span> : <>{weekPct}%</>}</span>
      <span className="u-div" />
      <span className="u-v" title="Five-hour usage window">
        <FiveHour text={formatFiveHour(five)} />
      </span>
      <span className="u-div" />
      <span className="u-l">Past hour</span>
      <span className="u-v">{usage ? `${formatTokens(usage.pastHourTokens)} tok` : '--'}</span>
      <span className="u-sp" />
      <span className={`pause-result${pause.kind === 'failed' ? ' bad' : ''}`} role="status" aria-live="polite">
        {pause.kind === 'done' || pause.kind === 'failed' ? pause.text : ''}
      </span>
      <button type="button" className="btn" disabled={pausing} aria-busy={pausing} title="Stop every working or queued agent" onClick={() => void onPause()}>
        {pausing ? <i className="spin" aria-hidden="true" /> : <Icon name="pause" />}
        {pausing ? 'Pausing…' : 'Pause all'}
      </button>
    </footer>
  );
}
