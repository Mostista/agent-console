import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { AgentSummary, InboxItem } from '@console/shared';
import { answerQuote, handledItems, needsUser, relativeTime, sortNewestFirst, statusTag } from '../lib/inbox';
import { useNow } from '../lib/useNow';
import { useStore } from '../state/store';
import { InboxCard } from './InboxCard';

function PastRow({ item }: { item: InboxItem }) {
  const now = useNow();
  const tag = statusTag(item);
  return (
    <div className="rp">
      <div className="rp-top">
        <div className="rp-t">{item.title}</div>
        <span className={`tag${tag.tone === 'no' ? ' no' : tag.tone === 'muted' ? ' dim' : ''}`}>{tag.label}</span>
      </div>
      <div className="rp-s">{relativeTime(item.resolvedAt ?? item.createdAt, now)}</div>
      {answerQuote(item) && (
        <div className="rp-c" data-quote="answer">
          <b>Your answer:</b> {answerQuote(item)}
        </div>
      )}
      {item.comment && (
        <div className="rp-c">
          <b>You:</b> {item.comment}
        </div>
      )}
    </div>
  );
}

/** The agent panel's Requests tab (mockup: .rq): pending cards with the same controls, then past ones with tags and comments. */
export function RequestsPane({ agent }: { agent: AgentSummary }) {
  const id = agent.config.id;
  const mine = useStore(useShallow((s) => Object.values(s.inbox).filter((i) => i.agentId === id)));
  const flash = useStore((s) => s.flash);
  const pending = useMemo(() => sortNewestFirst(mine).filter((i) => needsUser(i) || flash[i.id]), [mine, flash]);
  const pendingCount = mine.filter(needsUser).length;
  const past = useMemo(() => handledItems(mine).filter((i) => !flash[i.id]), [mine, flash]);

  return (
    <div className="rq">
      <div className="rq-sec">
        <h3 className="rq-h">
          Pending <span className="mono">{pendingCount}</span>
        </h3>
        {pending.length === 0 ? (
          <div className="rq-empty">Nothing pending. {agent.config.name} has no open requests.</div>
        ) : (
          <div className="stack">
            {pending.map((i) => (
              <InboxCard key={i.id} item={i} where="panel" />
            ))}
          </div>
        )}
      </div>
      <div className="rq-sec">
        <h3 className="rq-h">
          Past <span className="mono">{past.length}</span>
        </h3>
        {past.length === 0 ? (
          <div className="rq-empty">No past requests.</div>
        ) : (
          <div className="rq-past">
            {past.map((i) => (
              <PastRow key={i.id} item={i} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
