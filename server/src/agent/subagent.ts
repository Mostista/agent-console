import fs from 'node:fs';
import path from 'node:path';
import { MAX_RESULT_CHARS, RESULT_PREFIX, neutralizeAgentText } from '@console/shared';
import { clip, oneLine } from '../text.js';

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

/** Worker note v3 (setting briefSchema): the report has five headings, which the console parses (parseReport). */
export const TYPED_REPORT_ASK =
  'Then end with a report under exactly these headings: Done; Verified (each command, then its result); Files (paths you wrote); Open (what is left); For siblings (what other workers must know, or none). ';

/** Setting doneEvidence (with the typed report): the one sentence that tells the worker how to show each Done-when bullet is met. */
export const EVIDENCE_ASK =
  'Also add an "Evidence:" block with one line per Done-when bullet: the bullet or its number, then what you ran or looked at and what you saw. ';

/** The cycle-5 worker prompt switches (settings workerWriteHint, workerCheckHint, briefReports); all off gives the prompt of cycle 4. */
export interface WorkerPromptOptions {
  writeHint?: boolean;
  checkHint?: boolean;
  briefReports?: boolean;
  /** Setting workerLeanCode. */
  leanCode?: boolean;
}

/** Setting workerWriteHint (build workers): files go through Write/Edit, never a Bash heredoc (12 of 23 cycle-4 workers lost a long heredoc and wrote the file again). */
/** Setting workerLeanCode: worker-built apps were 1.1 to 1.9 times the size of the same app built by one agent (docs/evals/cycle5.md). */
export const LEAN_CODE_HINT =
  'Write the smallest code that meets the brief: no features, options, comments or styling beyond what it asks for. ';

export const WRITE_HINT =
  'Create and change files with the Write and Edit tools, one file per call; never write a file through a Bash heredoc, echo or cat, because a long command fails and the file has to be written again. ';

/** Setting briefReports (with the typed report): three short headings instead of the five of TYPED_REPORT_ASK; parseReport reads both. */
export const BRIEF_REPORT_ASK =
  'Then end with a short report under exactly these headings, one to three lines each: Done; Verified (each command, then its result); Open (what is left, or none). ';

/**
 * The text of the system prompt note of a worker (docs/workers-spec.md, at most 70 words): short and Claude-like. It replaces the
 * console protocol note, because a worker's only console tool is `request` (docs/autonomy-plan.md, T3): the last sentence is the
 * whole guidance for it. `own` is a role prompt the user typed for it (normally empty).
 */
export function subagentPrompt(
  own: string,
  parentName: string | null,
  terseStyle?: string | null,
  typedReport = false,
  kind: SpawnKind = 'build',
  reviewerRuns = false,
  doneEvidence = false,
  options: WorkerPromptOptions = {},
): string {
  const boss = parentName ?? 'its parent';
  const note =
    kind === 'review'
      ? reviewerNote(boss, reviewerRuns)
      : kind === 'tests'
        ? testWriterNote(boss)
        : `You are a worker for ${boss}. Do the task below completely: build it, test it yourself, fix what fails. ` +
          (options.leanCode ? LEAN_CODE_HINT : '') +
          (options.writeHint ? WRITE_HINT : '') +
          (options.checkHint ? CHECK_HINT : '') +
          (typedReport ? (options.briefReports ? BRIEF_REPORT_ASK : TYPED_REPORT_ASK) + (doneEvidence ? EVIDENCE_ASK : '') : 'Then reply with a report: what you did, how you verified it, what is left or uncertain. ') +
          `That reply goes to ${boss}, who may send follow-ups; treat each as more work on the same task. ` +
          'Ask your parent with `request` only when you cannot proceed.';
  const base = own.trim() === '' ? note : `${own.trim()}\n\n${note}`;
  // The caveman text (setting tokenTools.caveman) is the last paragraph. Workers only: the orchestrator's prompt never goes through here.
  const terse = terseStyle?.trim();
  return terse ? `${base}\n\n${terse}` : base;
}

/** Setting reviewerRuns: the reviewer is told to run the headless page check and the Check command and to quote their output. */
export const REVIEWER_RUNS_ASK = 'Run `node console-check.mjs index.html` (a headless page check; it prints JSON) and the Check command from the brief, and quote their output in Verified. ';

/** The helper the server writes into the work folder for reviewers (setting reviewerRuns); its first line carries this marker so the server only overwrites its own copy. */
export const CHECK_HELPER_NAME = 'console-check.mjs';
export const CHECK_HELPER_MARKER = '// console-check.mjs: agent console helper';

/** Setting workerCheckHint (build workers): the same helper command reviewers get (REVIEWER_RUNS_ASK), so a worker does not hunt for a browser. */
export const CHECK_HINT =
  `To check a web page, run \`node ${CHECK_HELPER_NAME} <file.html>\` in the work folder: it loads the page in a headless browser and prints console and page errors. ` +
  'For clicks and typing add `--script steps.mjs`, where steps.mjs is `export default async (page) => { ... }` using the Playwright page and returning what you saw; ' +
  'add `--viewport 375x700` for a phone-sized screen. ' +
  'Do not install anything, look for a browser or write your own browser launcher. ';

/** The finding the server puts first when a reviewer says PASS without any sign of a run. */
export const NOTHING_RAN_FINDING = 'nothing was run: PASS requires running the check';

const RUN_MARKER = /"(?:ok|mode)"\s*:|console-check|exit(?:ed)?(?: code| status)?\s*(?:0|zero)\b|tests?\s+pass|all\s+tests?\s+pass/i;

/**
 * Setting reviewerRuns: a reviewer's report that starts with PASS must show a run in its Verified section: the helper's JSON, the Check
 * command text, "exit 0" or "tests pass". Otherwise the first line becomes FIX and a finding is put first. Returns the text unchanged
 * when it is not a PASS or when a run is shown. `verified` is the report's Verified section (null: there is none).
 */
export function rewriteUnrunPass(text: string, verified: string | null, check: string | null): string {
  const lines = text.split(/\r?\n/);
  const first = lines.findIndex((l) => l.trim() !== '');
  if (first === -1 || !/^\W*PASS\b/i.test(lines[first]!)) return text;
  const v = verified ?? '';
  const quotesCheck = check !== null && check.trim() !== '' && v.toLowerCase().includes(check.trim().toLowerCase());
  if (!verifiedIsEmpty(verified) && (RUN_MARKER.test(v) || quotesCheck)) return text;
  const rest = lines.slice(first + 1).join('\n');
  return `FIX\nFinding: ${NOTHING_RAN_FINDING}${rest.trim() === '' ? '' : `\n${rest}`}`;
}

/**
 * The prompt note of a reviewer (spawn kind 'review', setting reviewWorkers; docs/next-steps/cycle2-structures.md row 4, at most 100 words).
 * It gets the rendered brief only, never a builder's transcript; its tools are read-only (launch.ts REVIEW_TOOLS).
 * PASS needs a run: cycle 2 reviewers passed work they had only read.
 */
export const reviewerNote = (boss: string, reviewerRuns = false): string =>
  `You are a reviewer for ${boss}. You cannot edit files. Check the work in the files below against each "Done when" bullet (or the task). ` +
  "PASS is allowed only after you ran something: the Check command, the app's tests, or a headless check of index.html. " +
  (reviewerRuns ? REVIEWER_RUNS_ASK : '') +
  'Reply with PASS or FIX on the first line, then a Verified line that starts with what you ran ("I did not run it" means FIX with a finding), ' +
  'then at most five findings, each naming the requirement, file:line and what you saw. Skip style. ' +
  'Ask your parent with `request` only when you cannot proceed.';

/** The default `owns` of a test writer (spawn kind 'tests'). */
export const TEST_WRITER_OWNS = 'tests/';

/**
 * The prompt note of a test writer (spawn kind 'tests', setting testWriter; structures row 9, at most 90 words). The report's last line
 * `Check: <command>` becomes the team's gate command (service.ts) when none is set.
 */
export const testWriterNote = (boss: string): string =>
  `You are a test writer for ${boss}. Write tests/acceptance.mjs (or the file the brief names) that checks each "Done when" bullet from the user's point of view, ` +
  'using node and, if one is already in the work folder, jsdom or a headless browser. Read only the files named in Given or the brief, never the builders\' files. ' +
  'End your report with a line "Check: <command>" that runs it. ' +
  'Ask your parent with `request` only when you cannot proceed.';

const CHECK_LINE = /^\s*(?:[-*]\s+)?(?:\*\*|__)?check(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*`?([^`]+?)`?\s*$/i;

/** The command on the last `Check: <command>` line of a report, on one line, at most 400 characters; null when there is none. */
export function reportCheckCommand(text: string): string | null {
  let found: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    const m = CHECK_LINE.exec(line);
    if (m && m[1]!.trim() !== '') found = oneLine(m[1]!).slice(0, 400);
  }
  return found;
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
  /** Setting redFirstCheck: what the brief's check did before the worker started (vacuous: passed with no work; broken: could not run; red: failed, as it should). */
  startCheck?: 'vacuous' | 'broken' | 'red';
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
    .map((e) => `${e.name}: ${e.state}, ${e.reports} report${e.reports === 1 ? '' : 's'}, ${formatK(e.tokens)} tokens${e.seconds === null ? '' : `, ${e.seconds}s`}${e.startCheck ? `, check ${e.startCheck}` : ''}`)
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

// ---- structured brief and typed report (setting briefSchema; docs/next-steps/cycle2-structures.md rows 1 and 2) ----

export const SPAWN_KINDS = ['build', 'review', 'tests'] as const;
export type SpawnKind = (typeof SPAWN_KINDS)[number];

/** The optional structured fields of `spawn`. */
export interface BriefFields {
  goal?: string;
  owns?: string[];
  given?: string;
  done?: string[];
  check?: string;
}

export const hasBriefFields = (f: BriefFields): boolean =>
  Boolean(f.goal || f.given || f.check || (f.owns && f.owns.length > 0) || (f.done && f.done.length > 0));

/**
 * The fixed-layout brief: "Goal: ...\nOwns: a, b\nGiven: ...\nDone when:\n- ...\nCheck: <cmd>". Lines of absent fields are left out;
 * free text from `task` (if the parent also gave one) follows as "Notes:".
 */
export function renderBrief(f: BriefFields, task = ''): string {
  const lines: string[] = [];
  if (f.goal) lines.push(`Goal: ${f.goal.trim()}`);
  if (f.owns && f.owns.length > 0) lines.push(`Owns: ${f.owns.join(', ')}`);
  if (f.given) lines.push(`Given: ${f.given.trim()}`);
  if (f.done && f.done.length > 0) lines.push('Done when:', ...f.done.map((d) => `- ${d.trim()}`));
  if (f.check) lines.push(`Check: ${f.check.trim()}`);
  if (task.trim() !== '') lines.push(lines.length > 0 ? `Notes: ${task.trim()}` : task.trim());
  return lines.join('\n');
}

/** The five headings of a typed report, in the order the worker writes them. */
export type ReportKey = 'done' | 'verified' | 'files' | 'open' | 'forSiblings';
export type ReportSections = Record<ReportKey, string | null>;

const REPORT_NAMES: Record<string, ReportKey> = { done: 'done', verified: 'verified', files: 'files', open: 'open', 'for siblings': 'forSiblings' };
const HEADING = /^\s*(#{1,6}\s*)?(?:[-*]\s+)?(\*\*|__)?(done|verified|files|open|for[ _-]siblings|evidence)\b(.*)$/i;

/** The headings the scanner knows: the five of a typed report, plus the Evidence block of setting doneEvidence (not part of ReportSections). */
type ScanKey = ReportKey | 'evidence';

interface FoundSection {
  key: ScanKey;
  start: number;
  end: number;
  content: string;
}

/** One line as a heading: the key and the text after it on the same line, or null. A bare word at the start of a sentence ("Done building it") is not a heading. */
function headingOf(line: string): { key: ScanKey; rest: string } | null {
  const m = HEADING.exec(line);
  if (!m) return null;
  const hashes = m[1];
  const emphasis = m[2];
  const name = m[3]!;
  let rest = m[4]!;
  let delimited = Boolean(hashes) || Boolean(emphasis);
  const closer = (): void => {
    if (emphasis) rest = rest.replace(/^\s*(?:\*\*|__)/, '');
  };
  const note = (): void => {
    rest = rest.replace(/^\s*\([^)]*\)/, ''); // "Verified (command -> result)"
  };
  const colon = (): void => {
    const c = /^\s*(?::|\s[-–—]\s)\s*/.exec(rest);
    if (c) {
      delimited = true;
      rest = rest.slice(c[0].length);
    }
  };
  closer();
  note();
  closer();
  colon();
  closer();
  if (rest.trim() === '') delimited = true;
  if (!delimited) return null;
  const lower = name.toLowerCase().replace(/[_-]/g, ' ');
  return { key: lower === 'evidence' ? 'evidence' : REPORT_NAMES[lower]!, rest: rest.trim() };
}

function scanReport(text: string): { lines: string[]; found: FoundSection[] } {
  const lines = text.split(/\r?\n/);
  const heads: { key: ScanKey; at: number; rest: string }[] = [];
  lines.forEach((line, i) => {
    const h = headingOf(line);
    if (h) heads.push({ key: h.key, at: i, rest: h.rest });
  });
  const found = heads.map((h, i) => {
    const end = i + 1 < heads.length ? heads[i + 1]!.at : lines.length;
    return { key: h.key, start: h.at, end, content: [h.rest, ...lines.slice(h.at + 1, end)].join('\n').trim() };
  });
  return { lines, found };
}

/** The five sections of a typed report. A missing heading is null; a heading with nothing under it is "". The first occurrence of a heading wins. */
export function parseReport(text: string): ReportSections {
  const out: ReportSections = { done: null, verified: null, files: null, open: null, forSiblings: null };
  for (const s of scanReport(text).found) if (s.key !== 'evidence' && out[s.key] === null) out[s.key] = s.content;
  return out;
}

/** The content of the first "Evidence:" block of a report, or null when there is none (setting doneEvidence). */
export function parseEvidence(text: string): string | null {
  return scanReport(text).found.find((s) => s.key === 'evidence')?.content ?? null;
}

const normalize = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const MARKER = /^\s*(?:[-*•]\s*)?(?:\d+\s*[.):\]-]|#\d+|\[\d+\]|(?:bullet|item|done|point)\s*#?\d+\s*[:.)-]?)/i;

/** The lines of an Evidence block as entries: a line that is not indented, or that starts with a bullet or number, begins one; indented lines continue the one before. */
function evidenceEntries(block: string): string[] {
  const out: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.trim() === '') continue;
    const continuation = /^(?:\s{2,}|\t)/.test(line) && !/^\s*(?:[-*•]|\d+\s*[.):])/.test(line);
    if (continuation && out.length > 0) out[out.length - 1] += ` ${line.trim()}`;
    else out.push(line.trim());
  }
  return out;
}

/**
 * Setting doneEvidence: the 1-based numbers of the `done` bullets that have no evidence line. An entry covers a bullet when it starts with
 * the bullet's number ("2.", "2)", "#2", "bullet 2:") or quotes the start of the bullet's text, and says something more than that:
 * at least five letters or digits beyond the label (what was run and seen). No Evidence block at all: every bullet is missing.
 */
export function missingEvidence(evidence: string | null, bullets: readonly string[]): number[] {
  const entries = evidence === null ? [] : evidenceEntries(evidence);
  const missing: number[] = [];
  bullets.forEach((bullet, i) => {
    const n = i + 1;
    const key = normalize(bullet).slice(0, 40).trim();
    const covered = entries.some((entry) => {
      const m = MARKER.exec(entry);
      if (m) return Number(/\d+/.exec(m[0])![0]) === n && normalize(entry.slice(m[0].length)).length >= 5;
      const flat = normalize(entry);
      if (key === '' || !flat.includes(key)) return false;
      return normalize(flat.replace(normalize(bullet), ' ').replace(key, ' ')).length >= 5;
    });
    if (!covered) missing.push(n);
  });
  return missing;
}

const NOTHING = /^(none|n\/a|nothing|no|-|—|\.)\.?$/i;
/** True when a Verified section is missing, empty or "none". */
export const verifiedIsEmpty = (verified: string | null): boolean => verified === null || verified.trim() === '' || NOTHING.test(verified.trim());

/** The paths in a Files section: bullets, commas or lines; a note after the path ("a.js (new)", "a.js - the parser") is dropped; "none" gives []. */
export function parseFilesList(section: string | null): string[] {
  if (section === null) return [];
  const out: string[] = [];
  for (const piece of section.split(/[\n,;]/)) {
    const cleaned = piece.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').replace(/[`*_]/g, '').trim();
    const token = cleaned.split(/\s+/)[0]?.replace(/[.,;:]+$/, '') ?? '';
    if (token === '' || NOTHING.test(token) || !/[.\/\\]/.test(token)) continue;
    if (!out.includes(token)) out.push(token);
  }
  return out;
}

/**
 * Claimed paths that do not exist on disk in the worker's work folder (workers write through Bash heredocs as often as through
 * Write, so the tool events prove nothing). A relative claim is resolved against `workDir`; a path that resolves outside it is not checked.
 */
export function claimedNotOnDisk(claimed: readonly string[], workDir: string, exists: (p: string) => boolean = fs.existsSync): string[] {
  const root = path.resolve(workDir);
  return claimed.filter((c) => {
    const full = path.resolve(root, c);
    const rel = path.relative(root, full);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return false;
    return !exists(full);
  });
}

/** "claimed but not written: a.js, b.js", or null when every claim matches. */
export const claimedNotWrittenNote = (missing: readonly string[]): string | null => (missing.length > 0 ? `claimed but not written: ${missing.join(', ')}` : null);

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
/** The path a Write/Edit tool call writes, or null for any other call. */
export function writtenPath(toolName: string, input: Record<string, unknown>): string | null {
  if (!WRITE_TOOLS.has(toolName)) return null;
  const p = input.file_path ?? input.notebook_path ?? input.path;
  return typeof p === 'string' && p !== '' ? p : null;
}

/** The report with its "For siblings" section moved to the top as one "For siblings: ..." paragraph (unchanged when that section is missing, empty or "none"). */
export function siblingsFirst(text: string): string {
  const { lines, found } = scanReport(text);
  const sib = found.find((s) => s.key === 'forSiblings');
  if (!sib || sib.content === '' || NOTHING.test(sib.content)) return text;
  const rest = [...lines.slice(0, sib.start), ...lines.slice(sib.end)].join('\n').replace(/^\s+/, '');
  return `For siblings: ${sib.content}\n${rest}`.trimEnd();
}

/** What `spawn` carries besides name, task, model and maxTurns. */
export interface SpawnFields {
  brief: BriefFields;
  /** Board item ids (setting boardAuto). */
  items: string[];
  kind: SpawnKind;
}

const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const cleanList = (v: string[], max: number): string[] => v.map((x) => oneLine(x).slice(0, max)).filter((x) => x !== '');
const unsafePath = (p: string): boolean => /^([a-z]:|[\\/])/i.test(p) || p.split(/[\\/]/).includes('..');

/**
 * The structured fields of a `spawn` call. `strict` (setting briefSchema on): a malformed field is an error with a short text the
 * parent sees. Not strict: malformed fields are dropped, so the old behaviour (task only) is unchanged.
 */
export function parseSpawnFields(input: Record<string, unknown>, strict: boolean): { ok: true; fields: SpawnFields } | { ok: false; error: string } {
  const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
  const brief: BriefFields = {};
  const text = (key: 'goal' | 'given' | 'check', max: number): string | null => {
    const v = input[key];
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string') return strict ? `${key} must be a string` : null;
    const t = key === 'check' ? oneLine(v).slice(0, max) : v.trim().slice(0, max);
    if (key === 'check') brief.check = t;
    else brief[key] = t;
    return null;
  };
  for (const [key, max] of [['goal', 600], ['given', 3000], ['check', 400]] as const) {
    const err = text(key, max);
    if (err) return fail(`error: ${err}`);
  }
  if (input.owns !== undefined && input.owns !== null) {
    if (!isStringList(input.owns)) {
      if (strict) return fail('error: owns must be a list of relative paths');
    } else {
      const owns = cleanList(input.owns, 200).slice(0, 30);
      const bad = owns.find(unsafePath);
      if (bad && strict) return fail(`error: owns must be relative paths inside the work folder (${bad})`);
      if (!bad && owns.length > 0) brief.owns = owns;
    }
  }
  if (input.done !== undefined && input.done !== null) {
    // The schema asks for 2-6 bullets; one is accepted too (a reviewer's "list the bugs or say none" is one bullet, and the refusal cost a
    // whole orchestrator turn in every cycle-3 fixit run), as are up to eight. Only a non-list, an empty list or more than eight is refused.
    if (!isStringList(input.done)) {
      if (strict) return fail('error: done must be a list of 1 to 8 acceptance bullets');
    } else {
      const done = cleanList(input.done, 300);
      if (done.length < 1 || done.length > 8) {
        if (strict) return fail('error: done must be a list of 1 to 8 acceptance bullets');
      } else brief.done = done;
    }
  }
  let items: string[] = [];
  if (input.items !== undefined && input.items !== null) {
    if (!isStringList(input.items)) {
      if (strict) return fail('error: items must be a list of board item ids');
    } else items = cleanList(input.items, 20).slice(0, 20);
  }
  let kind: SpawnKind = 'build';
  if (input.kind !== undefined && input.kind !== null && input.kind !== '') {
    const k = SPAWN_KINDS.find((x) => x === input.kind);
    if (k) kind = k;
    else if (strict) return fail(`error: kind must be one of ${SPAWN_KINDS.join(', ')}`);
  }
  return { ok: true, fields: { brief, items, kind } };
}
