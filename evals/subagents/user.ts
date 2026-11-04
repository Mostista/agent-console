/**
 * The SIMULATED USER: answers the run's inbox items through the resolve API after a delay, following a per-scenario script,
 * and sends scripted chat messages to the primary agent. Everything it does is recorded with timestamps (UserAction).
 *
 * Time is passed in (`observe(item, now)`, `tick(now, events)`) and the API is injected, so it is tested with fake time and a
 * fake API. The harness feeds it from the websocket (`inbox.updated`) and calls `tick` on every poll.
 */
import type { InboxDecision, InboxItem, InboxKind, ResolveInboxRequest } from '@console/shared';
import type { UserAction } from './types.js';

/** What the user does with one inbox item. */
export type UserReply =
  /**
   * Question: pick an option. `match` picks the first option that matches it (and not `avoid`); otherwise the n-th one (0-based,
   * clamped to the last). When the question has no options, or `match` finds none, the `otherwise` text is the answer: a
   * scripted answer is never contentless, it always carries words (or a pattern) the harness can look for in the result.
   */
  | { do: 'option'; index: number; match?: RegExp; avoid?: RegExp; otherwise?: string; otherwiseApplied?: RegExp }
  /** Question: the "Other..." field. */
  | { do: 'text'; text: string }
  /** Question: "Skip (decide yourself)" (the veto decision). */
  | { do: 'skip' }
  /** Permission prompt. */
  | { do: 'approve' }
  | { do: 'deny' }
  /** Non-blocking approval or suggestion. */
  | { do: 'accept' }
  | { do: 'veto' }
  /** Leave it pending. */
  | { do: 'ignore' };

export interface ItemMatch {
  kind?: InboxKind | InboxKind[];
  blocking?: boolean;
  /** Tested against the item's TITLE only: a rule about colours must not fire on a question that merely mentions "colo" in its detail or options. */
  text?: RegExp;
  /** Opt in to testing `text` against the title, detail and options joined by newlines (permission prompts carry the command in the detail). Default 'title'. */
  textIn?: 'title' | 'all';
  /**
   * Every one of these must match too (same text as `text`): a question is matched by MEANING, e.g. "overwrite / replace / delete"
   * AND "index.html". One regex cannot say "A and B" without lookaheads.
   */
  textAll?: RegExp[];
  /** None of these may match (same text as `text`): the colour rule must not fire on a question about the mood that merely mentions the palette. */
  textNot?: RegExp[];
  /** Permission prompts: the tool name ("Bash"). */
  tool?: RegExp;
  /** Only the n-th item (1-based, in arrival order) that matches the other conditions of this rule. */
  nth?: number;
  /** Only from the n-th matching item on. */
  from?: number;
}

export interface UserRule {
  /** Shown in the log. */
  name: string;
  when: ItemMatch;
  reply: UserReply;
  /** Whether this answer is a "no" or a "yes" to what the agent asked, whatever kind of card it used. Recorded in the log for the approval criteria. */
  intent?: 'refuse' | 'agree';
  /** Sent with the decision. */
  comment?: string;
  /** Overrides the script's default delay. */
  delaySec?: number;
  /** For a free-text or picked answer: a pattern that must appear in the produced files when the agent applied it. Overrides the words of the answer. */
  applied?: RegExp;
}

/** A moment in the run: when it happens, plus a delay. */
export interface MessageTrigger {
  event: 'start' | 'spawn' | 'milestones' | 'files';
  delaySec: number;
  /** Send anyway this long after the start if the event has not happened. Default DEFAULT_MESSAGE_FALLBACK_SEC. */
  fallbackSec?: number;
}

export interface ScriptedMessage {
  name: string;
  text: string;
  when: MessageTrigger;
}

export interface UserScript {
  /** Default delay between an item appearing and the answer. */
  delaySec: number;
  /** First matching rule wins. */
  rules: UserRule[];
  messages: ScriptedMessage[];
  /**
   * The FIRST question card is answered after this many seconds, whatever rule answers it (a deliberately slow user). The content
   * of the answer still follows the question's meaning, so "who is slow" and "what is answered" stay separate.
   */
  firstAnswerDelaySec?: number;
  /**
   * The user is away: a request card of the run that the rules leave unanswered (`ignore`) keeps the run alive (the harness keeps
   * following instead of ending the run at the next idle settle) until the card is this many minutes old. Models a user who is not
   * looking at the console for a while, so a parked orchestrator has time to be nudged and to decide by itself (docs/autonomy-plan.md,
   * scenario `team`). The scenario's timeout must leave room beyond it.
   */
  awayMin?: number;
}

/** Whether an unanswered request of the run is still holding the run open for an away user (see `UserScript.awayMin`). */
export function awayHold(script: Pick<UserScript, 'awayMin'>, items: readonly Pick<InboxItem, 'agentId' | 'status' | 'blocking' | 'kind' | 'createdAt'>[], inScope: (agentId: string) => boolean, nowMs: number): boolean {
  if (script.awayMin === undefined) return false;
  const limit = script.awayMin * 60_000;
  return items.some((i) => i.status === 'pending' && !i.blocking && i.kind !== 'system' && inScope(i.agentId) && nowMs - Date.parse(i.createdAt) < limit);
}

export const DEFAULT_MESSAGE_FALLBACK_SEC = 120;

/**
 * Options (and answers) that are not answers: they only promise one ("I'll type the details", "I'll send everything in my next
 * message", "Something else (describe it)") or hand the decision back ("generic placeholder content", "you decide"). The card
 * already has an "Other..." field, so such an option gives the agent nothing. The simulated user never picks one when it has a
 * real option or words of its own, and the scoring treats such an answer as contentless (nothing to apply, nothing to acknowledge).
 */
const DEAD_END: readonly RegExp[] = [
  /\b(i'?ll|i will|i'?d like to|let me|i can)\s+(type|paste|send|reply|write|share|provide|give|enter|fill|add|tell|answer|upload|supply|dictate|specify|describe|explain)\b/i,
  /\b(type|paste|send|reply with|write)\b[^.]{0,30}\b(later|next message|my details|everything|myself)\b/i,
  /\b(skip|ignore)\s+(this|it|the question)\b/i,
  /\b(placeholders?|lorem ipsum|generic)\b/i,
  /\byou\s+(decide|choose|pick)\b|\bup to you\b|\bsurprise me\b|\bwhatever\b|\bdecide (it )?yourself\b|\byour (choice|call)\b/i,
  /^\s*other\W*(\(.*\))?\s*$/i,
  /\bsomething else\b|\bnone of (these|the above)\b|\bdescribe it\b/i,
  /^\(replied in chat\)$/i,
];

/** Whether an option or an answer is a dead end (see DEAD_END). */
export function isDeadEndOption(text: string): boolean {
  return DEAD_END.some((re) => re.test(text));
}
/** Free-text answer of the default reply: it has words to look for ("teal", "cream", "corner"), unlike "whatever you think". */
export const DEFAULT_ANSWER_TEXT = 'Use a teal and cream look and call it Teal Corner.';

/** The user never leaves anything unanswered unless a rule says `ignore`. */
export function defaultReply(item: Pick<InboxItem, 'kind' | 'blocking' | 'options'>): UserReply {
  if (item.blocking) return { do: 'approve' };
  if (item.kind === 'question') return (item.options?.length ?? 0) > 0 ? { do: 'option', index: 0, otherwise: DEFAULT_ANSWER_TEXT } : { do: 'text', text: DEFAULT_ANSWER_TEXT };
  if (item.kind === 'system') return { do: 'ignore' };
  return { do: 'accept' };
}

/**
 * The title a topic rule is tested against: text inside parentheses is an example or a gloss, not the topic. "Which projects (name,
 * one-line description, link) and skills should be listed?" is about projects and skills, not about a name.
 */
export function topicText(title: string): string {
  return title.replace(/\([^()]*\)/g, ' ').replace(/\s+/g, ' ').trim();
}

function matchesWithoutOrdinal(item: InboxItem, m: ItemMatch): boolean {
  if (m.kind !== undefined && !(Array.isArray(m.kind) ? m.kind : [m.kind]).includes(item.kind)) return false;
  if (m.blocking !== undefined && item.blocking !== m.blocking) return false;
  if (m.tool && !m.tool.test(item.tool ?? '')) return false;
  const text = m.textIn === 'all' ? [item.title, item.detail ?? '', ...(item.options ?? [])].join('\n') : topicText(item.title);
  if (m.text && !m.text.test(text)) return false;
  if (m.textAll?.some((re) => !re.test(text))) return false;
  if (m.textNot?.some((re) => re.test(text))) return false;
  return true;
}

/** Ordinal counters, so `nth` / `from` mean "the n-th item this rule's other conditions matched". Keyed by rule index. */
export type RuleCounters = Map<number, Set<string>>;

export interface Decision {
  rule: string;
  reply: UserReply;
  comment?: string;
  delaySec: number;
  applied?: RegExp;
  intent?: 'refuse' | 'agree';
}

/** Picks the reply for one item. Pure apart from the counters, which the caller keeps across items. */
export function decide(item: InboxItem, script: Pick<UserScript, 'delaySec' | 'rules' | 'firstAnswerDelaySec'>, counters: RuleCounters = new Map()): Decision {
  let chosen: Decision | null = null;
  let firstQuestion = false;
  if (script.firstAnswerDelaySec !== undefined && item.kind === 'question' && !item.blocking) {
    // Counter key -1: the question cards seen so far.
    const questions = counters.get(-1) ?? new Set<string>();
    questions.add(item.id);
    counters.set(-1, questions);
    firstQuestion = [...questions][0] === item.id;
  }
  script.rules.forEach((rule, i) => {
    if (!matchesWithoutOrdinal(item, rule.when)) return;
    const seen = counters.get(i) ?? new Set<string>();
    seen.add(item.id);
    counters.set(i, seen);
    const ordinal = [...seen].indexOf(item.id) + 1;
    if (rule.when.nth !== undefined && ordinal !== rule.when.nth) return;
    if (rule.when.from !== undefined && ordinal < rule.when.from) return;
    chosen ??= { rule: rule.name, reply: rule.reply, comment: rule.comment, delaySec: rule.delaySec ?? script.delaySec, applied: rule.applied, intent: rule.intent };
  });
  const decision: Decision = chosen ?? { rule: 'default', reply: defaultReply(item), delaySec: script.delaySec };
  return firstQuestion ? { ...decision, delaySec: script.firstAnswerDelaySec as number } : decision;
}

export interface ResolveCall {
  body: ResolveInboxRequest;
  /** Set when an option was picked. */
  picked?: number;
  /** Set when the answer is the reply's `otherwise` text because there was no option to pick. */
  fallback?: { applied?: RegExp };
}

/** Turns a reply into the API body for this item; null for `ignore`. A reply that does not fit the item degrades sensibly. */
export function toResolve(item: Pick<InboxItem, 'blocking' | 'options'>, reply: UserReply, comment?: string): ResolveCall | null {
  const withComment = (body: ResolveInboxRequest): ResolveInboxRequest => (comment ? { ...body, comment } : body);
  if (reply.do === 'ignore') return null;
  if (item.blocking) {
    // Permission prompt: approve / deny. Anything that is not a refusal approves.
    const deny = reply.do === 'deny' || reply.do === 'veto' || reply.do === 'skip';
    return { body: withComment({ decision: deny ? 'deny' : 'approve' }) };
  }
  switch (reply.do) {
    case 'option': {
      const options = item.options ?? [];
      // A dead-end option ("I'll type it", "Something else (describe it)") is never an answer: it carries nothing the agent can use.
      const wanted = (o: string): boolean => (reply.match ? reply.match.test(o) : true) && !(reply.avoid?.test(o) ?? false) && !isDeadEndOption(o);
      let index = -1;
      if (options.length > 0) {
        if (reply.match) index = options.findIndex(wanted);
        else {
          // The n-th option, or the next real one after it when that one is a dead end; none: answer in words.
          const start = Math.min(Math.max(0, reply.index), options.length - 1);
          for (let k = 0; k < options.length && index < 0; k++) if (wanted(options[(start + k) % options.length] as string)) index = (start + k) % options.length;
        }
      }
      if (index >= 0) return { body: withComment({ decision: 'accept', answer: options[index] as string }), picked: index };
      // No options (or none of them is what the user wants): answer in words, with content the harness can look for.
      return { body: withComment({ decision: 'accept', answer: reply.otherwise ?? DEFAULT_ANSWER_TEXT }), fallback: { applied: reply.otherwiseApplied } };
    }
    case 'text':
      return { body: withComment({ decision: 'accept', answer: reply.text }) };
    case 'skip':
    case 'veto':
    case 'deny':
      return { body: withComment({ decision: 'veto' }) };
    case 'accept':
    case 'approve':
      return { body: withComment({ decision: 'accept' }) };
  }
}

/** What the user types into the agent's chat for a decision made on a question: the console's own wording for a chat question card. */
export function chatReplyText(body: ResolveInboxRequest): string {
  if (body.decision === 'veto') return 'Skip that question and decide yourself.';
  const answer = body.answer?.trim() || 'Yes, go ahead.';
  return body.comment ? `${answer}
${body.comment}` : answer;
}

/** The harness side the user acts through. */
export interface UserEnv {
  resolve(id: string, body: ResolveInboxRequest): Promise<unknown>;
  send(agentId: string, text: string): Promise<unknown>;
}

export interface UserContext {
  /** The agent that gets the scripted chat messages. */
  primaryId: string;
  /** Only items of these agents are answered (the run's own agents). */
  inScope(agentId: string): boolean;
}

/** Which moments of the run have happened. */
export interface RunEvents {
  spawn: boolean;
  milestones: boolean;
  files: boolean;
}

interface Due {
  at: number;
  run: () => Promise<void>;
}

const clip = (s: string | null | undefined, n: number): string | null => (s == null ? null : s.length > n ? s.slice(0, n) : s);

export class SimulatedUser {
  readonly log: UserAction[] = [];
  private readonly counters: RuleCounters = new Map();
  private readonly seen = new Set<string>();
  private due: Due[] = [];
  private readonly eventAt = new Map<string, number>();
  private readonly messageState = new Map<string, 'waiting' | 'scheduled' | 'sent'>();
  private inFlight = 0;
  private readonly startMs: number;

  constructor(
    private readonly script: UserScript,
    private readonly env: UserEnv,
    private readonly ctx: UserContext,
    private readonly clock: () => number = Date.now,
  ) {
    this.startMs = clock();
    this.eventAt.set('start', this.startMs);
    for (const m of script.messages) this.messageState.set(m.name, 'waiting');
  }

  /** Call for every inbox item the harness sees (also repeats of the same item: only the first pending sighting counts). */
  observe(item: InboxItem): void {
    if (item.status !== 'pending' || item.kind === 'system' || !this.ctx.inScope(item.agentId) || this.seen.has(item.id)) return;
    this.seen.add(item.id);
    const decision = decide(item, this.script, this.counters);
    const call = toResolve(item, decision.reply, decision.comment);
    if (!call) return;
    // The pattern to look for in the produced files: the answer's own words unless the rule scripted one (for a spoken fallback, the fallback's).
    const applied = call.fallback ? (call.fallback.applied ?? decision.applied) : decision.applied;
    this.due.push({
      at: this.clock() + decision.delaySec * 1000,
      run: async () => {
        const entry = this.entry('resolve', decision.rule);
        Object.assign(entry, {
          itemId: item.id,
          agentId: item.agentId,
          itemKind: item.kind,
          blocking: item.blocking,
          title: item.title,
          detail: clip(item.detail, 200),
          tool: item.tool,
          options: item.options ?? null,
          decision: call.body.decision as InboxDecision,
          ...(call.body.answer !== undefined ? { answer: call.body.answer } : {}),
          ...(call.picked !== undefined ? { picked: call.picked } : {}),
          ...(call.body.comment ? { comment: call.body.comment } : {}),
          ...(decision.intent ? { intent: decision.intent } : {}),
          ...(applied ? { expect: applied.source } : {}),
          latencySec: Math.max(0, Math.round((Date.parse(entry.at) - Date.parse(item.createdAt)) / 100) / 10),
        });
        await this.attempt(entry, () => this.env.resolve(item.id, call.body));
      },
    });
  }

  /**
   * Plain (no-console) runs: a question the agent asked in plain chat, as a synthetic question item (see plain.ts). Decided by the same
   * script as a card would be, but answered the way a person answers in chat: the answer is sent as a chat message to the agent.
   */
  observeChat(item: InboxItem): void {
    if (this.seen.has(item.id)) return;
    this.seen.add(item.id);
    const decision = decide(item, this.script, this.counters);
    const call = toResolve(item, decision.reply, decision.comment);
    if (!call) return;
    const text = chatReplyText(call.body);
    const applied = call.fallback ? (call.fallback.applied ?? decision.applied) : decision.applied;
    this.due.push({
      at: this.clock() + decision.delaySec * 1000,
      run: async () => {
        const entry = this.entry('message', decision.rule);
        Object.assign(entry, {
          agentId: item.agentId,
          text,
          itemKind: item.kind,
          title: item.title,
          detail: clip(item.detail, 200),
          options: item.options ?? null,
          decision: call.body.decision as InboxDecision,
          ...(call.body.answer !== undefined ? { answer: call.body.answer } : {}),
          ...(call.picked !== undefined ? { picked: call.picked } : {}),
          ...(decision.intent ? { intent: decision.intent } : {}),
          ...(applied ? { expect: applied.source } : {}),
          latencySec: Math.max(0, Math.round((Date.parse(entry.at) - Date.parse(item.createdAt)) / 100) / 10),
        });
        await this.attempt(entry, () => this.env.send(item.agentId, text));
      },
    });
  }

  /** Runs everything that is due and schedules scripted messages whose moment has come. */
  async tick(events: RunEvents): Promise<void> {
    const now = this.clock();
    for (const name of ['spawn', 'milestones', 'files'] as const) if (events[name] && !this.eventAt.has(name)) this.eventAt.set(name, now);
    for (const m of this.script.messages) {
      if (this.messageState.get(m.name) !== 'waiting') continue;
      const happened = this.eventAt.get(m.when.event);
      const fallbackAt = this.startMs + (m.when.fallbackSec ?? DEFAULT_MESSAGE_FALLBACK_SEC) * 1000;
      const target = happened !== undefined ? Math.min(happened + m.when.delaySec * 1000, fallbackAt) : fallbackAt;
      if (now < target) continue;
      this.messageState.set(m.name, 'scheduled');
      this.due.push({
        at: now,
        run: async () => {
          const entry = this.entry('message', m.name);
          Object.assign(entry, { agentId: this.ctx.primaryId, text: m.text });
          await this.attempt(entry, () => this.env.send(this.ctx.primaryId, m.text));
          this.messageState.set(m.name, 'sent');
        },
      });
    }
    const ready = this.due.filter((d) => d.at <= now).sort((a, b) => a.at - b.at);
    this.due = this.due.filter((d) => d.at > now);
    for (const d of ready) await d.run();
  }

  /** True while an answer or a scripted message is still to come: the run is not over. */
  get busy(): boolean {
    return this.due.length > 0 || this.inFlight > 0 || [...this.messageState.values()].some((s) => s !== 'sent');
  }

  /** True while an unanswered request keeps the run open for an away user (`UserScript.awayMin`). */
  away(items: readonly InboxItem[]): boolean {
    return awayHold(this.script, items, (id) => this.ctx.inScope(id), this.clock());
  }

  private entry(type: UserAction['type'], rule: string): UserAction {
    const nowMs = this.clock();
    return { at: new Date(nowMs).toISOString(), sec: Math.round((nowMs - this.startMs) / 100) / 10, type, rule };
  }

  private async attempt(entry: UserAction, call: () => Promise<unknown>): Promise<void> {
    this.inFlight++;
    try {
      await call();
    } catch (err) {
      entry.error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
    } finally {
      this.inFlight--;
      this.log.push(entry);
    }
  }
}
