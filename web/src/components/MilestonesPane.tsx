import type { AgentSummary, Board } from '@console/shared';
import { boardCounts } from '@console/shared';
import { boardBarItems, boardBarTitle, boardItems, boardStateLabel, CLOSED_AT_FINISH_TITLE, hasBar } from '../lib/board';
import { useStore } from '../state/store';
import { Icon } from './Icon';
import { Sprite } from './Sprite';

/**
 * The thin segmented bar under a node's sprite (mockup: .mbar), one segment per active board item (dropped ones take none, so the
 * total can grow and shrink). Filled = done, pulsing = doing (only while the agent is working, as in the mockup), amber = blocked.
 */
export function BoardBar({ board, working = false }: { board: Board | null; working?: boolean }) {
  if (!board || !hasBar(board)) return null;
  const { done, total, blocked } = boardCounts(board);
  return (
    <div className="mbar" title={boardBarTitle(board)} role="img" aria-label={`${done} of ${total} board items done${blocked > 0 ? `, ${blocked} blocked` : ''}`}>
      {boardBarItems(board).map((it) => (
        <i key={it.id} className={it.state === 'd' ? (it.closed ? 'd x' : 'd') : it.state === 'b' ? 'b' : working && it.state === 'c' ? 'c' : undefined} />
      ))}
    </div>
  );
}

/** The owner's sprite and name on an item (the agent, or one of its workers). A name that matches no agent shows as text only. */
function Owner({ name }: { name: string }) {
  const sprite = useStore((s) => Object.values(s.agents).find((a) => a.config.name === name)?.config.sprite);
  return (
    <span className="ms-owner" title={`owner: ${name}`}>
      {sprite && <Sprite sprite={sprite} size={16} />}
      <span>{name}</span>
    </span>
  );
}

/**
 * The agent panel's Board tab (mockup: .ms, the Milestones list): a check for each done item, a marker on the one in progress,
 * amber for a blocked item with its note under the title, the owner's sprite on items that have one, dropped items muted.
 */
export function MilestonesPane({ agent }: { agent: AgentSummary }) {
  const board = agent.status.board;
  if (!board || board.items.length === 0) {
    return (
      <div className="ms-wrap">
        <div className="rq-empty">No board items yet. {agent.config.name} adds them with the board tool as it plans and finds work.</div>
      </div>
    );
  }
  const { done, total, blocked } = boardCounts(board);
  return (
    <>
      <div className="ms-sum" aria-live="polite">
        {done} of {total} done{blocked > 0 ? `, ${blocked} blocked` : ''}
      </div>
      <ul className="ms">
        {boardItems(board).map((it) => (
          <li key={it.id} className={it.closed ? 'd x' : it.state} title={it.closed ? CLOSED_AT_FINISH_TITLE : undefined} data-item={it.id}>
            <span className="box">{it.state === 'd' && <Icon name="check" />}</span>
            <span className="ms-main">
              <span className="ms-title">{it.title}</span>
              {it.note && <span className="ms-note">{it.note}</span>}
            </span>
            {it.owner && <Owner name={it.owner} />}
            <span className="m">{boardStateLabel(it)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
