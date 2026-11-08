/**
 * CSV helpers for the `team-shared` scenario: the browser check imports a fixture file and reads back what the app exports, so the
 * export text has to be parsed without assuming the app's column order, quoting style or line endings. Pure, tested.
 */

/** Parses CSV text (RFC 4180 style: quoted cells with "" escapes, CRLF or LF, an optional BOM). Blank lines are dropped. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let started = false;
  const endCell = (): void => {
    row.push(cell);
    cell = '';
  };
  const endRow = (): void => {
    endCell();
    if (row.length > 1 || (row[0] ?? '').trim() !== '') rows.push(row);
    row = [];
    started = false;
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === '') {
      quoted = true;
      started = true;
    } else if (ch === ',') {
      endCell();
      started = true;
    } else if (ch === '\r') {
      if (src[i + 1] === '\n') i++;
      endRow();
    } else if (ch === '\n') endRow();
    else {
      cell += ch;
      started = true;
    }
  }
  if (started || cell !== '' || row.length > 0) endRow();
  return rows;
}

const norm = (s: string): string => s.trim().toLowerCase();

/** The record (row) of a CSV that holds the title: a cell equal to it, else a cell containing it. The header row is never a match. */
export function recordFor(rows: readonly string[][], title: string): string[] | undefined {
  const body = rows.slice(1);
  const t = norm(title);
  return body.find((r) => r.some((c) => norm(c) === t)) ?? body.find((r) => r.some((c) => norm(c).includes(t)));
}

/** Tags in one cell: split on semicolons, commas, pipes; a leading # is dropped. */
export const tagsIn = (cell: string): string[] =>
  cell
    .split(/[;,|]/)
    .map((t) => norm(t).replace(/^#/, ''))
    .filter(Boolean);

export interface RoundTripExpectation {
  title: string;
  tag: string;
}

export interface RoundTripResult {
  /** Titles with no record in the CSV. */
  missing: string[];
  /** Titles whose record does not carry the expected tag in any other cell. */
  untagged: string[];
  /** Data rows (without the header). */
  records: number;
}

/** Whether `text`, an export, has a record for every expected note and each record carries that note's tag. */
export function checkRoundTrip(text: string, expected: readonly RoundTripExpectation[]): RoundTripResult {
  const rows = parseCsv(text);
  const missing: string[] = [];
  const untagged: string[] = [];
  for (const e of expected) {
    const rec = recordFor(rows, e.title);
    if (!rec) {
      missing.push(e.title);
      continue;
    }
    const others = rec.filter((c) => !norm(c).includes(norm(e.title)));
    if (!others.some((c) => tagsIn(c).includes(norm(e.tag)))) untagged.push(e.title);
  }
  return { missing, untagged, records: Math.max(0, rows.length - 1) };
}

/** Serialises rows as CSV (quotes only where needed), the way the scenario's fixture file is written. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  const cell = (c: string): string => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return rows.map((r) => r.map(cell).join(',')).join('\n') + '\n';
}
