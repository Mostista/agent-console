import '../styles/files.css';
import { Fragment, useEffect, useRef, useState } from 'react';
import type { AgentSummary, ChangedFile, DiffLine, DiffPart, FileDiffResponse } from '@console/shared';
import { api } from '../lib/api';
import { changedBy, filesHeadline, partTitle, scopeIds, scopeStamp } from '../lib/changes';
import { errText } from '../lib/errText';
import { relativeTime } from '../lib/inbox';
import { openPathWithToast } from '../lib/openPath';
import { splitAfterSeparators } from '../lib/pathBreaks';
import { throttleDelay } from '../lib/throttle';
import { useNow } from '../lib/useNow';
import { useStore } from '../state/store';
import { Icon } from './Icon';

/** At most one list request per this many ms; the trailing one is kept so the newest change is always fetched. */
const REFRESH_MS = 2000;

const MINUS = '−';

/** A diff that was asked for: `data` stays on screen while a newer one loads. */
interface DiffState {
  data?: FileDiffResponse;
  error?: string;
}

function When({ iso, now }: { iso: string; now: number }) {
  const d = new Date(iso);
  return (
    <time dateTime={iso} title={Number.isNaN(d.getTime()) ? undefined : d.toLocaleString()}>
      {relativeTime(iso, now)}
    </time>
  );
}

/** A path in mono that may wrap only after a separator. */
function PathLabel({ text }: { text: string }) {
  return (
    <>
      {splitAfterSeparators(text).map((piece, k) => (
        <Fragment key={k}>
          {k > 0 && <wbr />}
          {piece}
        </Fragment>
      ))}
    </>
  );
}

function Counts({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="fc-n mono">
      {added > 0 && <span className="fc-add">+{added}</span>}
      {removed > 0 && (
        <span className="fc-del">
          {MINUS}
          {removed}
        </span>
      )}
    </span>
  );
}

function Line({ line }: { line: DiffLine }) {
  const kind = line.t === '+' ? 'add' : line.t === '-' ? 'del' : 'ctx';
  return (
    <div className={`fd-l ${kind}`}>
      <span className="fd-g" aria-hidden="true">
        {line.t === '-' ? MINUS : line.t}
      </span>
      {line.text}
    </div>
  );
}

function Part({ part, now }: { part: DiffPart; now: number }) {
  return (
    <div className="fd-part">
      <div className="fd-h">
        {partTitle(part)} · <When iso={part.at} now={now} />
      </div>
      {part.lines.length === 0 ? (
        <div className="fd-none">No text change</div>
      ) : (
        <div className="fd-code mono">
          <div className="fd-lines">
            {part.lines.map((l, i) => (
              <Line key={i} line={l} />
            ))}
          </div>
        </div>
      )}
      {part.cut > 0 && (
        <div className="fd-cut">
          {part.cut} more {part.cut === 1 ? 'line' : 'lines'} not shown
        </div>
      )}
    </div>
  );
}

function FileRow({ file, open, diff, now, onToggle }: { file: ChangedFile; open: boolean; diff: DiffState | undefined; now: number; onToggle: () => void }) {
  const by = changedBy(file).join(', ');
  return (
    <li className={`fc${open ? ' open' : ''}`}>
      <div className="fc-row">
        <button type="button" className="fc-head" aria-expanded={open} onClick={onToggle}>
          <Icon name="chev" className="fc-chev" />
          <span className="fc-main">
            <span className="fc-label">
              <span className="mono" title={file.path}>
                <PathLabel text={file.label} />
              </span>
              {file.created && <span className="tag dim fc-new">new</span>}
            </span>
            <span className="fc-meta">
              {by}
              {by && ' · '}
              <When iso={file.lastAt} now={now} />
              {file.edits.length > 1 && ` · ${file.edits.length} edits`}
            </span>
          </span>
          <Counts added={file.added} removed={file.removed} />
        </button>
        <button type="button" className="icon-btn fc-open" title="Open file" aria-label="Open file" onClick={() => void openPathWithToast(file.path)}>
          <Icon name="external" />
        </button>
      </div>
      {open && (
        <div className="fc-diff">
          {diff?.data ? (
            diff.data.parts.map((p, i) => <Part key={i} part={p} now={now} />)
          ) : diff?.error ? (
            <div className="fd-none">Could not load the changes: {diff.error}</div>
          ) : (
            <div className="fd-none">Loading…</div>
          )}
          {diff?.data && diff.error && <div className="fd-none">Could not refresh the changes: {diff.error}</div>}
        </div>
      )}
    </li>
  );
}

/**
 * The agent panel's Files tab: every file the agent (and an orchestrator's workers) wrote or edited with the file tools, newest
 * first. A row opens to show each change as lines. The list is fetched again when anyone in scope does something, at most every 2 s.
 */
export function FilesPane({ agent }: { agent: AgentSummary }) {
  const id = agent.config.id;
  const now = useNow();
  const stamp = useStore((s) => scopeStamp(s.agents, scopeIds(s.agents, id), s.activity));
  const hasWorkers = useStore((s) => scopeIds(s.agents, id).length > 1);

  const [files, setFiles] = useState<ChangedFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [diffs, setDiffs] = useState<Record<string, DiffState>>({});

  const idRef = useRef(id);
  idRef.current = id;
  /** The `lastAt` each file's diff was last asked for, so a list refresh fetches it again only when the file changed. */
  const requested = useRef<Record<string, string>>({});
  const lastFetchAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);

  const load = () => {
    const forId = idRef.current;
    const mine = ++seq.current;
    lastFetchAt.current = Date.now();
    api.changes(forId).then(
      (res) => {
        if (idRef.current !== forId || mine !== seq.current) return;
        setFiles(res.files);
        setError(null);
      },
      (e: unknown) => {
        if (idRef.current !== forId || mine !== seq.current) return;
        setError(errText(e));
      },
    );
  };
  const loadRef = useRef(load);
  loadRef.current = load;

  // Another agent: start from nothing.
  const shownFor = useRef(id);
  useEffect(() => {
    if (shownFor.current === id) return;
    shownFor.current = id;
    setFiles(null);
    setError(null);
    setOpen({});
    setDiffs({});
    requested.current = {};
    lastFetchAt.current = 0;
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, [id]);

  // Fetch on mount and whenever anyone in scope did something, throttled; a pending trailing call fetches the newest list.
  useEffect(() => {
    if (timer.current !== null) return;
    timer.current = setTimeout(
      () => {
        timer.current = null;
        loadRef.current();
      },
      throttleDelay(lastFetchAt.current, Date.now(), REFRESH_MS),
    );
  }, [id, stamp]);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    },
    [],
  );

  // Open rows: fetch the diff when opened, and again when the list shows the file changed since.
  useEffect(() => {
    if (!files) return;
    for (const f of files) {
      if (!open[f.path] || requested.current[f.path] === f.lastAt) continue;
      const forId = id;
      const path = f.path;
      const lastAt = f.lastAt;
      requested.current[path] = lastAt;
      api.fileDiff(forId, path).then(
        (data) => {
          if (idRef.current !== forId || requested.current[path] !== lastAt) return;
          setDiffs((d) => ({ ...d, [path]: { data } }));
        },
        (e: unknown) => {
          if (idRef.current !== forId || requested.current[path] !== lastAt) return;
          // A failed fetch is tried again on the next change to the file or when the row is opened again.
          delete requested.current[path];
          setDiffs((d) => ({ ...d, [path]: { data: d[path]?.data, error: errText(e) } }));
        },
      );
    }
  }, [files, open, id]);

  const toggle = (path: string) =>
    setOpen((o) => {
      const next = { ...o };
      if (next[path]) delete next[path];
      else next[path] = true;
      return next;
    });

  return (
    <div className="fp">
      {error && <div className="fp-err">Could not load the files: {error}</div>}
      {files === null ? (
        !error && <div className="rq-empty">Loading…</div>
      ) : files.length === 0 ? (
        <div className="rq-empty">No files changed yet. Only changes made with the Write and Edit tools show here; a file written by a shell command does not.</div>
      ) : (
        <>
          <h3 className="rq-h">
            {filesHeadline(files.length)}
            {hasWorkers && <span className="fp-note">its own and its workers'</span>}
          </h3>
          <ul className="fp-list">
            {files.map((f) => (
              <FileRow key={f.path} file={f} open={!!open[f.path]} diff={diffs[f.path]} now={now} onToggle={() => toggle(f.path)} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
