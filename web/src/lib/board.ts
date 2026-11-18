import { activeItems, boardCounts, type Board, type BoardItem } from '@console/shared';

/** Hover text for an item that `finish` closed itself (the agent never marked it done). */
export const CLOSED_AT_FINISH_TITLE = 'closed at delivery, not marked done by the agent';

/**
 * How one board item shows: 'd' done (or closed at delivery), 'c' doing, 'b' blocked (amber, with its note), 'e' todo, 'x' dropped.
 * `closed` marks a 'd' that `finish` closed.
 */
export interface BoardItemView {
  id: string;
  title: string;
  state: 'd' | 'c' | 'b' | 'e' | 'x';
  closed: boolean;
  owner: string | null;
  note: string | null;
}

const stateOf = (item: BoardItem): BoardItemView['state'] =>
  item.status === 'done' ? 'd' : item.status === 'doing' ? 'c' : item.status === 'blocked' ? 'b' : item.status === 'dropped' ? 'x' : 'e';

/** Every item in board order, dropped ones included (the pane shows them muted at their place, as history). */
export function boardItems(board: Board): BoardItemView[] {
  return board.items.map((item) => ({
    id: item.id,
    title: item.title,
    state: stateOf(item),
    closed: item.status === 'done' && item.closedAtFinish === true,
    owner: item.owner ?? null,
    note: item.note ?? null,
  }));
}

/** The bar's segments: one per active item (dropped ones take no segment), in board order. */
export function boardBarItems(board: Board): BoardItemView[] {
  return boardItems(board).filter((it) => it.state !== 'x');
}

/** Titles of the items `finish` closed, in board order (the completion report lists them). */
export function closedAtFinishTitles(board: Board | null): string[] {
  return board ? boardItems(board).filter((it) => it.closed).map((it) => it.title) : [];
}

/** "3 of 7 done" plus ", 1 blocked" and ", 2 closed at delivery" when there are any: the bar's hover text and its aria label. */
export function boardBarTitle(board: Board): string {
  const { done, total, blocked } = boardCounts(board);
  const closed = closedAtFinishTitles(board).length;
  return `${done} of ${total} done${blocked > 0 ? `, ${blocked} blocked` : ''}${closed > 0 ? `, ${closed} closed at delivery` : ''}`;
}

/** The pane's right-hand label for an item. */
export function boardStateLabel(it: BoardItemView): string {
  if (it.closed) return 'closed at delivery';
  switch (it.state) {
    case 'd':
      return 'done';
    case 'c':
      return 'in progress';
    case 'b':
      return 'blocked';
    case 'x':
      return 'dropped';
    default:
      return 'pending';
  }
}

/** True when the bar has something to show: at least one active item. */
export const hasBar = (board: Board | null): boolean => activeItems(board).length > 0;
