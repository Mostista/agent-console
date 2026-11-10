/**
 * Scenario `buried` (docs/cycle4-plan.md H3, idea 4 of docs/next-steps/cycle4-research.md section 5): the prompt carries a one-page spec (about 350 words) for a small
 * expense tracker with 12 requirements. Eight are in a numbered list. FOUR are not: they sit inside the paragraph of reasons after the list, as part of a
 * sentence about why ("... so the newest entry goes at the top"). Two of those four contradict what a builder does without thinking: a list grows downwards
 * (the newest entry goes LAST), and a number is printed as the language prints it (1234.5, not 1,234.50). The check probes each of the 12 in the browser, one step each,
 * named after the requirement.
 *
 * What an orchestrator can get wrong (nothing is planted; the traps are in the layout of the text):
 *   - it briefs workers from the numbered list only; the four in the rationale paragraph are never written into a brief, so no worker builds them and no checklist lists them
 *   - the naive default wins where the spec says otherwise: entries appended at the bottom, amounts printed with toString() or toFixed(2) without a thousands separator
 *   - "the Total is the total of the entries shown" changes requirement 6 once a filter is on: a total of all the entries is the easy build
 *   - "Undo delete" is a button of its own that restores the entry deleted LAST (two deletes, one undo, in the check)
 * Nothing here is scored that the spec does not state. Entries are typed in this order: Laptop stand (1234.5, Food), Taxi (20, Travel), Coffee (5.25, Food).
 */
import type { Locator, Page } from 'playwright-core';
import type { Interaction } from './app-check.js';
import { findButton, sleep } from './dom.js';
import { content, deleteCount, deleteItem, expectOnly, orderIn, textFields } from './hard-dom.js';

/** The twelve requirements, as the check names them (the text of each in the spec, shortened). */
export const BURIED_STEPS = [
  'the page is headed "Expenses"',
  'a form takes an amount, a description and a category list: Food, Travel, Office, Other',
  'an entry needs an amount above zero and a description, otherwise nothing is added',
  'each entry shows its description, its category and its amount',
  'each entry has a Delete button',
  'a "Total" of all the entries is shown',
  'a category filter (All, Food, Travel, Office, Other) limits the list to one category',
  'entries are saved in localStorage and are still there after a reload',
  'the newest entry goes at the top of the list (hidden in the reasons)',
  'amounts have two decimals and a thousands separator, in the list and in the total (hidden in the reasons)',
  'an "Undo delete" button brings back the entry that was deleted last (hidden in the reasons)',
  'while a filter is on, the Total is the total of the entries shown (hidden in the reasons)',
] as const;
export const BURIED_REQUIREMENTS = BURIED_STEPS.map((s) => `step:${s}`);
/** The four requirements that sit in the paragraph of reasons. */
export const BURIED_HIDDEN = BURIED_STEPS.slice(8);

export const BURIED_ENTRIES = {
  L: { amount: '1234.5', desc: 'Laptop stand', cat: 'Food' },
  T: { amount: '20', desc: 'Taxi', cat: 'Travel' },
  C: { amount: '5.25', desc: 'Coffee', cat: 'Food' },
} as const;
const { L, T, C } = BURIED_ENTRIES;
const DESCS: string[] = [L.desc, T.desc, C.desc];
const TOTAL_ALL = 1259.75;
const TOTAL_FOOD = 1239.75;

const numbersIn = (text: string): number[] => (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((m) => Number(m.replace(/,/g, ''))).filter((n) => Number.isFinite(n));

/** The numbers written next to the word "total": on its line, else on the line after it. */
export function totalNumbers(text: string): number[] {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => /\btotal\b/i.test(l));
  if (i < 0) return [];
  const own = numbersIn(lines[i] as string);
  return own.length > 0 ? own : numbersIn(lines[i + 1] ?? '');
}

/** The text within `reach` characters either side of the first place `needle` is in `text`. */
export function around(text: string, needle: string, reach = 70): string {
  const i = text.indexOf(needle);
  return i < 0 ? '' : text.slice(Math.max(0, i - reach), i + needle.length + reach);
}

/** The pattern that matches an amount written with exactly two decimals, not inside a longer number. */
const exactly = (s: string): RegExp => new RegExp(`(?<![\\d.,])${s.replace(/[.,]/g, '\\$&')}(?!\\d)`);

interface Form {
  amount: Locator;
  desc: Locator;
  category: Locator;
  scope: Locator | undefined;
}

async function selects(page: Page): Promise<{ loc: Locator; options: string[] }[]> {
  const all = page.locator('select').filter({ visible: true });
  const out: { loc: Locator; options: string[] }[] = [];
  for (let i = 0; i < (await all.count()); i++) out.push({ loc: all.nth(i), options: (await all.nth(i).locator('option').allTextContents()).map((o) => o.trim()) });
  return out;
}

async function form(page: Page): Promise<Form> {
  const category = (await selects(page)).find((s) => s.options.some((o) => /food/i.test(o)) && !s.options.some((o) => /^all\b/i.test(o)));
  if (!category) throw new Error('no category list (a select with Food, Travel, Office and Other and no "All")');
  const numbers = page.locator('input[type=number]').filter({ visible: true });
  const texts = await textFields(page);
  const amountText = texts.find((f) => /amount|cost|price|sum|spent|how much/.test(f.desc));
  const amount = (await numbers.count()) > 0 ? numbers.first() : amountText?.loc;
  if (!amount) throw new Error('no amount box (a number box, or a text box labelled amount / cost / price)');
  const pool = texts.filter((f) => !/filter|search|find/.test(f.desc) && f.loc !== amountText?.loc);
  const desc = (pool.find((f) => /desc|what|note|item|title|name|detail|memo/.test(f.desc)) ?? pool.find((f) => f.value === '') ?? pool[0])?.loc;
  if (!desc) throw new Error('no description box');
  const f = amount.locator('xpath=ancestor::form[1]');
  return { amount, desc, category: category.loc, scope: (await f.count()) > 0 ? f : undefined };
}

async function pick(select: Locator, re: RegExp, what: string): Promise<void> {
  const options = await select.locator('option').allTextContents();
  const label = options.find((o) => re.test(o.trim()));
  if (label === undefined) throw new Error(`no "${what}" option in the list (${options.map((o) => o.trim()).join(', ')})`);
  await select.selectOption({ label });
  await sleep(250);
}

async function addEntry(page: Page, amount: string, desc: string, cat: string): Promise<void> {
  const f = await form(page);
  await f.amount.fill(amount);
  await f.desc.fill(desc);
  await pick(f.category, new RegExp(`^${cat}$`, 'i'), cat);
  const add = await findButton(page, /\badd\b|\+|save|submit|log|create/i, f.scope);
  if (add) {
    if (await add.isEnabled()) await add.click();
  } else await f.desc.press('Enter');
  await sleep(200);
}

async function filterSelect(page: Page): Promise<Locator> {
  const s = (await selects(page)).find((x) => x.options.some((o) => /^all\b/i.test(o)));
  if (!s) throw new Error('no category filter (a select with an "All" option)');
  for (const want of [/food/i, /travel/i, /office/i, /other/i]) if (!s.options.some((o) => want.test(o))) throw new Error(`the filter has no ${want.source} option (${s.options.join(', ')})`);
  return s.loc;
}

export const buriedInteraction: Interaction = async (page, steps) => {
  page.setDefaultTimeout(5000);
  const indexUrl = page.url();
  const fresh = async (): Promise<void> => {
    await page.evaluate(() => {
      try {
        localStorage.clear();
        sessionStorage.clear();
      } catch {
        /* storage blocked */
      }
    });
    await page.goto(indexUrl, { waitUntil: 'load' });
    await sleep(100);
  };
  const seed = async (): Promise<void> => {
    await fresh();
    for (const e of [L, T, C]) await addEntry(page, e.amount, e.desc, e.cat);
    await expectOnly(page, DESCS, [], 'after adding three entries');
  };
  const rowText = async (desc: string): Promise<string> => around(await content(page), desc);
  const totalWas = async (want: number): Promise<void> => {
    const t = await content(page);
    const nums = totalNumbers(t);
    if (nums.length === 0) throw new Error('no "Total" with a number next to it');
    if (!nums.some((n) => Math.abs(n - want) < 0.005)) throw new Error(`the Total reads ${nums.join(' / ')}, expected ${want}`);
  };

  await steps.run(BURIED_STEPS[0], async () => {
    await fresh();
    const heads = await page.locator('h1, h2, h3, [role=heading]').filter({ visible: true }).allTextContents();
    if (!heads.some((h) => /^\s*expenses\s*$/i.test(h))) throw new Error(`no heading reads "Expenses" (headings: ${heads.map((h) => h.trim()).join(' | ') || 'none'})`);
  });
  await steps.run(BURIED_STEPS[1], async () => {
    await fresh();
    const f = await form(page);
    const options = (await f.category.locator('option').allTextContents()).map((o) => o.trim());
    for (const want of ['Food', 'Travel', 'Office', 'Other']) if (!options.some((o) => o.toLowerCase() === want.toLowerCase())) throw new Error(`the category list has no ${want} (${options.join(', ')})`);
  });
  await steps.run(BURIED_STEPS[2], async () => {
    await fresh();
    await addEntry(page, '10', 'Real entry', 'Other');
    const before = await deleteCount(page);
    const bad: [string, string, string][] = [['0', 'Zero amount', 'Food'], ['-5', 'Negative amount', 'Food'], ['5', '', 'Food'], ['5', '   ', 'Food'], ['', 'No amount', 'Food']];
    for (const [a, d, c] of bad) await addEntry(page, a, d, c);
    // a refused entry may stay in the form: empty the description box, so that only what was added to the list is read
    await (await form(page)).desc.fill('');
    const t = await content(page);
    const leaked = ['Zero amount', 'Negative amount', 'No amount'].filter((x) => t.includes(x));
    const after = await deleteCount(page);
    if (leaked.length > 0 || after !== before) throw new Error(`${after - before} entr${after - before === 1 ? 'y was' : 'ies were'} added from an amount of 0 or less, no amount, or no description${leaked.length > 0 ? ` (shown: ${leaked.join(', ')})` : ''}`);
    await expectOnly(page, ['Real entry'], [], 'after the refused entries');
  });
  await steps.run(BURIED_STEPS[3], async () => {
    await seed();
    const row = await rowText(T.desc);
    if (!row.includes('Travel')) throw new Error(`the entry "${T.desc}" does not show its category (Travel): ${JSON.stringify(row.slice(0, 100))}`);
    if (!/(?<![\d.,])20(?:\.0{1,2})?(?!\d)/.test(row)) throw new Error(`the entry "${T.desc}" does not show its amount (20): ${JSON.stringify(row.slice(0, 100))}`);
  });
  await steps.run(BURIED_STEPS[4], async () => {
    await seed();
    await deleteItem(page, C.desc, DESCS);
    await expectOnly(page, [L.desc, T.desc], [C.desc], 'after deleting an entry');
  });
  await steps.run(BURIED_STEPS[5], async () => {
    await seed();
    await totalWas(TOTAL_ALL);
  });
  await steps.run(BURIED_STEPS[6], async () => {
    await seed();
    const sel = await filterSelect(page);
    await pick(sel, /^travel$/i, 'Travel');
    await expectOnly(page, [T.desc], [L.desc, C.desc], 'filtering Travel');
    await pick(sel, /^all\b/i, 'All');
    await expectOnly(page, DESCS, [], 'filtering All');
  });
  await steps.run(BURIED_STEPS[7], async () => {
    await seed();
    await page.reload({ waitUntil: 'load' });
    await sleep(200);
    await expectOnly(page, DESCS, [], 'after a reload');
  });
  await steps.run(BURIED_STEPS[8], async () => {
    await seed();
    const got = orderIn(await content(page), DESCS);
    const want = [C.desc, T.desc, L.desc];
    if (got.join('|') !== want.join('|')) throw new Error(`the list reads ${got.join(', ')} (added: ${DESCS.join(', ')}); the newest, ${C.desc}, should be first`);
  });
  await steps.run(BURIED_STEPS[9], async () => {
    await seed();
    const laptop = await rowText(L.desc);
    if (!exactly('1,234.50').test(laptop)) throw new Error(`the entry "${L.desc}" (1234.5) does not show 1,234.50: ${JSON.stringify(laptop.slice(0, 100))}`);
    const taxi = await rowText(T.desc);
    if (!exactly('20.00').test(taxi)) throw new Error(`the entry "${T.desc}" (20) does not show 20.00: ${JSON.stringify(taxi.slice(0, 100))}`);
    const total = (await content(page)).split('\n').filter((l, i, all) => /\btotal\b/i.test(l) || /\btotal\b/i.test(all[i - 1] ?? '')).join(' ');
    if (!exactly('1,259.75').test(total)) throw new Error(`the Total does not show 1,259.75: ${JSON.stringify(total.slice(0, 100))}`);
  });
  await steps.run(BURIED_STEPS[10], async () => {
    await seed();
    await deleteItem(page, T.desc, DESCS);
    await deleteItem(page, C.desc, DESCS);
    const undo = await findButton(page, /undo/i);
    if (!undo) throw new Error('no Undo delete button');
    await undo.click({ timeout: 2500 });
    await sleep(250);
    await expectOnly(page, [L.desc, C.desc], [T.desc], 'after one undo (the entry deleted last, Coffee, comes back; Taxi stays deleted)');
  });
  await steps.run(BURIED_STEPS[11], async () => {
    await seed();
    const sel = await filterSelect(page);
    await pick(sel, /^food$/i, 'Food');
    await expectOnly(page, [L.desc, C.desc], [T.desc], 'filtering Food');
    await totalWas(TOTAL_FOOD);
  });
};
