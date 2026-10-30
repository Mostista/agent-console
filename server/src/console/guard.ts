export const GUARD_WINDOW_MS = 5 * 60_000;
export const MAX_MESSAGES_PER_WINDOW = 6;
/** One back-and-forth is a message and its reply. */
export const MAX_BACK_AND_FORTHS = 3;
/** Agent messages one agent may receive in any 5 minutes, from all senders together (catches rings: A to B to C to A). */
export const MAX_INCOMING_PER_WINDOW = 10;

export type GuardReason = 'rate' | 'loop' | 'inbound';
export type GuardVerdict = { ok: true } | { ok: false; reason: GuardReason };

interface Chain {
  /** Who wrote the last message of the pair. */
  last: string;
  /** Messages in the alternating chain so far (a sender writing twice in a row does not extend it). */
  length: number;
  at: number;
  /** Set when the pair hit the limit. A blocked pair stays blocked until the user writes to either agent. */
  blocked: boolean;
}

/**
 * Loop guard for agent-to-agent messages, in memory:
 * - at most 6 messages per sender in any 5 minutes
 * - at most 10 incoming messages per recipient in any 5 minutes, whoever sends them
 * - at most 3 consecutive back-and-forths (6 alternating messages) between the same two agents. Once a pair hits this
 *   it stays blocked until the user writes to either of them (`noteUserMessage`): there is no timeout.
 * A chain that has been quiet for 5 minutes without hitting the limit starts over.
 */
export class LoopGuard {
  private readonly sent = new Map<string, number[]>();
  private readonly received = new Map<string, number[]>();
  private readonly chains = new Map<string, Chain>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Checks the message and, when it is allowed, counts it. A refused message is not counted. */
  attempt(from: string, to: string): GuardVerdict {
    const t = this.now();
    const key = pairKey(from, to);
    let chain = this.chains.get(key);
    if (chain?.blocked) return { ok: false, reason: 'loop' };

    const recent = (this.sent.get(from) ?? []).filter((x) => t - x < GUARD_WINDOW_MS);
    this.sent.set(from, recent);
    if (recent.length >= MAX_MESSAGES_PER_WINDOW) return { ok: false, reason: 'rate' };

    const incoming = (this.received.get(to) ?? []).filter((x) => t - x < GUARD_WINDOW_MS);
    this.received.set(to, incoming);
    if (incoming.length >= MAX_INCOMING_PER_WINDOW) return { ok: false, reason: 'inbound' };

    if (chain && t - chain.at >= GUARD_WINDOW_MS) chain = undefined;
    const length = chain === undefined ? 1 : chain.last === from ? chain.length : chain.length + 1;
    if (length > MAX_BACK_AND_FORTHS * 2) {
      this.chains.set(key, { last: chain?.last ?? from, length: chain?.length ?? length, at: t, blocked: true });
      return { ok: false, reason: 'loop' };
    }

    recent.push(t);
    incoming.push(t);
    this.chains.set(key, { last: from, length, at: t, blocked: false });
    return { ok: true };
  }

  /** The user spoke to this agent (a chat message, or an answer to its non-blocking request): every chain it is part of starts over. */
  noteUserMessage(agentId: string): void {
    for (const key of [...this.chains.keys()]) if (key.split('|').includes(agentId)) this.chains.delete(key);
  }

  /** True when the pair is blocked and waiting for the user. */
  isBlocked(a: string, b: string): boolean {
    return this.chains.get(pairKey(a, b))?.blocked === true;
  }
}

const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
