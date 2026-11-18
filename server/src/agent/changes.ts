import path from 'node:path';
import {
  MAX_DIFF_LINES,
  MAX_PAGE_CHECKS,
  MAX_REPORT_FILES,
  type ChangedFile,
  type DiffLine,
  type DiffPart,
  type FileDiffResponse,
  type FileEdit,
  type FileTool,
  type ReportFile,
  type TranscriptItem,
} from '@console/shared';

/**
 * What the agents changed, read from their transcripts: the successful Write / Edit / MultiEdit / NotebookEdit calls (contract:
 * shared/src/changes.ts). Pure: no I/O, the platform is a parameter so Windows paths are testable anywhere.
 */

export const EDIT_TOOLS: ReadonlySet<string> = new Set<FileTool>(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** One successful edit call as the transcript has it. */
export interface RawEdit {
  agentId: string;
  agentName: string;
  at: string;
  tool: FileTool;
  /** Absolute and normalized (see absPath). */
  path: string;
  created: boolean;
  /** old: null for a Write / NotebookEdit (whole content), a string for an Edit. */
  pieces: Array<{ old: string | null; new: string }>;
}

/** Above this many cells (old middle lines × new middle lines) the LCS is skipped: every old line removed, every new one added. */
const LCS_CAP = 400_000;
/** Unchanged lines kept before and after each changed run. */
const CONTEXT = 3;
/** The line between the diffs of two pieces of one call. */
const PIECE_GAP: DiffLine = { t: ' ', text: '···' };

const pathOf = (platform: NodeJS.Platform) => (platform === 'win32' ? path.win32 : path.posix);

/** Lines of a text: split on \n, one trailing \r dropped per line, a final newline adds no empty line, '' has none. */
function linesOf(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (text.endsWith('\n')) lines.pop();
  return lines.map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
}

/** The middle of a diff: a plain LCS, '-' before '+' where they diverge. */
function lcsDiff(a: string[], b: string[]): DiffLine[] {
  if (a.length * b.length > LCS_CAP) return [...a.map((text): DiffLine => ({ t: '-', text })), ...b.map((text): DiffLine => ({ t: '+', text }))];
  const n = a.length;
  const m = b.length;
  const w = m + 1;
  // table[i][j]: LCS length of a[i..] and b[j..]
  const table = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * w + j] = a[i] === b[j] ? table[(i + 1) * w + j + 1]! + 1 : Math.max(table[(i + 1) * w + j]!, table[i * w + j + 1]!);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ t: ' ', text: a[i]! });
      i++;
      j++;
    } else if (table[(i + 1) * w + j]! >= table[i * w + j + 1]!) {
      out.push({ t: '-', text: a[i]! });
      i++;
    } else {
      out.push({ t: '+', text: b[j]! });
      j++;
    }
  }
  for (; i < n; i++) out.push({ t: '-', text: a[i]! });
  for (; j < m; j++) out.push({ t: '+', text: b[j]! });
  return out;
}

/** A line diff with at most CONTEXT unchanged lines before and after each changed run (no hunk headers). */
export function lineDiff(oldText: string, newText: string): DiffLine[] {
  const a = linesOf(oldText);
  const b = linesOf(newText);
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const full: DiffLine[] = [
    ...a.slice(0, pre).map((text): DiffLine => ({ t: ' ', text })),
    ...lcsDiff(a.slice(pre, a.length - suf), b.slice(pre, b.length - suf)),
    ...a.slice(a.length - suf).map((text): DiffLine => ({ t: ' ', text })),
  ];
  // distance of each line to the nearest changed line, from both sides
  const dist = new Array<number>(full.length).fill(Infinity);
  let last = -Infinity;
  for (let k = 0; k < full.length; k++) {
    if (full[k]!.t !== ' ') last = k;
    dist[k] = k - last;
  }
  last = Infinity;
  for (let k = full.length - 1; k >= 0; k--) {
    if (full[k]!.t !== ' ') last = k;
    dist[k] = Math.min(dist[k]!, last - k);
  }
  return full.filter((l, k) => l.t !== ' ' || dist[k]! <= CONTEXT);
}

/** `filePath` resolved against `cwd` and normalized; on win32 forward slashes are accepted and the drive letter is upper-case. */
export function absPath(filePath: string, cwd: string, platform: NodeJS.Platform = process.platform): string {
  const p = pathOf(platform);
  const abs = p.normalize(p.resolve(cwd, filePath));
  return platform === 'win32' && /^[a-z]:/.test(abs) ? abs[0]!.toUpperCase() + abs.slice(1) : abs;
}

/** The identity of a file: `absPath` output, lower-cased on win32 (case-insensitive file system). */
export function fileKey(abs: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? abs.toLowerCase() : abs;
}

/** `dir` as a prefix that only paths inside it start with: normalized, with a closing separator. */
function dirPrefix(dir: string, platform: NodeJS.Platform): string {
  const sep = pathOf(platform).sep;
  const abs = absPath(dir, dir, platform);
  return abs.endsWith(sep) ? abs : abs + sep;
}

const isInside = (abs: string, dir: string, platform: NodeJS.Platform): boolean => {
  const base = dirPrefix(dir, platform);
  return fileKey(abs, platform).startsWith(fileKey(base, platform)) && abs.length > base.length;
};

/** The path relative to the workspace with forward slashes when the file is inside it, else the absolute path with forward slashes. */
export function labelOf(abs: string, workspaceDir: string, platform: NodeJS.Platform = process.platform): string {
  const sep = pathOf(platform).sep;
  return (isInside(abs, workspaceDir, platform) ? abs.slice(dirPrefix(workspaceDir, platform).length) : abs).split(sep).join('/');
}

/**
 * A scratch file: in the system temp folder and outside the agent's work folder. Agents are told to put check scripts there (the
 * ownership guard allows exactly this, server/hooks/owns-guard-hook.mjs), so it is not a change to the project and is not listed.
 */
export function isScratch(abs: string, workDir: string, tmpDir: string, platform: NodeJS.Platform = process.platform): boolean {
  return isInside(abs, tmpDir, platform) && !isInside(abs, workDir, platform);
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The edit pieces of one call, or null when its input does not have them. */
function piecesOf(tool: FileTool, input: Record<string, unknown>): RawEdit['pieces'] | null {
  switch (tool) {
    case 'Write':
      return [{ old: null, new: String(input.content ?? '') }];
    case 'Edit':
      return [{ old: text(input.old_string), new: text(input.new_string) }];
    case 'MultiEdit': {
      if (!Array.isArray(input.edits)) return null;
      return input.edits.map((e: unknown) => {
        const o = (typeof e === 'object' && e !== null ? e : {}) as Record<string, unknown>;
        return { old: text(o.old_string), new: text(o.new_string) };
      });
    }
    case 'NotebookEdit':
      return [{ old: null, new: String(input.new_source ?? '') }];
  }
}

/** The successful top-level edit calls in an agent's transcript items, in order. A call with no ok result yet, or a failed one, is left out. */
export function editsOf(
  items: readonly TranscriptItem[],
  agent: { id: string; name: string; cwd: string },
  platform: NodeJS.Platform = process.platform,
): RawEdit[] {
  const results = new Map<string, { index: number; ok: boolean; preview: string }>();
  items.forEach((item, index) => {
    if (item.kind === 'tool_result' && !results.has(item.toolUseId)) results.set(item.toolUseId, { index, ok: item.ok, preview: item.preview });
  });
  const out: RawEdit[] = [];
  items.forEach((item, index) => {
    if (item.kind !== 'tool_call' || item.parentToolUseId || !EDIT_TOOLS.has(item.name)) return;
    const result = results.get(item.toolUseId);
    if (!result || result.index < index || !result.ok) return;
    const tool = item.name as FileTool;
    const input = item.input ?? {};
    const file = tool === 'NotebookEdit' ? input.notebook_path : input.file_path;
    if (typeof file !== 'string' || file === '') return;
    const pieces = piecesOf(tool, input);
    if (!pieces) return;
    out.push({
      agentId: agent.id,
      agentName: agent.name,
      at: item.startedAt || item.ts,
      tool,
      path: absPath(file, agent.cwd, platform),
      created: tool === 'Write' && /^file created/i.test(result.preview),
      pieces,
    });
  });
  return out;
}

/** Lines added and removed by one call. */
function countOf(e: RawEdit): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const p of e.pieces) {
    if (p.old === null) {
      added += linesOf(p.new).length;
      continue;
    }
    for (const l of lineDiff(p.old, p.new)) {
      if (l.t === '+') added++;
      else if (l.t === '-') removed++;
    }
  }
  return { added, removed };
}

function fileEditOf(e: RawEdit): FileEdit {
  return { agentId: e.agentId, agentName: e.agentName, at: e.at, tool: e.tool, created: e.created, ...countOf(e) };
}

/** Edits grouped by file, each group oldest first (stable for equal times). */
function groups(edits: readonly RawEdit[], platform: NodeJS.Platform): Map<string, RawEdit[]> {
  const sorted = edits.map((e, i) => ({ e, i })).sort((x, y) => (x.e.at < y.e.at ? -1 : x.e.at > y.e.at ? 1 : x.i - y.i));
  const out = new Map<string, RawEdit[]>();
  for (const { e } of sorted) {
    const key = fileKey(e.path, platform);
    const list = out.get(key);
    if (list) list.push(e);
    else out.set(key, [e]);
  }
  return out;
}

/** One entry per file, newest change first. */
export function changedFiles(edits: readonly RawEdit[], workspaceDir: string, platform: NodeJS.Platform = process.platform): ChangedFile[] {
  // the first spelling seen, in the order the edits were given
  const spelling = new Map<string, string>();
  for (const e of edits) if (!spelling.has(fileKey(e.path, platform))) spelling.set(fileKey(e.path, platform), e.path);
  const files: ChangedFile[] = [];
  for (const [key, list] of groups(edits, platform)) {
    const fileEdits = list.map(fileEditOf);
    const p = spelling.get(key)!;
    files.push({
      path: p,
      label: labelOf(p, workspaceDir, platform),
      created: fileEdits[0]!.created,
      added: fileEdits.reduce((s, f) => s + f.added, 0),
      removed: fileEdits.reduce((s, f) => s + f.removed, 0),
      edits: fileEdits,
      lastAt: fileEdits.reduce((m, f) => (f.at > m ? f.at : m), fileEdits[0]!.at),
    });
  }
  return files.sort((x, y) => (x.lastAt < y.lastAt ? 1 : x.lastAt > y.lastAt ? -1 : 0));
}

/** Every change to one file as lines, oldest first. An unknown path has no parts. */
export function diffOf(edits: readonly RawEdit[], filePath: string, workspaceDir: string, platform: NodeJS.Platform = process.platform): FileDiffResponse {
  const wanted = absPath(filePath, workspaceDir, platform);
  const key = fileKey(wanted, platform);
  const p = edits.find((e) => fileKey(e.path, platform) === key)?.path ?? wanted;
  const list = groups(edits, platform).get(key) ?? [];
  const parts: DiffPart[] = list.map((e) => {
    const lines: DiffLine[] = [];
    e.pieces.forEach((piece, i) => {
      if (i > 0) lines.push(PIECE_GAP);
      if (piece.old === null) for (const t of linesOf(piece.new)) lines.push({ t: '+', text: t });
      else lines.push(...lineDiff(piece.old, piece.new));
    });
    const cut = Math.max(0, lines.length - MAX_DIFF_LINES);
    return { ...fileEditOf(e), lines: cut > 0 ? lines.slice(0, MAX_DIFF_LINES) : lines, cut };
  });
  return { path: p, label: labelOf(p, workspaceDir, platform), parts };
}

/** The finish card's list: the newest MAX_REPORT_FILES files, and how many there are in all. */
export function reportFiles(files: readonly ChangedFile[]): { files: ReportFile[]; filesTotal: number } {
  return {
    files: files.slice(0, MAX_REPORT_FILES).map((f) => ({
      path: f.path,
      label: f.label,
      created: f.created,
      added: f.added,
      removed: f.removed,
      by: [...new Set(f.edits.map((e) => e.agentName))],
    })),
    filesTotal: files.length,
  };
}

/** The changed pages (.html / .htm) the console opens at deliver: the newest MAX_PAGE_CHECKS, and how many more there are. */
export function pagesToCheck(files: readonly ChangedFile[]): { pages: ChangedFile[]; notChecked: number } {
  const all = files.filter((f) => /\.html?$/i.test(f.label));
  return { pages: all.slice(0, MAX_PAGE_CHECKS), notChecked: Math.max(0, all.length - MAX_PAGE_CHECKS) };
}
