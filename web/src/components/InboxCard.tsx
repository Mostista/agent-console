import { useState } from 'react';
import type { InboxDecision, InboxItem } from '@console/shared';
import { isBusy } from '../lib/agentView';
import { answeredStatus, decisionButtons, kindNoun, kindVerb, relativeTime, requestPurpose, statusTag } from '../lib/inbox';
import { useNow } from '../lib/useNow';
import { useStore } from '../state/store';
import { Icon } from './Icon';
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

interface Props {
  item: InboxItem;
  /** "inbox": the right column (sprite, name and verb on the head). "panel": the agent's Requests tab (the agent is already known). */
  where: 'inbox' | 'panel';
}

/** One request card (mockup: .card). Accept/Veto, or Approve/Deny for a permission prompt, with an optional comment sent along. */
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

  const name = agent?.config.name ?? 'an agent';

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
    return (
      <article className="card pending failed" data-item={item.id} data-delivery-failed="true">
        <div className="c-title">{item.title}</div>
        <div className="c-fail" role="alert">
          Delivery failed. You {item.status === 'accepted' ? 'accepted' : 'vetoed'} this, but {name} did not get the answer.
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
  const answered = item.status !== 'pending' ? { status: item.status, comment: item.comment } : optimistic ? { status: answeredStatus(optimistic.decision), comment: optimistic.comment } : null;
  if (answered) {
    if (!flashing) return null;
    const tag = statusTag({ status: answered.status, kind: item.kind });
    return (
      <article className="card quiet resolved" data-item={item.id}>
        <div className="c-done">
          <div className="cd-m">
            <div>
              <b>{tag.label}</b>
              {answered.comment ? ' · with comment' : ''}
            </div>
            <div className="cd-s">
              {name}: {item.title}
            </div>
          </div>
          <span className="cd-r">Moving to {where === 'inbox' ? 'History' : 'Past'}</span>
        </div>
      </article>
    );
  }

  const [primary, secondary] = decisionButtons(item);
  const answer = async (decision: InboxDecision) => {
    if (busy) return;
    setBusy(decision);
    setError(null);
    try {
      await resolve(item.id, decision, draft.trim() === '' ? null : draft.trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(null);
    }
  };
  const isBash = item.tool === 'Bash';
  const purpose = requestPurpose(item);
  const cmdId = `cmd-${item.id}`;

  return (
    <article className="card pending" data-item={item.id} data-blocking={item.blocking || undefined}>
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
            {'\u2060'}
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
          {item.detail && <p className="c-why">{item.detail}</p>}
        </>
      )}
      {error && (
        <div className="c-err" role="alert">
          {error}
        </div>
      )}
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
      {open && (
        <div className="c-comment">
          <textarea value={draft} placeholder={`Add a note for ${name}`} aria-label={`Comment for ${name}`} autoFocus onChange={(e) => setDraft(e.target.value)} />
        </div>
      )}
    </article>
  );
}
