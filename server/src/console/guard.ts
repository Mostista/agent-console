export const GUARD_WINDOW_MS = 5 * 60_000;
export const MAX_MESSAGES_PER_WINDOW = 6;
/** One back-and-forth is a message and its reply. */
export const MAX_BACK_AND_FORTHS = 3;

export type GuardVerdict = { ok: true } | { ok: false; reason: 'rate' | 'loop' };

interface Chain {
  /** Who wrote the last message of the pair. */
  last: string;
  /** Messages in the alternating chain so far (a sender writing twice in a row does not extend it). */
  length: number;
  at: number;
}

/**
 * Loop guard for agent-to-agent messages, in memory:
 * - at most 6 messages per sender in any 5 minutes
 * - at most 3 consecutive back-and-forths (6 alternating messages) between the same two agents, until the user says something to either of them
 * A chain that has been quiet for 5 minutes starts over, so a guard hit never lasts forever.
 */
export class LoopGuard {
  private readonly sent = new Map<string, number[]>();
  private readonly chains = new Map<string, Chain>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Checks the message and, when it is allowed, counts it. A refused message is not counted. */
  attempt(from: string, to: string): GuardVerdict {
    const t = this.now();
    const recent = (this.sent.get(from) ?? []).filter((x) => t - x < GUARD_WINDOW_MS);
    if (recent.length >= MAX_MESSAGES_PER_WINDOW) {
      this.sent.set(from, recent);
      return { ok: false, reason: 'rate' };
    }

    const key = pairKey(from, to);
    let chain = this.chains.get(key);
    if (chain && t - chain.at >= GUARD_WINDOW_MS) chain = undefined;
    const length = chain === undefined ? 1 : chain.last === from ? chain.length : chain.length + 1;
    if (length > MAX_BACK_AND_FORTHS * 2) return { ok: false, reason: 'loop' };

    recent.push(t);
    this.sent.set(from, recent);
    this.chains.set(key, { last: from, length, at: t });
    return { ok: true };
  }

  /** The user spoke to this agent (a message, or an answer to its request): every chain it is part of starts over. */
  noteUserMessage(agentId: string): void {
    for (const key of [...this.chains.keys()]) if (key.split('|').includes(agentId)) this.chains.delete(key);
  }
}

const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
