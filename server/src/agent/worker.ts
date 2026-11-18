import os from 'node:os';
import path from 'node:path';
import { MAX_RESULT_CHARS, RESULT_PREFIX, neutralizeAgentText } from '@console/shared';
import { clip, oneLine } from '../text.js';

/**
 * Pure helpers for workers, the spawned agents: names, sprites, the prompt note, the report parser, and the text of the messages that
 * carry a worker's result (or failure) to its parent. Nothing here touches the manager, the store or a process.
 */

/** Longest worker name. Names go inside "[result from <name>]", so they are one line without brackets. */
export const MAX_WORKER_NAME = 40;
/** Longest outcome kept on the worker's Completed card. */
export const MAX_REPORT_OUTCOME = 600;
/** Longest failure reason in "[result from <name>] failed: <reason>". */
export const MAX_FAILURE_REASON = 200;

const BRACKETS = /[[\]]/g;
/** Zero-width and bidi control characters. */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g;

/** A name that is safe inside the console's own brackets: one line, no brackets, not too long. Empty input becomes "worker". */
export function cleanWorkerName(raw: string): string {
  const name = clip(oneLine(raw).replace(BRACKETS, '').replace(INVISIBLE, '').trim(), MAX_WORKER_NAME).trim();
  return name === '' ? 'worker' : name;
}

/** The first of "name", "name-2", "name-3", ... that `taken` does not report as used. */
export function uniqueWorkerName(raw: string, taken: (name: string) => boolean): string {
  const base = cleanWorkerName(raw);
  if (!taken(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, MAX_WORKER_NAME - suffix.length)}${suffix}`;
    if (!taken(candidate)) return candidate;
  }
}

/**
 * Sprites are picked automatically: the first one that neither the parent nor a sibling uses, skipping the ones that read as
 * "lead" or "reviewer" (those mean something on the graph). When every sprite is used it cycles by sibling count.
 */
export function pickWorkerSprite(all: readonly string[], parentSprite: string, siblingSprites: readonly string[]): string {
  const reserved = new Set(['wizard', 'sage', 'paladin']);
  const pool = all.filter((s) => !reserved.has(s));
  const usable = pool.length > 0 ? pool : [...all];
  const used = new Set([parentSprite, ...siblingSprites]);
  const free = usable.find((s) => !used.has(s));
  return free ?? usable[siblingSprites.length % usable.length] ?? 'knight';
}

/** Where agents put files that are not part of the project (a check script, captured output): the system temp folder, with forward slashes. The write guard and the ownership guard both let it through. */
export const SCRATCH_DIR = os.tmpdir().split('\\').join('/');

/** Files go through Write/Edit, never a Bash heredoc: a long heredoc fails and the file has to be written again. */
export const WRITE_HINT = 'Create and change files with the Write and Edit tools, one file per call, never through a Bash heredoc, echo or cat. ';

/** The page check helper, so a worker does not hunt for a browser or write test scripts. `helperPath` is shown with forward slashes. */
export const CHECK_HINT = (helperPath: string): string =>
  `To check a web page, run \`node "${helperPath.split('\\').join('/')}" <file.html>\`: it loads the page in a headless browser and prints console and page errors. ` +
  `For clicks and typing add \`--script <file>\`, a file you write in ${SCRATCH_DIR} (not in the project) as \`export default async (page) => { ... }\` using the Playwright page and returning what you saw; ` +
  'add `--viewport 375x700` for a phone-sized screen. ' +
  'Do not install anything, look for a browser or write your own browser launcher. ';

/** The report: three short headings, which the console parses (parseReport). */
export const BRIEF_REPORT_ASK =
  'Then end with a short report under exactly these headings, one to three lines each: Done; Verified (each command, then its result); Open (what is left, or none). ';

/**
 * The system prompt note of a worker: short and Claude-like. It replaces the console protocol note, because a worker's only console
 * tools are `request` and `board`: the last sentence is the whole guidance for `request`. `own` is a role prompt the user typed for it
 * (normally empty); `helperPath` is the absolute path of the page check helper.
 */
export function workerPrompt(own: string, parentName: string | null, helperPath: string): string {
  const boss = parentName ?? 'its parent';
  const note =
    `You are a worker for ${boss}. Do the task below completely: build it, test it yourself, fix what fails. ` +
    WRITE_HINT +
    CHECK_HINT(helperPath) +
    BRIEF_REPORT_ASK +
    `That reply goes to ${boss}, who may send follow-ups; treat each as more work on the same task. ` +
    'You cannot message other workers: put what another worker must know in your report under Open. Ask your parent with `request` only when you cannot proceed.';
  return own.trim() === '' ? note : `${own.trim()}\n\n${note}`;
}

/** Escapes a forged "[result from" at the start of any line (the console's other prefixes are handled by neutralizeAgentText). */
export function neutralizeResultText(text: string): string {
  return neutralizeAgentText(text).replace(/^([ \t]*)(\[result from)/gim, (_m, indent: string, prefix: string) => `${indent}\\${prefix}`);
}

/** What a report longer than MAX_RESULT_CHARS keeps of its start and of its end (the end holds what is still open). */
export const RESULT_HEAD_CHARS = 5000;
export const RESULT_TAIL_CHARS = 2500;

/**
 * The result text as the parent will read it. A report longer than `max` keeps its first RESULT_HEAD_CHARS and last RESULT_TAIL_CHARS
 * characters around a short note (the full text stays in the worker's chat).
 */
export function capResult(text: string, name: string, max: number = MAX_RESULT_CHARS): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const cut = t.length - RESULT_HEAD_CHARS - RESULT_TAIL_CHARS;
  return `${t.slice(0, RESULT_HEAD_CHARS)}\n[cut: ${cut} characters, see ${name}'s chat]\n${t.slice(t.length - RESULT_TAIL_CHARS)}`;
}

/** Tokens as "82k" / "23.4k" / "0.6k": one decimal at most, no trailing ".0". */
export function formatK(tokens: number): string {
  return `${Math.round(Math.max(0, tokens) / 100) / 10}k`;
}

/** What a worker's result footer says about its usage. */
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

/** "[result from <name>]\n<final text>\n(<name>: ...)": what the parent receives when a worker is done. The footer is left out when `usage` is. */
export function formatResultMessage(name: string, text: string, usage?: WorkerUsage): string {
  const body = capResult(neutralizeResultText(text), name);
  const footer = usage ? `\n${formatUsageFooter(name, usage)}` : '';
  return `${RESULT_PREFIX}${name}]\n${body === '' ? '(no output)' : body}${footer}`;
}

/** One worker as the `team` tool lists it. */
export interface TeamEntry {
  name: string;
  /**
   * working: on its task or a follow-up; queued: its task waits (a worker slot, a usage limit); paused: the user paused it or the team;
   * interrupted: its turn was cut short and the console continues it; asking: waits for the parent's answer to its question;
   * reported: delivered its result and owes none; idle: never given a task; failed: errored or stopped by the user without reporting;
   * retired: on the shelf.
   */
  state: 'working' | 'queued' | 'paused' | 'interrupted' | 'asking' | 'reported' | 'idle' | 'failed' | 'retired';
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
export const ROSTER_IDLE_HINT = 'Idle workers take more work by message.';

const minutes = (seconds: number): string => (seconds < 60 ? '<1m' : `${Math.floor(seconds / 60)}m`);

function rosterPart(e: TeamEntry): string {
  if (e.state === 'working') return `${e.name} working${e.seconds === null ? '' : ` ${minutes(e.seconds)}`}`;
  if (e.state === 'reported') return `${e.name} reported${e.sinceReport == null ? '' : `, idle ${minutes(e.sinceReport)}`}`;
  return `${e.name} ${e.state}`;
}

/**
 * The one-line roster an orchestrator sees after each worker report, spawn reply and deliver refusal:
 * "team: logic reported, idle 2m · ui working 3m · readme retired". At most ROSTER_MAX workers
 * (live ones first), then "(+N)". The idle hint follows only when a worker is reported and idle. Empty string for no workers.
 */
export function formatRoster(entries: readonly TeamEntry[]): string {
  if (entries.length === 0) return '';
  const ordered = [...entries.filter((e) => e.state !== 'retired'), ...entries.filter((e) => e.state === 'retired')];
  const more = ordered.length > ROSTER_MAX ? ` (+${ordered.length - ROSTER_MAX})` : '';
  const hint = entries.some((e) => e.state === 'reported') ? ` ${ROSTER_IDLE_HINT}` : '';
  return `team: ${ordered.slice(0, ROSTER_MAX).map(rosterPart).join(' · ')}${more}${hint}`;
}

/** What the `team` tool says about a member that has never been given a task. */
export const IDLE_MEMBER_NOTE = 'idle (no task yet: message it to give it work)';

/**
 * The `team` tool's reply: one line per worker ("scout: working, 0 reports, 12.5k tokens, 41s"; a member with no task yet:
 * "designer: idle (no task yet: message it to give it work)"), or a short note when there are none.
 */
export function formatTeam(entries: readonly TeamEntry[]): string {
  if (entries.length === 0) return 'no workers';
  return entries
    .map((e) =>
      e.state === 'idle'
        ? `${e.name}: ${IDLE_MEMBER_NOTE}`
        : `${e.name}: ${e.state}, ${e.reports} report${e.reports === 1 ? '' : 's'}, ${formatK(e.tokens)} tokens${e.seconds === null ? '' : `, ${e.seconds}s`}`,
    )
    .join('\n');
}

/** "[result from <name>] failed: <reason>": the parent's notice that the worker could not finish. */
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

// ---- the worker's files and the report it ends with ----

/** The structured field of `spawn`: the files the worker owns (required; empty when it writes no files). */
export interface BriefFields {
  owns: string[];
}

/** The three headings of a report, in the order the worker writes them. */
export type ReportKey = 'done' | 'verified' | 'open';
export type ReportSections = Record<ReportKey, string | null>;

const HEADING = /^\s*(#{1,6}\s*)?(?:[-*]\s+)?(\*\*|__)?(done|verified|open)\b(.*)$/i;

/** One line as a heading: the key and the text after it on the same line, or null. A bare word at the start of a sentence ("Done building it") is not a heading. */
function headingOf(line: string): { key: ReportKey; rest: string } | null {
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
  return { key: name.toLowerCase() as ReportKey, rest: rest.trim() };
}

/** The three sections of a report. A missing heading is null; a heading with nothing under it is "". The first occurrence of a heading wins. */
export function parseReport(text: string): ReportSections {
  const lines = text.split(/\r?\n/);
  const heads: { key: ReportKey; at: number; rest: string }[] = [];
  lines.forEach((line, i) => {
    const h = headingOf(line);
    if (h) heads.push({ key: h.key, at: i, rest: h.rest });
  });
  const out: ReportSections = { done: null, verified: null, open: null };
  heads.forEach((h, i) => {
    const end = i + 1 < heads.length ? heads[i + 1]!.at : lines.length;
    if (out[h.key] === null) out[h.key] = [h.rest, ...lines.slice(h.at + 1, end)].join('\n').trim();
  });
  return out;
}

const NOTHING = /^(none|n\/a|nothing|no|-|—|\.)\.?$/i;
/** True when a Verified section is missing, empty or "none". */
export const verifiedIsEmpty = (verified: string | null): boolean => verified === null || verified.trim() === '' || NOTHING.test(verified.trim());

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
/** The path a Write/Edit tool call writes, or null for any other call. */
export function writtenPath(toolName: string, input: Record<string, unknown>): string | null {
  if (!WRITE_TOOLS.has(toolName)) return null;
  const p = input.file_path ?? input.notebook_path ?? input.path;
  return typeof p === 'string' && p !== '' ? p : null;
}

/** What `spawn` carries besides name and task. */
export interface SpawnFields {
  brief: BriefFields;
  /** Board item ids: the worker becomes their owner. */
  items: string[];
}

const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const cleanList = (v: string[], max: number): string[] => v.map((x) => oneLine(x).slice(0, max)).filter((x) => x !== '');
/** The refusal of an `owns` list that is not a list of strings (`spawn`, `message`). */
export const OWNS_NOT_A_LIST = 'error: owns must be a list of paths';

/** `owns` entries as given (one line, at most 30 of 200 characters each), or null when the value is not a list of strings. */
export const cleanOwns = (v: unknown): string[] | null => (isStringList(v) ? cleanList(v, 200).slice(0, 30) : null);

/**
 * `owns` entries (each already one line, trimmed) as paths relative to `workDir`. An absolute path inside the folder (`C:/w/a.js`,
 * `C:\w\a.js`, on win32 also Git Bash `/c/w/a.js`; compared case-insensitively on win32) becomes the relative path with forward
 * slashes; a relative path is kept as it is. A path outside the folder, the folder itself, or any path with a `..` segment is an
 * error naming it. Duplicates (as the owns guard compares them) are dropped.
 */
export function normalizeOwns(
  paths: readonly string[],
  workDir: string,
  platform: NodeJS.Platform = process.platform,
): { ok: true; owns: string[] } | { ok: false; error: string } {
  const win = platform === 'win32';
  const p = win ? path.win32 : path.posix;
  const owns: string[] = [];
  const seen = new Set<string>();
  for (const raw of paths) {
    const bad = { ok: false as const, error: `error: owns must be paths inside the work folder (${raw})` };
    if (raw.split(/[\\/]/).includes('..')) return bad;
    let entry = raw;
    if (/^([a-z]:|[\\/])/i.test(raw)) {
      let abs = raw;
      if (win) {
        const bash = /^[\\/]([a-z])(?=[\\/]|$)/i.exec(raw);
        if (bash) abs = `${bash[1]}:${raw.slice(2) === '' ? '/' : raw.slice(2)}`;
        // A rooted path without a drive (`/etc/x`) is not inside a work folder on Windows.
        else if (!/^[a-z]:[\\/]/i.test(raw)) return bad;
      } else if (!raw.startsWith('/')) return bad;
      const rel = p.relative(p.resolve(workDir), p.resolve(abs));
      if (rel === '' || rel === '..' || rel.startsWith(`..${p.sep}`) || p.isAbsolute(rel)) return bad;
      // A trailing slash says "this folder": kept.
      entry = rel.split(p.sep).join('/') + (/[\\/]$/.test(raw) ? '/' : '');
    }
    const key = ownsKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    owns.push(entry);
  }
  return { ok: true, owns };
}

/**
 * The structured fields of a `spawn` call. A malformed field is an error with a short text the parent sees. `owns` is required;
 * `workDir` is the folder the worker will run in (absolute `owns` inside it become relative: normalizeOwns).
 */
export function parseSpawnFields(
  input: Record<string, unknown>,
  workDir: string,
  platform: NodeJS.Platform = process.platform,
): { ok: true; fields: SpawnFields } | { ok: false; error: string } {
  const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
  if (input.owns === undefined || input.owns === null) return fail('error: owns is required: the files the worker writes ([] when it writes none)');
  const cleaned = cleanOwns(input.owns);
  if (cleaned === null) return fail(OWNS_NOT_A_LIST);
  const normalized = normalizeOwns(cleaned, workDir, platform);
  if (!normalized.ok) return fail(normalized.error);
  const brief: BriefFields = { owns: normalized.owns };
  let items: string[] = [];
  if (input.items !== undefined && input.items !== null) {
    if (!isStringList(input.items)) return fail('error: items must be a list of board item ids');
    items = cleanList(input.items, 20).slice(0, 20);
  }
  return { ok: true, fields: { brief, items } };
}

/** An `owns` entry as the owns guard compares it: lower-case, forward slashes, no leading ./ or trailing /. */
export const ownsKey = (p: string): string => p.split('\\').join('/').replace(/^(\.\/)+/, '').replace(/\/+$/, '').toLowerCase();

/** True when two `owns` entries cover a common file: the same path, or one is a folder the other is inside. */
export function ownsOverlap(a: string, b: string): boolean {
  const x = ownsKey(a);
  const y = ownsKey(b);
  if (x === '' || y === '') return false;
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}

/** The first of `owns` that overlaps what a sibling owns, with that sibling's name; null when none does. */
export function ownsConflict(owns: readonly string[], siblings: ReadonlyArray<{ name: string; owns: readonly string[] }>): { path: string; owner: string } | null {
  for (const p of owns) {
    for (const s of siblings) if (s.owns.some((o) => ownsOverlap(p, o))) return { path: p, owner: s.name };
  }
  return null;
}
