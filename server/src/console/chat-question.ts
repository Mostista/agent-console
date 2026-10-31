import { MAX_REQUEST_OPTIONS, neutralizeAgentText } from '@console/shared';
import { parseOptions } from './question.js';

/**
 * Chat questions become inbox cards. When a top-level agent's turn ends and its last message asks the user something, the console
 * makes a normal question card from it, so the agent never has to "think about the app" (it just asks, like normal Claude).
 * Everything here is a pure function of the message text.
 */

export interface ChatQuestion {
  /** The question sentence. */
  title: string;
  /** The rest of the last paragraph (context, and the list the options came from), or null. */
  detail: string | null;
  /** 2 to MAX_REQUEST_OPTIONS short choices, or null for a free-text question. */
  options: string[] | null;
}

const MAX_TITLE = 200;
const MAX_DETAIL = 2000;

/** Opening words of a question that is aimed at the person reading ("Which...", "Should I...", "Do you want..."). */
const DECISION_START =
  /^(?:(?:and|so|ok(?:ay)?|now|then)[ ,]+)?(?:which|who(?:m|se)?\b(?! knows)|where (?:should|would|do|can|shall)|when (?:should|would|do|can|shall)|how (?:should|would|many|much|long|big|large|wide|often|detailed|do you|would you)|what (?:should|would|do|did|kind|type|sort|style|tone|colou?r|colou?rs|name|size|language|framework|version|budget|deadline|about|else would|if you|is your|are your|'?s your|is the (?:name|title|brand|tagline|budget|deadline|goal|target|audience|scope|preference)|do you)|should|shall|would|could you|can you|can i|may i|do you|did you|are you|is it (?:ok|okay|fine|alright)|is that (?:ok|okay|fine|alright)|want me|prefer|any (?:preference|particular|specific)|ready (?:to|for)|sound(?:s)? (?:good|ok|okay|right)|ok(?:ay)?\b|shall we|thoughts|does (?:that|this) (?:work|sound|look)|will you|have you|if so)/i;
/** Words that aim a sentence at the person: "you", "your", "me", "I" and "we" in a question to them. */
const USER_WORD = /\b(?:you|your|yours|you'd|you're|you've|you'll|me|my|i|i'd|i'll|i've|we|we'd|we'll|us|our)\b/i;
/** Questions that are only a polite sign-off: not a decision, so no card. */
const PLEASANTRY =
  /\b(?:anything else|something else|else i can|can i help|how can i help|how may i help|need anything|any (?:other |more |further )?questions|let me know|does (?:that|this) help|make sense\b|clear enough|sound good\b.*\bto you)\b/i;
/** Explaining or musing, not asking: these only count when something in the sentence also aims it at the person. */
const EXPLAINING_START = /^(?:why|how come|what happens|what does|what is|what are|what was|how does|how is|isn't|aren't|doesn't|don't|wasn't|won't|can't|couldn't|wouldn't|shouldn't)\b/i;

/** A short closing sentence that may follow the question: "Just say so.", "I'll wait.", "Otherwise I'll keep the current one." */
const FOLLOW_UP = /^(?:just|please|simply|either|feel free|let me know|tell me|reply|say|i(?:'ll| will| won't| will not| can| could| would|'d|'m waiting| am waiting| shall)|we(?:'ll| will| can)|once|when|until|after|then|otherwise|meanwhile|waiting|standing by|thanks|thank you|if (?:so|not|yes|no|you)|no (?:rush|need|hurry)|whichever|any (?:of|one)|your call|up to you|in the meantime|looking forward|talk soon|cheers)\b/i;

const LIST_ITEM = /^\s*(?:[-*•]|\d{1,2}[.)]|[a-zA-Z][.)])\s+(\S.*)$/;
/** Words that end the "lead-in" of a first inline choice: "should it be rustic" -> "rustic". */
const LEAD_WORDS = /\b(?:be|is|are|use|using|go|choose|pick|prefer|want|like|with|for|call|name|make|have|between|either|from|on|about|to|style|look|feel)\s+(?!.*\b(?:be|is|are|use|using|go|choose|pick|prefer|want|like|with|for|call|name|make|have|between|either|from|on|about|to|style|look|feel)\s+)/i;

/**
 * Replaces everything that cannot be the agent's own question with `x` of the same length (so offsets stay valid): fenced and
 * inline code, text in double quotes (straight or curly), and quoted lines (starting with `>`). A "?" in any of those is not a
 * question to the user.
 */
export function maskQuoted(text: string): string {
  const fill = (m: string) => 'x'.repeat(m.length);
  return text
    .replace(/```[\s\S]*?(?:```|$)/g, fill)
    .replace(/`[^`\n]*`/g, fill)
    .replace(/"[^"\n]*"/g, fill)
    .replace(/“[^”\n]*”/g, fill)
    .replace(/^[ \t]*>.*$/gm, fill);
}

interface Para {
  start: number;
  end: number;
}

/** Non-empty paragraphs (blocks separated by blank lines) as offset ranges into `masked`. */
function paragraphs(masked: string): Para[] {
  const out: Para[] = [];
  const re = /\S[\s\S]*?(?=\n[ \t]*\n|$)/g;
  for (const m of masked.matchAll(re)) {
    const start = m.index ?? 0;
    const end = start + m[0].trimEnd().length;
    if (end > start) out.push({ start, end });
  }
  return out;
}

/** Sentence ranges of masked[start, end): split after . ! ? when the next sentence starts. */
function sentences(masked: string, start: number, end: number): Para[] {
  const out: Para[] = [];
  let from = start;
  const slice = masked.slice(start, end);
  const re = /[.!?]+["')\]*_]*(?=\s+(?:[A-Z0-9"'(\[*_]|$))|\n+(?=\s*(?:[-*•]|\d{1,2}[.)])\s)/g;
  for (const m of slice.matchAll(re)) {
    const to = start + (m.index ?? 0) + m[0].length;
    if (masked.slice(from, to).trim() !== '') out.push({ start: from, end: to });
    from = to;
  }
  if (masked.slice(from, end).trim() !== '') out.push({ start: from, end });
  return out.map((s) => {
    let a = s.start;
    let b = s.end;
    while (a < b && /\s/.test(masked[a]!)) a++;
    while (b > a && /\s/.test(masked[b - 1]!)) b--;
    return { start: a, end: b };
  });
}

const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;

/** Whether this question sentence (masked) is meant for the person reading and asks for something. */
function isUserQuestion(maskedSentence: string, strict = false): boolean {
  const s = maskedSentence.replace(/^[\s*_#>\-\u2022]+/, '').replace(/^\d{1,2}[.)]\s+/, '').trim();
  if (!/[a-z]/i.test(s) || !s.endsWith('?')) return false;
  if (PLEASANTRY.test(s)) return false;
  const unlabelled = s.replace(/^[^?:]{1,30}:\*{0,2}\s+/, '');
  if (DECISION_START.test(s) || DECISION_START.test(unlabelled)) return true;
  if (strict) return false;
  const aimed = USER_WORD.test(s);
  if (EXPLAINING_START.test(s)) return aimed && /\b(?:you|your|yours)\b/i.test(s) && !/^(?:why|how come)\b/i.test(s);
  return aimed && words(s) >= 3;
}

/** Verbs of an ask for something the user has to give ("Please send...", "Could you confirm..."). Deliberately not check/review/open/try/note/see. */
const ASK_VERBS = 'send|share|tell|confirm|provide|give|upload|paste|reply|answer|choose|pick|select|specify|clarify|attach|supply|describe|advise|indicate|forward|fill in|enter|name|list';
const ASK_LEAD = '^(?:(?:and|so|ok(?:ay)?|now|then|also|finally|meanwhile)[ ,]+)?';
const WH = '(?:which|what|whether|how|when|where|who|whom|your|the|about your)';
/**
 * Imperative or "I need" asks aimed at the person, without a question mark: "Please send me the menu.", "Let me know which colour you want.",
 * "I still need your logo.", "I'm waiting for your reply.", "Could you provide the opening hours." Each pattern is anchored at the start of
 * the sentence, so a status line ("I'll now build the page", "Waiting for the subagents") never matches.
 */
const IMPERATIVE_ASK: RegExp[] = [
  new RegExp(String.raw`${ASK_LEAD}(?:please|kindly)[ ,]+(?:(?:just|go ahead and|do)[ ]+)?(?:${ASK_VERBS})\b`, 'i'),
  new RegExp(String.raw`${ASK_LEAD}(?:please[ ,]+)?(?:just )?let me know ${WH}\b`, 'i'),
  new RegExp(String.raw`${ASK_LEAD}(?:please[ ,]+)?(?:tell|send|give|share) (?:me|us)\b`, 'i'),
  new RegExp(String.raw`${ASK_LEAD}(?:could|can|would|will) you (?:please |kindly )?(?:(?:${ASK_VERBS})\b|let me know ${WH}\b)`, 'i'),
  new RegExp(String.raw`${ASK_LEAD}would you (?:mind (?:sending|sharing|telling|providing|confirming|giving|answering)|be able to (?:${ASK_VERBS}))\b`, 'i'),
  new RegExp(String.raw`${ASK_LEAD}(?:i|we)(?: still| also| just| only| really)* need (?:you to|to know|your|from you|the following|these)\b`, 'i'),
  new RegExp(String.raw`${ASK_LEAD}(?:i|we)(?: still| also| just| only| really)* need (?:the|a|an|some|more|all|both|those)\b(?=.*\b(?:from you|your|you)\b)`, 'i'),
  new RegExp(String.raw`${ASK_LEAD}(?:i|we)(?:'d| would) (?:like|love|appreciate|need|want|prefer) (?:to know|your|it if you [a-z]+ (?:${ASK_VERBS})|you to (?:${ASK_VERBS}|let me))\b`, 'i'),
  new RegExp(String.raw`${ASK_LEAD}(?:i|we) (?:want|wish) to know\b`, 'i'),
  new RegExp(String.raw`${ASK_LEAD}(?:(?:i|we)(?:'m| am|'re| are) )?(?:still )?(?:waiting|awaiting)(?: for| on)? (?:your|you)\b`, 'i'),
  new RegExp(String.raw`${ASK_LEAD}(?:here(?:'s| is) )?(?:what|all|everything) (?:i|we)(?: still)? need\b`, 'i'),
];
/** Sign-offs and requests for feedback or "if" offers: not a blocking ask, even when they open like one. */
const NOT_AN_ASK =
  /\b(?:what you think|how (?:it|that|this|things) (?:looks|goes|works|feels|turns out)|your (?:thoughts|feedback|opinion|impressions)|if you(?:'d| would)? (?:need|want|like|have|prefer|wish|run|see|notice|find)|anything (?:else|more)|any (?:changes|other|further|more|questions|adjustments|tweaks)|(?:a|one) (?:moment|minute|second|sec)|any ?time|whenever|when you(?:'re| are)? ready)\b/i;

/** Whether this masked sentence is an imperative / "I need" ask addressed to the user (see IMPERATIVE_ASK). */
export function isImperativeAsk(maskedSentence: string): boolean {
  const s = maskedSentence.replace(/^[\s*_#>\-•]+/, '').replace(/^\d{1,2}[.)]\s+/, '').replace(/[\s*_]+$/, '').trim();
  if (!/[a-z]/i.test(s) || s.endsWith('?') || words(s) > 50) return false;
  if (NOT_AN_ASK.test(s)) return false;
  const unlabelled = s.replace(/^[^?:]{1,30}:\*{0,2}\s+/, '');
  return IMPERATIVE_ASK.some((re) => re.test(s) || re.test(unlabelled));
}

/** The sentence of an imperative ask as a card title: markup and the closing . ! : removed, first letter capitalised. */
function imperativeTitle(raw: string): string {
  const t = plain(raw).replace(/[.!:\s]+$/, '');
  return t === '' ? t : t[0]!.toUpperCase() + t.slice(1);
}

/** An ask that offers a choice ("Let me know which colour you want: warm or cool") may carry options; "Please send me the menu or the logo" may not. */
const CHOICE_WORD = /\b(?:which|choose|pick|select|prefer|between|either)\b/i;

/** Markdown noise out of a title/option: emphasis, backticks, leading bullets. */
function plain(s: string): string {
  return s
    .replace(/\*\*?|__?(?=\S)|`/g, '')
    .replace(/^[\s>#\-•]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The choice text of a list item: its bold lead ("**Warm**: cream...") or the part before a dash/colon, else the whole item, short. */
function optionOf(item: string): string {
  const bold = /^\*\*([^*]+)\*\*/.exec(item.trim());
  if (bold) return plain(bold[1]!).replace(/[:–—-]\s*$/, '').trim();
  const cleaned = plain(item);
  const cut = /^(.{2,40}?)(?:\s+[–—-]\s+|:\s+|\s+\()/.exec(cleaned);
  return (cut ? cut[1]! : cleaned).trim();
}

/** Options from the list lines that follow a question, or null when there are not 2 to MAX_REQUEST_OPTIONS usable ones. */
function listOptions(listLines: string[]): string[] | null {
  const items = listLines.map((l) => LIST_ITEM.exec(l)?.[1]).filter((x): x is string => x !== undefined);
  if (items.length < 2 || items.length > MAX_REQUEST_OPTIONS) return null;
  if (items.some((i) => i.trim().endsWith('?'))) return null; // a list of questions, not choices
  const parsed = parseOptions(items.map(optionOf));
  return parsed.ok ? parsed.options : null;
}

/** "warm, cool, or monochrome" / "Tailwind or plain CSS" inside the question sentence, or null. */
export function inlineOptions(question: string): string[] | null {
  let q = plain(question).replace(/\?+$/, '').trim();
  const afterColon = q.lastIndexOf(':');
  if (afterColon !== -1) q = q.slice(afterColon + 1);
  const m = /^(.*?)(?:,?\s+(?:or|and\/or)\s+)([^,;]+)$/i.exec(q);
  if (!m) return null;
  const head = m[1]!.split(',').map((p) => p.trim());
  const last = m[2]!.trim();
  if (head.length > MAX_REQUEST_OPTIONS - 1) return null;
  // The first piece still has the question's lead-in ("Should it be rustic"): keep what follows the last lead word.
  let first = head[0] ?? '';
  const lead = LEAD_WORDS.exec(first);
  if (lead) first = first.slice((lead.index ?? 0) + lead[0].length);
  else if (head.length > 1 || words(first) > 4) first = first.split(/\s+/).slice(-3).join(' ');
  const pieces = [first, ...head.slice(1), last].map((p) => p.replace(/^(?:either|maybe|perhaps)\s+/i, '').trim());
  if (pieces.some((p) => p === '' || words(p) > 4)) return null;
  const parsed = parseOptions(pieces);
  return parsed.ok ? parsed.options : null;
}

const YES_NO_START = /^(?:(?:and|so|ok(?:ay)?|now|then)[ ,]+)?(?:should|shall|would you|do you want|do you need|do you mind|want me|can i|may i|is it (?:ok|okay|fine|alright)|is that (?:ok|okay|fine|alright)|ready to|sound(?:s)? (?:good|ok|okay|right)|ok(?:ay)?\b|will you|could you|are you (?:happy|ok|okay|ready|fine)|does (?:that|this) (?:work|sound|look))/i;

/** The last non-blank-line run of list items in `lines` (their indexes), or []. */
function trailingList(lines: string[]): number {
  let i = lines.length;
  while (i > 0 && LIST_ITEM.test(lines[i - 1]!)) i--;
  return i; // first list line
}

/**
 * The question a turn's final message asks the user, or null. Rules:
 * - Code, quoted text (double quotes, `>` lines) is ignored: a "?" there is not a question to the user.
 * - The question is the last sentence of the last paragraph, or the one before it when the last is a short follow-up ("Just say so.").
 *   When the last paragraph is only a list (of choices), the question sentence is the last one of the paragraph before it.
 * - An imperative or "I need" ask with no question mark ("Please send me the menu.", "I still need your logo.", "Let me know which colour you want.")
 *   counts too, under the same position rule (isImperativeAsk); its title is the sentence itself, cleaned, and it only gets options when it offers a choice.
 * - It must be aimed at the user ("Which...", "Should I...", "Do you want...", or any question that says you/I/we/me) and must not be a
 *   sign-off ("Anything else?", "Let me know if...") or a musing ("Why does that matter?").
 * - Options come from a bulleted/numbered list after the question (2 to 6 items), else from "A, B, or C" in the sentence.
 *   A plain yes/no question gets Yes / No.
 * - title = the question sentence; detail = the rest of that paragraph (and the list), trimmed.
 */
export function detectChatQuestion(text: string): ChatQuestion | null {
  const original = text.replace(/\r\n?/g, '\n');
  if (original.trim() === '') return null;
  const masked = maskQuoted(original);
  const paras = paragraphs(masked);
  const last = paras[paras.length - 1];
  if (!last) return null;

  // Split the last paragraph into its prose and the list of choices that ends it.
  const lines = masked.slice(last.start, last.end).split('\n');
  const listAt = trailingList(lines);
  let prose: Para = { start: last.start, end: last.start + lines.slice(0, listAt).join('\n').length };
  let listLines = lines.slice(listAt);
  let region: Para = last;
  if (listAt === 0) {
    // Only a list: the question is in the paragraph before it. (No such paragraph: maybe the list is a list of questions.)
    const before = paras[paras.length - 2];
    if (!before) return fromListOfQuestions(original, masked, last);
    const beforeLines = masked.slice(before.start, before.end).split('\n');
    if (trailingList(beforeLines) === 0) return fromListOfQuestions(original, masked, last);
    prose = before;
    region = { start: before.start, end: last.end };
  } else if (listLines.length === 0) {
    // Prose only. A list-only paragraph right before it ("The options: ..." then "Which do you prefer?") supplies the choices.
    const before = paras[paras.length - 2];
    if (before) {
      const beforeLines = masked.slice(before.start, before.end).split('\n');
      if (trailingList(beforeLines) === 0) {
        listLines = beforeLines;
        region = { start: before.start, end: last.end };
      }
    }
  }

  const sents = sentences(masked, prose.start, prose.end);
  const maskedText = (r: Para): string => masked.slice(r.start, r.end);
  const lastSentence = sents[sents.length - 1];
  const previous = sents[sents.length - 2];
  let pick: Para | undefined;
  let imperative = false;
  const shortSignOff = lastSentence !== undefined && words(maskedText(lastSentence)) <= 12 && FOLLOW_UP.test(maskedText(lastSentence));
  if (lastSentence && maskedText(lastSentence).endsWith('?')) pick = lastSentence;
  else if (lastSentence && previous && maskedText(previous).endsWith('?') && shortSignOff) pick = previous;
  else if (lastSentence && isImperativeAsk(maskedText(lastSentence))) (pick = lastSentence), (imperative = true);
  else if (lastSentence && previous && shortSignOff && isImperativeAsk(maskedText(previous))) (pick = previous), (imperative = true);
  else if (lastSentence && listLines.length >= 2 && maskedText(lastSentence).endsWith(':') && isUserQuestion(`${maskedText(lastSentence).slice(0, -1)}?`, true)) pick = lastSentence;
  if (!pick) return listLines.length > 0 ? fromListOfQuestions(original, masked, last) : null;

  const colonForm = maskedText(pick).endsWith(':');
  if (!imperative && !isUserQuestion(colonForm ? `${maskedText(pick).slice(0, -1)}?` : maskedText(pick), colonForm)) return null;
  const rawTitle = original.slice(pick.start, pick.end);
  const title = (imperative ? imperativeTitle(rawTitle) : plain(colonForm ? `${rawTitle.slice(0, -1)}?` : rawTitle)).slice(0, MAX_TITLE);
  if (title === '') return null;

  const detailRaw = `${original.slice(region.start, pick.start)}${original.slice(pick.end, region.end)}`
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const detail = detailRaw === '' ? null : neutralizeAgentText(detailRaw).slice(0, MAX_DETAIL);

  let options: string[] | null = null;
  if (imperative) {
    // Things to send are not choices: only an ask that says "which/choose/pick..." takes options, and never Yes / No.
    if (CHOICE_WORD.test(title)) options = (listLines.length > 0 ? listOptions(listLines) : null) ?? inlineOptions(title);
  } else {
    options = listLines.length > 0 ? listOptions(listLines) : null;
    if (!options) options = inlineOptions(title);
    if (!options && YES_NO_START.test(title)) options = ['Yes', 'No'];
  }
  return { title: neutralizeAgentText(title), detail, options };
}

/** A last paragraph that is a list of questions ("1. Name: what should it be called?"): the first becomes the title, no options. */
function fromListOfQuestions(original: string, masked: string, para: Para): ChatQuestion | null {
  const block = masked.slice(para.start, para.end);
  const lines = block.split('\n');
  let offset = para.start;
  for (const line of lines) {
    const item = LIST_ITEM.exec(line);
    if (item) {
      const itemStart = offset + line.indexOf(item[1]!);
      const sent = sentences(masked, itemStart, offset + line.length).find((s) => masked.slice(s.start, s.end).endsWith('?'));
      if (sent && isUserQuestion(masked.slice(sent.start, sent.end))) {
        const title = plain(original.slice(sent.start, sent.end)).slice(0, MAX_TITLE);
        const rest = `${original.slice(para.start, sent.start)}${original.slice(sent.end, para.end)}`.trim();
        return { title: neutralizeAgentText(title), detail: rest === '' ? null : neutralizeAgentText(rest).slice(0, MAX_DETAIL), options: null };
      }
    }
    offset += line.length + 1;
  }
  return null;
}
