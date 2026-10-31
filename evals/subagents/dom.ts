/**
 * Tolerant DOM helpers for the scenario interaction checks. The apps are written by agents, so nothing here assumes
 * ids or class names: controls are found by their accessible name, label, placeholder or visible text.
 */
import type { Locator, Page } from 'playwright-core';

export const bodyText = (page: Page): Promise<string> => page.evaluate(() => document.body.innerText);

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A visible button (or button-like control) whose name or text matches. Searches `scope` first when given. */
export async function findButton(page: Page, re: RegExp, scope?: Locator): Promise<Locator | null> {
  const roots: (Page | Locator)[] = scope ? [scope, page] : [page];
  for (const root of roots) {
    const byRole = root.getByRole('button', { name: re });
    if ((await byRole.count()) > 0) return byRole.first();
    const loose = root.locator('button, input[type=button], input[type=submit], [role=button], a').filter({ hasText: re });
    if ((await loose.count()) > 0) return loose.first();
  }
  return null;
}

/** The pattern that matches a money amount as an app would print it: "57.50" or "57.5", "22.00" or "22", not "157.50" or "22.5". */
export function amountRegex(value: number): RegExp {
  const [int = '0', dec = '00'] = value.toFixed(2).split('.');
  const lead = '(?<![\\d.,])';
  if (dec === '00') return new RegExp(`${lead}${int}(?:\\.0{1,2})?(?!\\d|\\.\\d)`);
  if (dec.endsWith('0')) return new RegExp(`${lead}${int}\\.${dec[0]}0?(?!\\d)`);
  return new RegExp(`${lead}${int}\\.${dec}(?!\\d)`);
}

/** Parses "24:59" to seconds. */
export function clockSeconds(text: string | undefined): number | null {
  const m = /\b(\d{1,2}):(\d{2})\b/.exec(text ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export async function readClock(page: Page): Promise<string | undefined> {
  return /\b\d{1,2}:\d{2}\b/.exec(await bodyText(page))?.[0];
}

/** Distinct #rrggbb codes in a text, lower-cased, in order. */
export function hexCodes(text: string): string[] {
  const all = (text.match(/#[0-9a-f]{6}\b/gi) ?? []).map((h) => h.toLowerCase());
  return [...new Set(all)];
}

export interface TipField {
  kind: 'bill' | 'tip' | 'people';
  index: number;
  tag: string;
  type: string;
}

const FIELD_HINTS: [TipField['kind'], RegExp][] = [
  ['people', /people|person|split|guest|diner|share|party|persons|headcount/],
  ['tip', /tip|gratuity|percent|%/],
  ['bill', /bill|amount|subtotal|total|price|cost|check|pay/],
];

/** Classifies a calculator's input fields by their label text; unmatched ones fall back to the order bill, tip, people. */
export function classifyFields(descs: { index: number; tag: string; type: string; desc: string }[]): TipField[] {
  const out = new Map<TipField['kind'], TipField>();
  const used = new Set<number>();
  for (const [kind, re] of FIELD_HINTS) {
    const hit = descs.find((d) => !used.has(d.index) && re.test(d.desc));
    if (hit) {
      out.set(kind, { kind, index: hit.index, tag: hit.tag, type: hit.type });
      used.add(hit.index);
    }
  }
  const rest = descs.filter((d) => !used.has(d.index));
  for (const kind of ['bill', 'tip', 'people'] as const) {
    if (out.has(kind)) continue;
    const next = rest.shift();
    if (next) out.set(kind, { kind, index: next.index, tag: next.tag, type: next.type });
  }
  return ['bill', 'tip', 'people'].map((k) => out.get(k as TipField['kind'])).filter((f): f is TipField => f !== undefined);
}
