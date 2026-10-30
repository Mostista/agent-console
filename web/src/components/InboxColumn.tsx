import { useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { InboxItem } from '@console/shared';
import { handledItems, relativeTime, sortNewestFirst, statusTag } from '../lib/inbox';
import { useNow } from '../lib/useNow';
import { useStore } from '../state/store';
import { Icon } from './Icon';
import { InboxCard } from './InboxCard';
import { Sprite } from './Sprite';

/** One row of History: sprite, title, "agent · time · with comment", the comment as a quiet line that expands, and the outcome tag. */
export function HistoryRow({ item, withAgent = true }: { item: InboxItem; withAgent?: boolean }) {
  const agent = useStore((s) => s.agents[item.agentId]);
  const now = useNow();
  const [open, setOpen] = useState(false);
  const tag = statusTag(item);
  const sub = [withAgent ? (agent?.config.name ?? 'agent') : null, relativeTime(item.resolvedAt ?? item.createdAt, now), item.comment ? 'with comment' : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="hrow" data-item={item.id}>
      {agent ? <Sprite sprite={agent.config.sprite} size={16} /> : <span className="sw s16" />}
      <div style={{ minWidth: 0 }}>
        <div className="h-t" title={item.title}>
          {item.title}
        </div>
        <div className="h-s">{sub}</div>
        {item.comment && (
          <button type="button" className={`h-c h-cbtn${open ? ' open' : ''}`} aria-expanded={open} title={open ? 'Hide comment' : 'Show comment'} onClick={() => setOpen((o) => !o)}>
            {item.comment}
          </button>
        )}
        {!item.comment && item.kind === 'system' && item.detail && (
          <div className="h-c" title={item.detail}>
            {item.detail}
          </div>
        )}
      </div>
      <span className={`tag${tag.tone === 'no' ? ' no' : tag.tone === 'muted' ? ' dim' : ''}`}>{tag.label}</span>
    </div>
  );
}

/** The right column of the Graph view (mockup: .inbox). Pending cards newest first, then a collapsible History. */
export function InboxColumn() {
  const items = useStore(useShallow((s) => Object.values(s.inbox)));
  const flash = useStore((s) => s.flash);
  const [open, setOpen] = useState(false);

  const shown = useMemo(() => sortNewestFirst(items).filter((i) => i.status === 'pending' || flash[i.id]), [items, flash]);
  const pending = items.filter((i) => i.status === 'pending').length;
  const history = useMemo(() => handledItems(items).filter((i) => !flash[i.id]), [items, flash]);

  return (
    <aside className="inbox" aria-label="Inbox">
      <div className="in-head">
        <h2>Inbox</h2>
        {pending > 0 && (
          <span className="badge" aria-label={`${pending} waiting`}>
            {pending}
          </span>
        )}
        <span className="sub">Newest first</span>
      </div>
      <div className="in-list">
        <div className="stack">
          {shown.map((i) => (
            <InboxCard key={i.id} item={i} where="inbox" />
          ))}
        </div>
        {shown.length === 0 && <div className="in-empty">Nothing needs you right now.</div>}
        <div className={`hist${open ? ' open' : ''}`}>
          <button type="button" className="hist-t" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <Icon name="chev" />
            <span>History · {history.length} handled</span>
          </button>
          {open && (
            <div className="hist-l">
              {history.length === 0 ? (
                <div className="hist-empty">Nothing handled yet.</div>
              ) : (
                history.map((i) => <HistoryRow key={i.id} item={i} />)
              )}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
