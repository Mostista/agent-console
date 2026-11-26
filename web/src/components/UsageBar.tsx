import { useEffect, useRef, useState } from 'react';
import { api, ApiRequestError } from '../lib/api';
import { teamStatus, weekCell } from '../lib/cutoff';
import { errText } from '../lib/errText';
import { formatFiveHour, formatTokens, pauseResultText } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useStore } from '../state/store';
import { CUTOFF_HINT, CutoffSlider } from './CutoffSlider';
import { Icon } from './Icon';

type PauseState = { kind: 'idle' } | { kind: 'pausing' } | { kind: 'resuming' } | { kind: 'done'; text: string } | { kind: 'failed'; text: string };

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

/** The mockup's "Team controls" popover above the bar: holds the weekly cutoff slider. Closes on Esc or a click outside. */
function TeamLimits({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const el = ref.current;
      if (el && !el.contains(e.target as Node) && !(e.target as Element).closest?.('[data-pop-btn]')) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="u-pop" ref={ref} role="dialog" aria-label="Team limits">
      <h3>Team limits</h3>
      <div className="u-pr">
        <CutoffSlider id="ub-cutoff" hint={CUTOFF_HINT} />
      </div>
    </div>
  );
}

export function UsageBar() {
  const usage = useStore((s) => s.usage);
  const weeklyCutoff = useStore((s) => s.settings?.weeklyCutoff);
  const pauseAll = useStore((s) => s.pauseAll);
  // Counts down each second while agents wait to be continued after a restart.
  const now = useNow(usage?.resumeAfterRestart ? 1000 : 30_000);
  const status = teamStatus(usage, now);
  const [pause, setPause] = useState<PauseState>({ kind: 'idle' });
  const [popOpen, setPopOpen] = useState(false);
  const retryOutage = useStore((s) => s.retryOutage);
  const showToast = useStore((s) => s.showToast);
  const [retrying, setRetrying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const week = weekCell(usage, weeklyCutoff);
  const five = usage?.windows.fiveHour ?? null;

  const onPause = async () => {
    if (pause.kind === 'pausing' || pause.kind === 'resuming') return;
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

  // The team flag follows over the websocket (usage.teamPaused); the button turns back into "Pause all" with it.
  const onResume = async () => {
    if (pause.kind === 'pausing' || pause.kind === 'resuming') return;
    if (timer.current) clearTimeout(timer.current);
    setPause({ kind: 'resuming' });
    let next: PauseState;
    try {
      await api.resume();
      next = { kind: 'done', text: 'Resumed' };
    } catch (e) {
      next = { kind: 'failed', text: `Could not resume: ${e instanceof Error ? e.message : String(e)}` };
    }
    setPause(next);
    timer.current = setTimeout(() => setPause({ kind: 'idle' }), RESULT_MS);
  };

  // A sign-out or a lost connection: end the wait now. The answer is the new usage; a failure is a toast.
  const onRetry = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await retryOutage();
    } catch (e) {
      showToast(`Could not try again: ${errText(e)}`);
    } finally {
      setRetrying(false);
    }
  };

  const pausing = pause.kind === 'pausing';
  const busy = pausing || pause.kind === 'resuming';
  const over = week.over ? ' over' : '';
  return (
    <footer className="usage">
      <span className="u-l">Week</span>
      <div className="u-track" title={week.title}>
        <div className={`u-fill${over}`} style={{ width: `${week.pct ?? 0}%` }} />
      </div>
      <span className={`u-v${over}`} data-week-cell>
        {week.pct === null ? (
          <span>--</span>
        ) : (
          <>
            {week.pct}%{week.reset && <span> · {week.reset}</span>}
          </>
        )}
      </span>
      <span className="u-div" />
      <span className="u-v" title="Five-hour usage window">
        <FiveHour text={formatFiveHour(five)} />
      </span>
      <span className="u-div" />
      <span className="u-l">Past hour</span>
      <span className="u-v">{usage ? `${formatTokens(usage.pastHourTokens)} tok` : '--'}</span>
      <span className="u-sp" />
      {/* The result of a click for a few seconds, otherwise what the team is waiting for. */}
      {pause.kind === 'done' || pause.kind === 'failed' ? (
        <span className={`pause-result${pause.kind === 'failed' ? ' bad' : ''}`} role="status" aria-live="polite">
          {pause.text}
        </span>
      ) : (
        <span className={`pause-result${status.amber ? ' amb' : ''}`} role="status" aria-live="polite" title={status.title} data-team-status>
          {status.text}
          {status.fix && (
            <>
              {' · '}
              {status.fix.before}
              <code className="mono">{status.fix.command}</code>
              {status.fix.after}
            </>
          )}
        </span>
      )}
      {status.retry && (
        <button type="button" className="btn" disabled={retrying} aria-busy={retrying} title="Try reaching Claude now instead of waiting for the next check" onClick={() => void onRetry()}>
          {retrying && <i className="spin" aria-hidden="true" />}
          Try now
        </button>
      )}
      {status.button === 'resume' ? (
        <button type="button" className="btn" disabled={busy} aria-busy={pause.kind === 'resuming'} title="Continue the interrupted turns and deliver the held messages" onClick={() => void onResume()}>
          {pause.kind === 'resuming' ? <i className="spin" aria-hidden="true" /> : <Icon name="play" />}
          {pause.kind === 'resuming' ? 'Resuming…' : 'Resume all'}
        </button>
      ) : (
        <button
          type="button"
          className="btn"
          disabled={busy}
          aria-busy={pausing}
          title={status.button === 'keep' ? 'Keep every agent paused instead of continuing the interrupted ones' : 'Pause the team: every agent stops now and continues on Resume all'}
          onClick={() => void onPause()}
        >
          {pausing ? <i className="spin" aria-hidden="true" /> : <Icon name="pause" />}
          {pausing ? 'Pausing…' : status.button === 'keep' ? 'Keep paused' : 'Pause all'}
        </button>
      )}
      <button
        type="button"
        className={`icon-btn${popOpen ? ' open' : ''}`}
        data-pop-btn
        title="Team limits"
        aria-label="Team limits"
        aria-expanded={popOpen}
        onClick={() => setPopOpen((o) => !o)}
      >
        <Icon name="up2" />
      </button>
      <TeamLimits open={popOpen} onClose={() => setPopOpen(false)} />
    </footer>
  );
}
