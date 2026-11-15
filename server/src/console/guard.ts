export const GUARD_WINDOW_MS = 5 * 60_000;
/** Messages one agent may send the same peer in any 5 minutes. */
export const MAX_MESSAGES_PER_WINDOW = 6;
/** One back-and-forth is a message and its reply. */
export const MAX_BACK_AND_FORTHS = 3;
/** A pair blocked as a loop is free again after this long, even when the user never writes. */
export const LOOP_BLOCK_MS = 10 * 60_000;

export type GuardReason = 'rate' | 'loop';
/** A refusal always says when it lifts (`liftsAt`, ms), so the sender can be told when to send it again. */
export type GuardVerdict = { ok: true } | { ok: false; reason: GuardReason; liftsAt: number };

export interface AttemptOptions {
  /**
   * The two agents are a parent and its own worker (either direction). Such a message is never refused and counts toward
   * nothing: an orchestrator must be able to brief and follow up its whole team, and a worker to report, without limits.
   */
  family?: boolean;
}

interface Chain {
  /** Who wrote the last message of the pair. */
  last: string;
  /** Messages in the alternating chain so far (a sender writing twice in a row does not extend it). */
  length: number;
  at: number;
  /** Set when the pair hit the limit. A blocked pair stays blocked until the user writes to either agent or LOOP_BLOCK_MS pass. */
  blocked: boolean;
}

/**
 * Loop guard for agent-to-agent messages between peers, in memory:
 * - at most 6 messages from one sender to the same recipient in any 5 minutes
 * - at most 3 consecutive back-and-forths (6 alternating messages) between the same two agents. Once a pair hits this
 *   it stays blocked until the user writes to either of them (`noteUserMessage`) or 10 minutes pass.
 * A parent and its own worker (`family`) are exempt from both. A chain that has been quiet for 5 minutes without
 * hitting the limit starts over. Every refusal carries the time it lifts.
 */
export class LoopGuard {
  private readonly sent = new Map<string, number[]>();
  private readonly chains = new Map<string, Chain>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Checks the message and, when it is allowed, counts it. A refused message is not counted. */
  attempt(from: string, to: string, options: AttemptOptions = {}): GuardVerdict {
    if (options.family) return { ok: true };
    const t = this.now();
    const key = pairKey(from, to);
    let chain = this.chains.get(key);
    if (chain?.blocked) {
      if (t - chain.at < LOOP_BLOCK_MS) return { ok: false, reason: 'loop', liftsAt: chain.at + LOOP_BLOCK_MS };
      this.chains.delete(key); // the block ran out: the pair starts over
      chain = undefined;
    }

    const recent = (this.sent.get(`${from}>${to}`) ?? []).filter((x) => t - x < GUARD_WINDOW_MS);
    this.sent.set(`${from}>${to}`, recent);
    if (recent.length >= MAX_MESSAGES_PER_WINDOW) return { ok: false, reason: 'rate', liftsAt: recent[0]! + GUARD_WINDOW_MS };

    if (chain && t - chain.at >= GUARD_WINDOW_MS) chain = undefined;
    const length = chain === undefined ? 1 : chain.last === from ? chain.length : chain.length + 1;
    if (length > MAX_BACK_AND_FORTHS * 2) {
      this.chains.set(key, { last: chain?.last ?? from, length: chain?.length ?? length, at: t, blocked: true });
      return { ok: false, reason: 'loop', liftsAt: t + LOOP_BLOCK_MS };
    }

    recent.push(t);
    this.chains.set(key, { last: from, length, at: t, blocked: false });
    return { ok: true };
  }

  /** The user spoke to this agent (a chat message, or an answer to its non-blocking request): every chain it is part of starts over. */
  noteUserMessage(agentId: string): void {
    for (const key of [...this.chains.keys()]) if (key.split('|').includes(agentId)) this.chains.delete(key);
  }
}

const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
