/**
 * What the agents changed: the files they wrote or edited, read from the tool calls in their transcripts (Write, Edit, MultiEdit,
 * NotebookEdit that came back ok), and what the console saw when it opened the changed pages at `finish`.
 *
 * HTTP routes (reads, open like the transcript route they are derived from):
 * - GET /api/agents/:id/changes              → `AgentChangesResponse`: the agent's own changes and, for an agent with workers, its workers' too
 * - GET /api/agents/:id/changes/diff?path=   → `FileDiffResponse`: every change to one file, oldest first; `path` is `ChangedFile.path`
 *
 * A file changed by a shell command or a script does not appear: the console only sees the file tools (docs/ARCHITECTURE.md, guarantee 10).
 */

export type FileTool = 'Write' | 'Edit' | 'MultiEdit' | 'NotebookEdit';

/** One successful Write or Edit call. */
export interface FileEdit {
  agentId: string;
  /** The agent's name when the list was built (an agent that no longer exists keeps its last name). */
  agentName: string;
  /** ISO time of the tool call. */
  at: string;
  tool: FileTool;
  /** A Write that created the file. */
  created: boolean;
  /** Lines added and removed by this call. A Write that replaced an existing file counts every line as added. */
  added: number;
  removed: number;
}

export interface ChangedFile {
  /** Absolute path, normalized; the key for the diff route. */
  path: string;
  /** What the user reads: the path relative to the workspace folder with forward slashes, or the absolute path when it is outside. */
  label: string;
  /** The first change in the list created the file. */
  created: boolean;
  added: number;
  removed: number;
  /** Oldest first. */
  edits: FileEdit[];
  /** ISO time of the newest edit. */
  lastAt: string;
}

export interface AgentChangesResponse {
  /** Newest change first. */
  files: ChangedFile[];
}

export interface DiffLine {
  /** '+' added, '-' removed, ' ' unchanged context. */
  t: '+' | '-' | ' ';
  text: string;
}

/** One Write or Edit call as lines. An Edit shows its old and new text as a line diff; a Write shows the content it wrote. */
export interface DiffPart extends FileEdit {
  lines: DiffLine[];
  /** Lines left out after the cap (`MAX_DIFF_LINES` per part). */
  cut: number;
}

export interface FileDiffResponse {
  path: string;
  label: string;
  /** Oldest first. */
  parts: DiffPart[];
}

/** Most lines one part of a diff carries; the rest is counted in `cut`. */
export const MAX_DIFF_LINES = 400;

/** A file on the finish card: what this run changed, counted since the agent last finished. */
export interface ReportFile {
  path: string;
  label: string;
  created: boolean;
  added: number;
  removed: number;
  /** Names of the agents that changed it. */
  by: string[];
}

/** What the console saw when it opened one changed page itself at `finish` (server/hooks/console-check.mjs). */
export interface PageCheck {
  path: string;
  label: string;
  /** The page loaded with no console error and no page error. */
  ok: boolean;
  /** 'playwright': opened in a headless browser. 'syntax-only': no browser installed, scripts were only syntax-checked. 'none': could not be checked at all. */
  mode: 'playwright' | 'syntax-only' | 'none';
  /** The first few errors, each cut to one short line; empty when ok. */
  errors: string[];
  /** How many errors there were in all. */
  found: number;
}

/** Most pages the console opens at one `finish` (the newest changed ones); the rest is counted in `CompletionReport.pagesNotChecked`. */
export const MAX_PAGE_CHECKS = 5;
/** Most files the finish card lists (the newest changed ones); `CompletionReport.filesTotal` has the real count. */
export const MAX_REPORT_FILES = 40;
