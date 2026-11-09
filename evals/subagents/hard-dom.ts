/**
 * Page helpers shared by the browser checks of the cycle 4 scenarios `chain` and `buried` (docs/cycle4-plan.md H3). Like kanban.ts they assume no ids or
 * class names: the page is read the way a user reads it (the text on screen, the values typed into boxes, the labels of buttons).
 * Item rows are found by their text; "the text of the page" is the visible text plus the values of visible text boxes (an item that is
 * edited in place may be a box), without the label text of action buttons ("Undo add Buy milk" is not an item) and without CSV shown in a <pre> or text area.
 */
import type { Locator, Page } from 'playwright-core';
import { findButton, sleep } from './dom.js';

/** Page-side helpers as a string (tsx adds a `__name` helper to named functions that does not exist in the page). Idempotent. */
const HELPERS = `(() => {
  if (window.__hd) return;
  const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const FILTERISH = /filter|search|find/i;
  const ACTION = /undo|redo|export|download|\\badd\\b|delete|remove|\\bedit\\b|save|cancel|clear|sort/i;
  const SKIP = ['SCRIPT', 'STYLE', 'OPTION', 'SELECT', 'TEXTAREA', 'PRE', 'CODE', 'NOSCRIPT', 'TEMPLATE'];
  const desc = (el) => [el.placeholder, el.name, el.id, el.getAttribute('aria-label'), ...Array.from(el.labels || []).map((l) => l.textContent)].filter(Boolean).join(' ');
  const textBox = (el) => el.tagName === 'INPUT' && ['', 'text', 'search'].includes((el.getAttribute('type') || '').toLowerCase());
  const pieces = (root) => {
    const out = [];
    const walk = (node) => {
      if (node.nodeType === 3) { const t = norm(node.textContent); if (t) out.push(t); return; }
      if (node.nodeType !== 1) return;
      const el = node;
      if (SKIP.includes(el.tagName)) return;
      if (el !== document.body && !shown(el)) return;
      if (textBox(el)) { if (!FILTERISH.test(desc(el)) && el.value) out.push(el.value); return; }
      if (el.tagName === 'INPUT') return;
      if (el.tagName === 'BUTTON' && ACTION.test(norm(el.innerText))) return;
      for (const c of Array.from(el.childNodes)) walk(c);
    };
    walk(root);
    return out;
  };
  const blob = (el) => norm(el.textContent) + ' ' + Array.from(el.querySelectorAll('input')).map((i) => i.value).join(' ');
  window.__hd = {
    content() { return pieces(document.body).join('\\n'); },
    markRow(text, others) {
      document.querySelectorAll('[data-hd-row]').forEach((e) => e.removeAttribute('data-hd-row'));
      const leaves = Array.from(document.body.querySelectorAll('*')).filter((el) => {
        if (SKIP.includes(el.tagName) || !shown(el)) return false;
        if (textBox(el)) return !FILTERISH.test(desc(el)) && el.value.includes(text);
        if (el.tagName === 'BUTTON' && ACTION.test(norm(el.innerText))) return false;
        return Array.from(el.childNodes).some((n) => n.nodeType === 3 && norm(n.textContent).includes(text));
      });
      for (const leaf of leaves) {
        let el = leaf.parentElement;
        while (el && el !== document.body) {
          const b = blob(el);
          if (others.some((o) => b.includes(o))) break;
          if (el.querySelector('button, [role=button], input[type=checkbox]')) { el.setAttribute('data-hd-row', '1'); return true; }
          el = el.parentElement;
        }
      }
      return false;
    },
    markEditor(text) {
      document.querySelectorAll('[data-hd-edit]').forEach((e) => e.removeAttribute('data-hd-edit'));
      const fields = Array.from(document.querySelectorAll('input, textarea')).filter((e) => shown(e) && (e.tagName === 'TEXTAREA' || textBox(e)) && !FILTERISH.test(desc(e)) && e.value === text);
      const editable = Array.from(document.querySelectorAll('[contenteditable=""], [contenteditable=true]')).filter((e) => shown(e) && norm(e.textContent) === text);
      const el = fields[0] || editable[0];
      if (!el) return false;
      el.setAttribute('data-hd-edit', '1');
      return true;
    },
  };
})()`;

export const DELETE = /delete|remove|trash|✕|✖|×|🗑|^\s*x\s*$/i;
export const EDIT = /\bedit\b|✎|✏|rename|pencil/i;
export const TEXT_FIELD = 'input:not([type]), input[type=text], input[type=search], textarea';

export async function ready(page: Page): Promise<void> {
  await page.evaluate(HELPERS);
}

/** The text of the page as a user sees it (see the top of this file). */
export async function content(page: Page): Promise<string> {
  await ready(page);
  return (await page.evaluate('window.__hd.content()')) as string;
}

/** The titles that are in the text, in the order they appear. */
export function orderIn(text: string, titles: readonly string[]): string[] {
  return titles
    .map((t) => ({ t, i: text.indexOf(t) }))
    .filter((x) => x.i >= 0)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.t);
}

/** Throws unless every `show` text is on the page and no `hide` text is. */
export async function expectOnly(page: Page, show: readonly string[], hide: readonly string[], what: string): Promise<void> {
  const t = await content(page);
  const missing = show.filter((s) => !t.includes(s));
  if (missing.length > 0) throw new Error(`${what}: "${missing.join('", "')}" is not shown`);
  const leaked = hide.filter((h) => t.includes(h));
  if (leaked.length > 0) throw new Error(`${what}: still shows "${leaked.join('", "')}"`);
}

/** The labels of the buttons inside a locator or page (empty string for a hidden one), in order. */
export async function buttonLabels(root: Locator | Page): Promise<{ loc: Locator; labels: string[] }> {
  const loc = root.locator('button, [role=button], input[type=button], summary');
  const labels = await loc.evaluateAll((els) => els.map((e) => (e.getClientRects().length ? [(e as HTMLElement).innerText || (e as HTMLInputElement).value || '', e.getAttribute('aria-label') || '', e.getAttribute('title') || ''].join(' ').trim() : '')));
  return { loc, labels };
}

export async function clickLabelled(root: Locator | Page, re: RegExp, skip?: RegExp): Promise<boolean> {
  const { loc, labels } = await buttonLabels(root);
  const i = labels.findIndex((l) => l !== '' && re.test(l) && !(skip && skip.test(l)));
  if (i < 0) return false;
  await loc.nth(i).click();
  await sleep(150);
  return true;
}

/** Number of delete controls on the page: one per item. */
export async function deleteCount(page: Page): Promise<number> {
  const { labels } = await buttonLabels(page);
  return labels.filter((l) => l !== '' && DELETE.test(l)).length;
}

export interface Field {
  loc: Locator;
  desc: string;
  value: string;
}

/** Visible text boxes with what describes them (placeholder, name, id, aria-label, label text) and their value. */
export async function textFields(root: Page | Locator): Promise<Field[]> {
  const all = root.locator(TEXT_FIELD).filter({ visible: true });
  const n = await all.count();
  const out: Field[] = [];
  for (let i = 0; i < n; i++) {
    const loc = all.nth(i);
    const info = (await loc.evaluate((e) => {
      const el = e as HTMLInputElement;
      return { desc: [el.placeholder, el.name, el.id, el.getAttribute('aria-label'), el.getAttribute('type'), ...Array.from(el.labels ?? []).map((l) => l.textContent ?? '')].filter(Boolean).join(' ').toLowerCase(), value: el.value };
    })) as { desc: string; value: string };
    out.push({ loc, ...info });
  }
  return out;
}

export const FILTER_LIKE = /filter|search|find/;

/** The box that new items are typed into, with the form it sits in (when there is one). */
export async function addBox(page: Page): Promise<{ box: Locator; scope: Locator | undefined }> {
  const fields = (await textFields(page)).filter((f) => !FILTER_LIKE.test(f.desc));
  const box = (fields.find((f) => f.value === '' && /add|new|item|task|todo|what|text|entry/.test(f.desc)) ?? fields.find((f) => f.value === '') ?? fields[0])?.loc;
  if (!box) throw new Error('no text box to type a new item into');
  const form = box.locator('xpath=ancestor::form[1]');
  return { box, scope: (await form.count()) > 0 ? form : undefined };
}

export async function filterBox(page: Page): Promise<Locator> {
  const f = (await textFields(page)).find((x) => FILTER_LIKE.test(x.desc));
  if (!f) throw new Error('no filter box (a text box whose type, placeholder, name or label says filter / search / find)');
  return f.loc;
}

/** Types an item into the add box and submits it (the add button of its form, else Enter). */
export async function addItem(page: Page, text: string): Promise<void> {
  const { box, scope } = await addBox(page);
  await box.fill(text);
  const add = await findButton(page, /\badd\b|\+|create/i, scope);
  if (add) {
    if (await add.isEnabled()) await add.click();
  } else await box.press('Enter');
  await sleep(200);
}

export async function setFilter(page: Page, q: string): Promise<void> {
  const box = await filterBox(page);
  await box.fill(q);
  await sleep(250);
}

/** The row element of an item (marked in the page); throws when the text is not on the page. `others` are texts of other items. */
export async function rowOf(page: Page, text: string, others: readonly string[]): Promise<Locator> {
  await ready(page);
  const rest = others.filter((o) => o !== text && !o.includes(text) && !text.includes(o));
  if (!(await page.evaluate(`window.__hd.markRow(${JSON.stringify(text)}, ${JSON.stringify(rest)})`))) throw new Error(`no item row for "${text}" on the page`);
  return page.locator('[data-hd-row]').first();
}

export async function deleteItem(page: Page, text: string, others: readonly string[]): Promise<void> {
  const row = await rowOf(page, text, others);
  if (!(await clickLabelled(row, DELETE))) throw new Error(`"${text}" has no delete control`);
  await sleep(150);
}

/** Edits an item's text in place: an always-editable box, else the row's edit button, else a double-click. Returns how. */
export async function editText(page: Page, text: string, next: string, others: readonly string[]): Promise<string> {
  await ready(page);
  const open = (): Promise<boolean> => page.evaluate(`window.__hd.markEditor(${JSON.stringify(text)})`) as Promise<boolean>;
  let how = 'always editable';
  if (!(await open())) {
    const row = await rowOf(page, text, others);
    if (await clickLabelled(row, EDIT)) how = 'edit button';
    else {
      await row.getByText(text, { exact: false }).first().dblclick();
      await sleep(150);
      how = 'double-click';
    }
    if (!(await open())) throw new Error(`no edit box holding "${text}" appeared (tried the item's edit button and a double-click on its text)`);
  }
  const box = page.locator('[data-hd-edit]').first();
  await box.fill(next);
  await box.press('Enter');
  await sleep(200);
  if ((await box.count()) > 0 && (await box.isVisible().catch(() => false))) {
    if (!(await clickLabelled(page, /save|✓|✔|\bok\b|update|done/i))) await page.locator('body').click({ position: { x: 2, y: 2 } }).catch(() => undefined);
    await sleep(200);
  }
  return how;
}
