import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { InboxDecision, InboxItem } from '@console/shared';
import { isBusy } from '../lib/agentView';
import {
  answeredStatus,
  decisionButtons,
  isQuestionCard,
  kindNoun,
  kindVerb,
  optionForKey,
  questionOptions,
  questionOutcome,
  relativeTime,
  requestPurpose,
  sendsOnEnter,
  statusTag,
  typedAnswer,
} from '../lib/inbox';
import { overflowsLines } from '../lib/transcript';
import { useNow } from '../lib/useNow';
import { useStore } from '../state/store';
import { Icon } from './Icon';
import { Markdown } from './Markdown';
import { Sprite } from './Sprite';

/** The small "i" after an agent-written purpose: whose words these are, said quietly. */
function InfoGlyph({ text }: { text: string }) {
  return (
    <span className="c-info" role="img" tabIndex={0} aria-label={text} title={text}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6" />
        <path d="M8 7.2v3.6" />
        <circle cx="8" cy="4.9" r=".5" />
      </svg>
    </span>
  );
}

/** A speech bubble: "add a comment" without the words. */
function CommentGlyph() {
  return (
    <svg className="ico" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 3.5h10a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-.5.5H7.5L5 13v-2.5H3a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5z" />
    </svg>
  );
}

/** Lines of a question's detail shown before "Expand". */
const DETAIL_LINES = 5;

/** The question's detail: light Markdown, about five lines with a fade, "Expand" / "Collapse" only when it really is longer. */
function QuestionDetail({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [overflow, setOverflow] = useState(false);
  // Measure the laid-out height, not the characters: the card's width changes with the inbox and the panel.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setOverflow(overflowsLines(el.scrollHeight, parseFloat(getComputedStyle(el).lineHeight), DETAIL_LINES));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);
  const folded = overflow && !expanded;
  return (
    <>
      <div ref={ref} id={id} className={`q-detail${folded ? ' folded' : ''}`} style={{ ['--q-lines' as string]: DETAIL_LINES }}>
        <Markdown text={text} />
      </div>
      {overflow && (
        <button type="button" className="link-btn q-more" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Collapse' : 'Expand'}
        </button>
      )}
    </>
  );
}

interface QuestionProps {
  options: string[];
  /** The "Other…" field and its text live in the card, so a failed send does not lose what was typed. */
  other: boolean;
  setOther: (open: boolean) => void;
  text: string;
  setText: (text: string) => void;
  name: string;
  busy: boolean;
  /** An option or the typed text. */
  onAnswer: (answer: string) => void;
  onSkip: () => void;
}

/** The ways to answer a question: the options (one click answers), "Other…" (own words), and a quiet Skip. Without options the text field is shown at once. */
function QuestionControls({ options, other, setOther, text, setText, name, busy, onAnswer, onSkip }: QuestionProps) {
  const otherBtn = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  // After a failed send the card comes back: put the cursor back in the field so Enter sends again.
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy) field.current?.focus();
    wasBusy.current = busy;
  }, [busy]);
  const typed = typedAnswer(text);
  const showField = options.length === 0 || other;
  const send = () => {
    if (typed !== null && !busy) onAnswer(typed);
  };
  const closeOther = () => {
    setOther(false);
    // the button that opened the field comes back: keep the keyboard where it was
    requestAnimationFrame(() => otherBtn.current?.focus());
  };
  const onFieldKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (sendsOnEnter(e.nativeEvent)) {
      e.preventDefault();
      send();
    } else if (e.key === 'Escape' && options.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      closeOther();
    }
  };
  return (
    <div className="q-ans">
      {options.length > 0 && (
        <div className="q-opts" role="group" aria-label="Answers">
          {options.map((o, i) => (
            <button key={o} type="button" className="q-opt" disabled={busy} aria-keyshortcuts={String(i + 1)} onClick={() => onAnswer(o)}>
              <span className="q-n" aria-hidden="true">
                {i + 1}
              </span>
              <span className="q-t">{o}</span>
            </button>
          ))}
          {!other && (
            <button ref={otherBtn} type="button" className="q-opt q-other" disabled={busy} onClick={() => setOther(true)}>
              <span className="q-t">Other…</span>
            </button>
          )}
        </div>
      )}
      {showField && (
        <div className="q-field">
          <textarea
            ref={field}
            value={text}
            rows={2}
            placeholder={options.length > 0 ? 'Your own answer' : 'Type your answer'}
            aria-label={`Your answer to ${name}`}
            autoFocus={options.length > 0}
            disabled={busy}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onFieldKey}
          />
          <div className="q-send">
            <button type="button" className="btn primary" disabled={busy || typed === null} onClick={send}>
              Send
            </button>
            <span className="q-hint">Enter to send</span>
          </div>
        </div>
      )}
      <button type="button" className="link-btn q-skip" disabled={busy} onClick={onSkip}>
        Skip — let the agent decide
      </button>
    </div>
  );
}

interface Props {
  item: InboxItem;
  /** "inbox": the right column (sprite, name and verb on the head). "panel": the agent's Requests tab (the agent is already known). */
  where: 'inbox' | 'panel';
}

/**
 * One request card (mockup: .card). Accept/Veto, or Approve/Deny for a permission prompt, with an optional comment sent along.
 * A question gets its options as buttons instead (one click answers), "Other…" for the user's own words, and Skip.
 */
export function InboxCard({ item, where }: Props) {
  const agent = useStore((s) => s.agents[item.agentId]);
  const flashing = useStore((s) => s.flash[item.id] === true);
  const optimistic = useStore((s) => s.answering[item.id]);
  const resolve = useStore((s) => s.resolveInbox);
  const retry = useStore((s) => s.retryDelivery);
  const now = useNow();
  const [open, setOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<InboxDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [other, setOther] = useState(false);
  const [text, setText] = useState('');

  const name = agent?.config.name ?? 'an agent';
  const isQuestion = isQuestionCard(item);
  const options = questionOptions(item);

  // Answered, but the answer never reached the agent: say so and offer a retry, instead of showing "Accepted".
  if (item.status !== 'pending' && item.deliveryFailed) {
    const again = async () => {
      if (busy) return;
      setBusy(item.status === 'accepted' ? 'accept' : 'veto');
      setError(null);
      try {
        await retry(item.id);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
      setBusy(null);
    };
    const did = item.kind === 'question' ? (item.status === 'accepted' ? 'answered' : 'skipped') : item.status === 'accepted' ? 'accepted' : 'vetoed';
    return (
      <article className="card pending failed" data-item={item.id} data-delivery-failed="true">
        <div className="c-title">{item.title}</div>
        <div className="c-fail" role="alert">
          Delivery failed. You {did} this, but {name} did not get the answer.
        </div>
        {error && (
          <div className="c-err" role="alert">
            {error}
          </div>
        )}
        <div className="c-actions">
          <button type="button" className="btn primary" disabled={busy !== null} aria-busy={busy !== null} onClick={() => void again()}>
            Delivery failed — retry
          </button>
        </div>
      </article>
    );
  }

  // Answered, or answered here and not yet confirmed by the server: a compact confirmation, then the card moves on to History / Past.
  // The server's update and the answer shown here are the same card, so whichever arrives first only fills it in.
  const answered =
    item.status !== 'pending'
      ? { status: item.status, comment: item.comment, answer: item.answer ?? null }
      : optimistic
        ? { status: answeredStatus(optimistic.decision), comment: optimistic.comment, answer: optimistic.answer }
        : null;
  if (answered) {
    if (!flashing) return null;
    const tag = statusTag({ status: answered.status, kind: item.kind });
    const shownAnswer = item.kind === 'question' && questionOutcome(answered.status) === 'answered' ? answered.answer : null;
    return (
      <article className="card quiet resolved" data-item={item.id}>
        <div className="c-done">
          <div className="cd-m">
            <div className="cd-l">
              <b>{tag.label}</b>
              {answered.comment ? ' · with comment' : ''}
            </div>
            {/* An answered question shows what was answered; the question itself was just on screen. */}
            <div className="cd-s" title={shownAnswer ?? undefined} data-answer={shownAnswer ? '' : undefined}>
              {shownAnswer ?? `${name}: ${item.title}`}
            </div>
          </div>
          <span className="cd-r">Moving to {where === 'inbox' ? 'History' : 'Past'}</span>
        </div>
      </article>
    );
  }

  const [primary, secondary] = decisionButtons(item);
  const answer = async (decision: InboxDecision, text: string | null = null) => {
    if (busy) return;
    setBusy(decision);
    setError(null);
    try {
      if (isQuestion) await resolve(item.id, decision, null, text);
      else await resolve(item.id, decision, draft.trim() === '' ? null : draft.trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(null);
    }
  };
  // Number keys pick an option while focus is on the card (not while typing in its field).
  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented || (e.target as HTMLElement).closest('textarea, input')) return;
    const picked = optionForKey(e.key, options, e);
    if (picked === null) return;
    e.preventDefault();
    void answer('accept', picked);
  };
  const isBash = item.tool === 'Bash';
  const purpose = requestPurpose(item);
  const cmdId = `cmd-${item.id}`;

  return (
    <article
      className="card pending"
      data-item={item.id}
      data-blocking={item.blocking || undefined}
      data-question={isQuestion || undefined}
      tabIndex={isQuestion ? -1 : undefined}
      onKeyDown={isQuestion ? onKeyDown : undefined}
    >
      {where === 'inbox' ? (
        <div className="c-head">
          {agent ? <Sprite sprite={agent.config.sprite} size={32} working={isBusy(agent.status.state)} idle={!isBusy(agent.status.state)} /> : <span className="sw s32" />}
          {/* The name has priority: it wraps (at the hyphens) before it is cut, and the verb drops below it when there is no room beside it. */}
          <span className="c-id" title={name}>
            <span className="c-who">{name}</span> <span className={`c-verb${item.blocking ? ' amb' : ''}`}>{kindVerb(item)}</span>
          </span>
          <span className="c-time">{relativeTime(item.createdAt, now)}</span>
        </div>
      ) : (
        <div className="c-head">
          <span className="c-id">
            <span className={`c-who${item.blocking ? ' amb' : ''}`}>{item.blocking ? 'Needs approval' : kindNoun(item)}</span>
          </span>
          <span className="c-time">{relativeTime(item.createdAt, now)}</span>
        </div>
      )}
      {item.tool ? (
        <>
          {/* Purpose first: what the command is for, with the tool in front. The "i" says whose words these are. */}
          <div className="c-title c-purpose-row">
            <span className="tool-pill">{item.tool}</span>
            <span className="c-purpose" data-purpose={purpose.byAgent ? 'agent' : 'derived'}>
              {purpose.text}
            </span>
            {/* word joiner: the glyph never wraps onto a line of its own */}
            {'⁠'}
            <InfoGlyph text={purpose.byAgent ? 'Written by the agent. Check the command before approving.' : 'Summary of the command'} />
          </div>
          {item.longInput && (
            <div className="c-long" role="alert">
              Long command, read carefully. The middle is cut; the start and the end are shown.
            </div>
          )}
          {item.detail && (
            <>
              <button type="button" className="link-btn show-cmd" aria-expanded={cmdOpen} aria-controls={cmdId} onClick={() => setCmdOpen((o) => !o)}>
                <Icon name="chev" />
                {cmdOpen ? 'Hide command' : 'Show command'}
              </button>
              {cmdOpen && (
                <pre id={cmdId} className={`cmd${item.longInput ? ' long' : ''}`}>
                  {isBash && <i>$ </i>}
                  {item.detail}
                </pre>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <div className="c-title">{item.title}</div>
          {item.detail && (isQuestion ? <QuestionDetail text={item.detail} /> : <p className="c-why">{item.detail}</p>)}
        </>
      )}
      {isQuestion && <QuestionControls options={options} other={other} setOther={setOther} text={text} setText={setText} name={name} busy={busy !== null} onAnswer={(a) => void answer('accept', a)} onSkip={() => void answer('veto')} />}
      {error && (
        <div className="c-err" role="alert">
          {error}
        </div>
      )}
      {!isQuestion && (
        <div className="c-actions">
          <button type="button" className="btn primary" disabled={busy !== null} aria-busy={busy === primary.decision} onClick={() => void answer(primary.decision)}>
            {primary.label}
          </button>
          <button type="button" className="btn ghost" disabled={busy !== null} aria-busy={busy === secondary.decision} onClick={() => void answer(secondary.decision)}>
            {secondary.label}
          </button>
          <button
            type="button"
            className={`icon-btn add-c${open ? ' on' : ''}`}
            aria-expanded={open}
            aria-label={open ? 'Remove comment' : 'Add comment'}
            title={open ? 'Remove comment' : 'Add comment'}
            onClick={() => setOpen((o) => !o)}
          >
            <CommentGlyph />
          </button>
        </div>
      )}
      {!isQuestion && open && (
        <div className="c-comment">
          <textarea value={draft} placeholder={`Add a note for ${name}`} aria-label={`Comment for ${name}`} autoFocus onChange={(e) => setDraft(e.target.value)} />
        </div>
      )}
    </article>
  );
}
