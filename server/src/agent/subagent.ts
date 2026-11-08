import { MAX_RESULT_CHARS, RESULT_PREFIX, neutralizeAgentText } from '@console/shared';

/**
 * Pure helpers for workers, the spawned subagents (docs/subagents-spec.md, docs/workers-spec.md): names, sprites, the prompt note, and the text of the messages that
 * carry a subagent's result (or failure) to its parent. Nothing here touches the manager, the store or a process.
 */

/** Longest subagent name. Names go inside "[result from <name>]", so they are one line without brackets. */
export const MAX_SUBAGENT_NAME = 40;
/** Longest outcome kept on the subagent's Completed card. */
export const MAX_REPORT_OUTCOME = 600;
/** Longest failure reason in "[result from <name>] failed: <reason>". */
export const MAX_FAILURE_REASON = 200;

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

const BRACKETS = /[[\]]/g;
/** Zero-width and bidi control characters. */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g;

/** A name that is safe inside the console's own brackets: one line, no brackets, not too long. Empty input becomes "subagent". */
export function cleanSubagentName(raw: string): string {
  const name = clip(oneLine(raw).replace(BRACKETS, '').replace(INVISIBLE, '').trim(), MAX_SUBAGENT_NAME).trim();
  return name === '' ? 'subagent' : name;
}

/** The first of "name", "name-2", "name-3", ... that `taken` does not report as used. */
export function uniqueSubagentName(raw: string, taken: (name: string) => boolean): string {
  const base = cleanSubagentName(raw);
  if (!taken(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, MAX_SUBAGENT_NAME - suffix.length)}${suffix}`;
    if (!taken(candidate)) return candidate;
  }
}

/**
 * Sprites are picked automatically: the first one that neither the parent nor a sibling uses, skipping the ones that read as
 * "lead" or "reviewer" (those mean something on the graph). When every sprite is used it cycles by sibling count.
 */
export function pickSubagentSprite(all: readonly string[], parentSprite: string, siblingSprites: readonly string[]): string {
  const reserved = new Set(['wizard', 'sage', 'paladin']);
  const pool = all.filter((s) => !reserved.has(s));
  const usable = pool.length > 0 ? pool : [...all];
  const used = new Set([parentSprite, ...siblingSprites]);
  const free = usable.find((s) => !used.has(s));
  return free ?? usable[siblingSprites.length % usable.length] ?? 'knight';
}

/**
 * The text of the system prompt note of a worker (docs/workers-spec.md, at most 70 words): short and Claude-like. It replaces the
 * console protocol note, because a worker's only console tool is `request` (docs/autonomy-plan.md, T3): the last sentence is the
 * whole guidance for it. `own` is a role prompt the user typed for it (normally empty).
 */
export function subagentPrompt(own: string, parentName: string | null, terseStyle?: string | null): string {
  const boss = parentName ?? 'its parent';
  const note =
    `You are a worker for ${boss}. Do the task below completely: build it, test it yourself, fix what fails. ` +
    'Then reply with a report: what you did, how you verified it, what is left or uncertain. ' +
    `That reply goes to ${boss}, who may send follow-ups; treat each as more work on the same task. ` +
    'Ask your parent with `request` only when you cannot proceed.';
  const base = own.trim() === '' ? note : `${own.trim()}\n\n${note}`;
  // The caveman text (setting tokenTools.caveman) is the last paragraph. Workers only: the orchestrator's prompt never goes through here.
  const terse = terseStyle?.trim();
  return terse ? `${base}\n\n${terse}` : base;
}

/** The CLI's result subtype when --max-turns ended the turn. */
const MAX_TURNS_SUBTYPE = 'error_max_turns';

/**
 * True when the CLI ended a turn because of --max-turns. The signal is the result event's subtype "error_max_turns"
 * (docs/research/handoff.md lists it among the error subtypes); terminal_reason is also checked for "max_turns" in case a CLI
 * version reports it there. stderr is NOT read: no stderr line is known for this, so a cap that shows up only there is not detected.
 */
export function endedAtTurnLimit(subtype: string | null | undefined, terminalReason: string | null | undefined): boolean {
  return subtype === MAX_TURNS_SUBTYPE || /max[_-]?turns/i.test(terminalReason ?? '');
}

/** Appended to the usage footer of a result message when the worker stopped at its --max-turns cap. */
export const TURN_LIMIT_NOTE = ' (stopped at the turn limit)';

/** Escapes a forged "[result from" at the start of any line (the console's other prefixes are handled by neutralizeAgentText). */
export function neutralizeResultText(text: string): string {
  return neutralizeAgentText(text).replace(/^([ \t]*)(\[result from)/gim, (_m, indent: string, prefix: string) => `${indent}\\${prefix}`);
}

/** The result text as the parent will read it, cut to MAX_RESULT_CHARS with a short note (the full text stays in the subagent's chat). */
export function capResult(text: string, max: number = MAX_RESULT_CHARS): string {
  const t = text.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max).trimEnd()}\n[cut: ${t.length - max} more characters, see the subagent's chat]`;
}

/** Tokens as "82k" / "23.4k" / "0.6k": one decimal at most, no trailing ".0". */
export function formatK(tokens: number): string {
  return `${Math.round(Math.max(0, tokens) / 100) / 10}k`;
}

/** What a worker's result footer says about its usage (docs/evals/fable-self-test.md, "What I would change first", 4). */
export interface WorkerUsage {
  /** Tokens used across the worker's whole life. */
  tokens: number;
  /** Its context size now. */
  context: number;
  /** Turns it has finished (results delivered). */
  turns: number;
}

/** "(<name>: 82k tokens, 23.4k context, 2 turns)": the last line of a result message, so an orchestrator can weigh a worker without a status call. */
export function formatUsageFooter(name: string, usage: WorkerUsage): string {
  return `(${name}: ${formatK(usage.tokens)} tokens, ${formatK(usage.context)} context, ${usage.turns} turn${usage.turns === 1 ? '' : 's'})`;
}

/** "[result from <name>]\n<final text>\n(<name>: ...)": what the parent receives when a subagent is done. The footer is left out when `usage` is. */
export function formatResultMessage(name: string, text: string, usage?: WorkerUsage, turnLimit = false): string {
  const body = capResult(neutralizeResultText(text));
  const footer = usage ? `\n${formatUsageFooter(name, usage)}${turnLimit ? TURN_LIMIT_NOTE : ''}` : turnLimit ? `\n${TURN_LIMIT_NOTE.trim()}` : '';
  return `${RESULT_PREFIX}${name}]\n${body === '' ? '(no output)' : body}${footer}`;
}

/** One worker as the `team` tool lists it. */
export interface TeamEntry {
  name: string;
  /** working: owes a result; reported: delivered at least one and idle; retired: on the shelf; failed: errored or stopped without a report. */
  state: 'working' | 'reported' | 'retired' | 'failed';
  reports: number;
  tokens: number;
  /** Seconds since the task or follow-up the worker is on was sent; null when it is not working. */
  seconds: number | null;
  /** Seconds since its last report was delivered; null when unknown (never reported, or the server restarted since). */
  sinceReport?: number | null;
}

/** The most workers the roster line names; the rest are counted as "(+N)". */
export const ROSTER_MAX = 6;
/** Closing words of the roster line when at least one worker is idle after a report. */
export const ROSTER_IDLE_HINT = 'Idle workers: follow-up, retire, or leave.';

const minutes = (seconds: number): string => (seconds < 60 ? '<1m' : `${Math.floor(seconds / 60)}m`);

function rosterPart(e: TeamEntry): string {
  if (e.state === 'working') return `${e.name} working${e.seconds === null ? '' : ` ${minutes(e.seconds)}`}`;
  if (e.state === 'reported') return `${e.name} reported${e.sinceReport == null ? '' : `, idle ${minutes(e.sinceReport)}`}`;
  return `${e.name} ${e.state}`;
}

/**
 * The one-line roster an orchestrator sees after each worker report, spawn reply and finish refusal
 * (docs/efficiency-plan.md, decision 4): "team: logic reported, idle 2m · ui working 3m · readme retired". At most ROSTER_MAX workers
 * (live ones first), then "(+N)". The idle hint follows only when a worker is reported and idle. Empty string for no workers.
 */
export function formatRoster(entries: readonly TeamEntry[]): string {
  if (entries.length === 0) return '';
  const ordered = [...entries.filter((e) => e.state !== 'retired'), ...entries.filter((e) => e.state === 'retired')];
  const more = ordered.length > ROSTER_MAX ? ` (+${ordered.length - ROSTER_MAX})` : '';
  const hint = entries.some((e) => e.state === 'reported') ? ` ${ROSTER_IDLE_HINT}` : '';
  return `team: ${ordered.slice(0, ROSTER_MAX).map(rosterPart).join(' · ')}${more}${hint}`;
}

/** The `team` tool's reply: one line per worker ("scout: working, 0 reports, 12.5k tokens, 41s"), or a short note when there are none. */
export function formatTeam(entries: readonly TeamEntry[]): string {
  if (entries.length === 0) return 'no workers';
  return entries
    .map((e) => `${e.name}: ${e.state}, ${e.reports} report${e.reports === 1 ? '' : 's'}, ${formatK(e.tokens)} tokens${e.seconds === null ? '' : `, ${e.seconds}s`}`)
    .join('\n');
}

/** "[result from <name>] failed: <reason>": the parent's notice that the subagent could not finish. */
export function formatFailureMessage(name: string, reason: string): string {
  return `${RESULT_PREFIX}${name}] failed: ${clip(neutralizeResultText(oneLine(reason)) || 'it did not finish', MAX_FAILURE_REASON)}`;
}

/** The report outcome for the Completed card when the worker is retired: its last report, whitespace kept, trimmed to about 600 characters. */
export function reportOutcome(text: string): string {
  return clip(text.trim(), MAX_REPORT_OUTCOME) || 'Done (no output).';
}

/** First line of a task, for "Spawned <name>: <task first line>". */
export function taskHeadline(task: string): string {
  return oneLine(task.split('\n').find((l) => l.trim() !== '') ?? '');
}
