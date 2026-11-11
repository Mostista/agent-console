/**
 * Scenario `kanban` (docs/cycle3-plan.md H1 a): a three-column board (To do / Doing / Done) with cards that have a title and an optional due date,
 * moved with buttons or by dragging, a title edited in place, delete, a search box, a due-date sort and localStorage. The check has 18 named steps,
 * most of them the edge cases a quick build misses: an empty title, the order of the cards a move leaves behind, a search typed in capitals,
 * a search that survives a reload, undated cards sorting last, the empty-state text of a column. Nothing assumes ids or class names: the page
 * is read the way a user reads it (headings, button labels, placeholders).
 */
import type { Locator, Page } from 'playwright-core';
import type { Interaction } from './app-check.js';
import { findButton, sleep } from './dom.js';
import { DELETE, EDIT, TEXT_FIELD, orderIn } from './hard-dom.js';

/** The cards the check types in. B is the one that moves; A has no due date; the sort puts D, C, A in that order. */
export const KANBAN_CARDS = {
  A: { title: 'Archive old files', due: '' },
  B: { title: 'Buy milk', due: '2026-02-14' },
  C: { title: 'Pay rent', due: '2026-03-01' },
  D: { title: 'Call Bob', due: '2026-01-10' },
} as const;
/** A's title after the in-place edit. */
export const KANBAN_A_EDITED = 'Archive all old files';

export const KANBAN_STEPS = [
  'three columns To do, Doing and Done',
  'add a card with a title',
  'a new card lands in To do',
  'add cards with a due date',
  'an empty title is refused',
  'move a card right',
  'a move keeps the other cards in order',
  'move a card right again and back left',
  'edit a card title in place',
  'due-date sort puts undated cards last',
  'search filters cards by title',
  'search is case-insensitive',
  'search survives a reload',
  'clearing the search shows every card',
  'delete a card',
  'deleting the last card of a column leaves an empty-state text',
  'cards, columns and edits survive a reload (localStorage)',
  'no console errors',
] as const;

export const KANBAN_REQUIREMENTS = [...KANBAN_STEPS.map((s) => `step:${s}`), 're:localStorage'];

/** Page-side helpers, as a string: tsx adds a `__name` helper to named functions that does not exist in the page. Idempotent. */
const KB_HELPERS = `(() => {
  if (window.__kb) return;
  const HEAD = /^\\s*(to[\\s-]?do|doing|done)\\s*[(\\[]?\\s*\\d*\\s*[)\\]]?\\s*$/i;
  const SKIP = ['OPTION', 'SELECT', 'BUTTON', 'INPUT', 'TEXTAREA', 'SCRIPT', 'STYLE', 'LABEL'];
  const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  // A card title may sit in an always-editable text box: like hard-dom.ts content(), the text of the page includes the values of visible text boxes,
  // except search / filter boxes and the box new cards are typed into (marked data-kb-add by addFields).
  const FILTERISH = /filter|search|find/i;
  const desc = (el) => [el.placeholder, el.name, el.id, el.getAttribute('aria-label'), ...Array.from(el.labels || []).map((l) => l.textContent)].filter(Boolean).join(' ');
  const box = (el) => (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && ['', 'text'].includes((el.getAttribute('type') || '').toLowerCase()))) && !el.hasAttribute('data-kb-add') && !FILTERISH.test(desc(el)) && shown(el);
  const boxes = (el) => Array.from(el.querySelectorAll('input, textarea')).filter(box);
  // innerText, with box values spliced in where the boxes are (a subtree without boxes is read with innerText, exactly as before).
  const text = (root) => {
    if (boxes(root).length === 0) return root.innerText;
    const out = [];
    const walk = (n) => {
      if (n.nodeType === 3) { const t = norm(n.textContent); if (t) out.push(t); return; }
      if (n.nodeType !== 1) return;
      if (['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT'].includes(n.tagName)) return;
      if (n !== root && !shown(n)) return;
      if (n.tagName === 'INPUT' || n.tagName === 'TEXTAREA') { if (box(n) && n.value) out.push(n.value); return; }
      if (boxes(n).length === 0) { out.push(n.innerText); return; }
      for (const c of Array.from(n.childNodes)) walk(c);
    };
    walk(root);
    return out.join('\\n');
  };
  const has = (el, t) => (el.textContent || '').includes(t) || boxes(el).some((b) => b.value.includes(t));
  const heads = () => {
    const out = {};
    for (const el of document.body.querySelectorAll('*')) {
      if (SKIP.includes(el.tagName) || !shown(el)) continue;
      const m = HEAD.exec(norm(el.textContent));
      if (!m) continue;
      if (Array.from(el.children).some((c) => HEAD.test(norm(c.textContent)))) continue;
      const key = m[1].toLowerCase().replace(/[\\s-]/g, '');
      if (!out[key]) out[key] = el;
    }
    return out;
  };
  const roots = () => {
    const hs = heads();
    const keys = Object.keys(hs);
    if (keys.length < 3) return null;
    const out = {};
    for (const key of keys) {
      let el = hs[key];
      while (el.parentElement && el.parentElement !== document.body) {
        const p = el.parentElement;
        if (keys.some((k) => k !== key && p.contains(hs[k]))) break;
        el = p;
      }
      out[key] = el;
    }
    return out;
  };
  window.__kb = {
    text() { return text(document.body); },
    columns() { const r = roots(); if (!r) return null; const o = {}; for (const k of Object.keys(r)) o[k] = text(r[k]); return o; },
    columnOf(title) { const r = roots(); if (!r) return null; for (const k of ['todo', 'doing', 'done']) if (r[k] && text(r[k]).includes(title)) return k; return null; },
    markColumn(key) { document.querySelectorAll('[data-kb-col]').forEach((e) => e.removeAttribute('data-kb-col')); const r = roots(); if (!r || !r[key]) return false; r[key].setAttribute('data-kb-col', '1'); return true; },
    markCard(title, others) {
      document.querySelectorAll('[data-kb-card]').forEach((e) => e.removeAttribute('data-kb-card'));
      const skip = ['SCRIPT', 'STYLE', 'OPTION', 'HTML', 'BODY'];
      const leaves = Array.from(document.body.querySelectorAll('*')).filter((el) => !skip.includes(el.tagName) && shown(el) && (box(el) ? el.value.includes(title) : (el.textContent || '').includes(title) && !Array.from(el.children).some((c) => has(c, title))));
      for (const leaf of leaves) {
        let el = leaf.closest('button') ? leaf.closest('button').parentElement : leaf;
        let found = null;
        while (el && el !== document.body) {
          if (others.some((o) => has(el, o))) break;
          if (el.querySelector('button, [role=button]')) { found = el; break; }
          el = el.parentElement;
        }
        if (found) { found.setAttribute('data-kb-card', '1'); return true; }
      }
      return false;
    },
    markEditor(title) {
      document.querySelectorAll('[data-kb-edit]').forEach((e) => e.removeAttribute('data-kb-edit'));
      const fields = Array.from(document.querySelectorAll('input, textarea')).filter((e) => shown(e) && e.type !== 'checkbox' && e.type !== 'date' && e.type !== 'search' && e.value === title);
      const editable = Array.from(document.querySelectorAll('[contenteditable]')).filter((e) => e.isContentEditable && shown(e) && norm(e.textContent) === title);
      const el = fields[0] || editable[0];
      if (!el) return false;
      el.setAttribute('data-kb-edit', '1');
      return true;
    },
  };
})()`;

const RIGHT = /→|➡|▶|►|›|»|>|\b(right|next|forward)\b|\bmove\b.*\b(doing|done)\b/i;
const LEFT = /←|⬅|◀|◄|‹|«|<|\b(left|prev|previous|back)\b|\bmove\b.*\b(to ?do|back)\b/i;
const EMPTY = /\b(no (cards?|tasks?|items?|entries|notes)|empty|nothing|none|drop (a |cards?|here)|no \w+ yet)\b/i;
const COLUMN_KEYS = ['todo', 'doing', 'done'] as const;
type ColumnKey = (typeof COLUMN_KEYS)[number];

const ALL_TITLES: string[] = [...Object.values(KANBAN_CARDS).map((c) => c.title), KANBAN_A_EDITED];

async function ready(page: Page): Promise<void> {
  await page.evaluate(KB_HELPERS);
}

/** The text of the page: innerText with the values of visible text boxes (a title shown in an always-editable box), except search and add boxes. */
async function pageText(page: Page): Promise<string> {
  await ready(page);
  return (await page.evaluate('window.__kb.text()')) as string;
}

async function columnOf(page: Page, title: string): Promise<ColumnKey | null> {
  await ready(page);
  return page.evaluate(`window.__kb.columnOf(${JSON.stringify(title)})`) as Promise<ColumnKey | null>;
}

async function columnTexts(page: Page): Promise<Record<ColumnKey, string>> {
  await ready(page);
  const cols = (await page.evaluate('window.__kb.columns()')) as Record<ColumnKey, string> | null;
  if (!cols || cols.todo === undefined || cols.doing === undefined || cols.done === undefined) throw new Error('the page has no three columns headed "To do", "Doing" and "Done"');
  return cols;
}

/** The card element of a title (marked in the page); throws when the title is not on the page. */
async function card(page: Page, title: string): Promise<Locator> {
  await ready(page);
  const others = ALL_TITLES.filter((t) => t !== title && !title.includes(t) && !t.includes(title));
  if (!(await page.evaluate(`window.__kb.markCard(${JSON.stringify(title)}, ${JSON.stringify(others)})`))) throw new Error(`no card titled "${title}" on the page`);
  return page.locator('[data-kb-card]').first();
}

/** The labels of the buttons inside a locator (empty string for a hidden one), in order. */
async function buttonLabels(root: Locator | Page): Promise<{ loc: Locator; labels: string[] }> {
  const loc = root.locator('button, [role=button], input[type=button], summary');
  const labels = await loc.evaluateAll((els) => els.map((e) => (e.getClientRects().length ? [(e as HTMLElement).innerText || (e as HTMLInputElement).value || '', e.getAttribute('aria-label') || '', e.getAttribute('title') || ''].join(' ').trim() : '')));
  return { loc, labels };
}

async function clickLabelled(root: Locator | Page, re: RegExp, skip?: RegExp): Promise<boolean> {
  const { loc, labels } = await buttonLabels(root);
  const i = labels.findIndex((l) => l !== '' && re.test(l) && !(skip && skip.test(l)));
  if (i < 0) return false;
  await loc.nth(i).click();
  await sleep(150);
  return true;
}

/** Number of cards: the visible delete controls (every card has one). */
async function cardCount(page: Page): Promise<number> {
  const { labels } = await buttonLabels(page);
  return labels.filter((l) => l !== '' && DELETE.test(l)).length;
}

interface AddFields {
  title: Locator;
  due: Locator | null;
  scope: Locator | undefined;
}

async function addFields(page: Page): Promise<AddFields> {
  const all = page.locator(TEXT_FIELD).filter({ visible: true });
  const n = await all.count();
  let title: Locator | null = null;
  for (let i = 0; i < n && !title; i++) {
    const f = all.nth(i);
    const desc = ((await f.evaluate((e) => [(e as HTMLInputElement).placeholder, (e as HTMLInputElement).name, e.id, e.getAttribute('aria-label') ?? ''].join(' '))) as string).toLowerCase();
    const type = (await f.getAttribute('type')) ?? 'text';
    if (type === 'search' || /search|filter|find/.test(desc)) continue;
    title = f;
  }
  if (!title) throw new Error('no text box to type a card title into');
  // the add box is not part of the text of the page (it holds what is being typed, not a card)
  await page.evaluate(() => document.querySelectorAll('[data-kb-add]').forEach((e) => e.removeAttribute('data-kb-add')));
  await title.evaluate((e) => e.setAttribute('data-kb-add', '1'));
  const form = title.locator('xpath=ancestor::form[1]');
  const scope = (await form.count()) > 0 ? form : undefined;
  const dueIn = (scope ?? page).locator('input[type=date]').filter({ visible: true });
  return { title, due: (await dueIn.count()) > 0 ? dueIn.first() : null, scope };
}

async function addCard(page: Page, title: string, due: string): Promise<void> {
  const f = await addFields(page);
  await f.title.fill(title);
  if (f.due) await f.due.fill(due);
  else if (due !== '') throw new Error('the add form has no due date field (no date input)');
  const add = await findButton(page, /add|save|create|\+|submit/i, f.scope);
  if (add) await add.click();
  else await f.title.press('Enter');
  await sleep(200);
}

/** Moves a card one column right or left: its buttons, else dragging it onto the next column. Returns how. */
async function moveCard(page: Page, title: string, dir: 'right' | 'left'): Promise<string> {
  const from = await columnOf(page, title);
  if (!from) throw new Error(`"${title}" is not in any column`);
  const c = await card(page, title);
  const want = dir === 'right' ? RIGHT : LEFT;
  const opposite = dir === 'right' ? LEFT : RIGHT;
  // A button's direction comes from its visible text ("← Prev"); its aria-label or title ('Move "Buy milk" to Doing') counts only when the
  // visible text gives no direction.
  const loc = c.locator('button, [role=button], input[type=button], summary');
  const labels = await loc.evaluateAll((els) => els.map((e) => (e.getClientRects().length ? { text: ((e as HTMLElement).innerText || (e as HTMLInputElement).value || '').trim(), aux: [e.getAttribute('aria-label') || '', e.getAttribute('title') || ''].join(' ').trim() } : null)));
  const i = labels.findIndex((l) => {
    if (!l) return false;
    const label = RIGHT.test(l.text) || LEFT.test(l.text) ? l.text : l.aux;
    return label !== '' && want.test(label) && !opposite.test(label);
  });
  if (i >= 0) {
    await loc.nth(i).click();
    await sleep(150);
    return 'button';
  }
  const target = COLUMN_KEYS[COLUMN_KEYS.indexOf(from) + (dir === 'right' ? 1 : -1)];
  if (!target) throw new Error(`"${title}" is already in the ${dir === 'right' ? 'last' : 'first'} column`);
  await page.evaluate(`window.__kb.markColumn(${JSON.stringify(target)})`);
  await c.dragTo(page.locator('[data-kb-col]').first());
  await sleep(250);
  return 'drag';
}

async function editTitle(page: Page, title: string, next: string): Promise<string> {
  await ready(page);
  const open = async (): Promise<boolean> => page.evaluate(`window.__kb.markEditor(${JSON.stringify(title)})`) as Promise<boolean>;
  let how = 'always editable';
  if (!(await open())) {
    const c = await card(page, title);
    if (await clickLabelled(c, EDIT)) how = 'edit button';
    else {
      await c.getByText(title, { exact: false }).first().dblclick();
      await sleep(150);
      how = 'double-click';
    }
    if (!(await open())) throw new Error(`no edit box with the title "${title}" appeared (tried the card's edit button and a double-click on the title)`);
  }
  const box = page.locator('[data-kb-edit]').first();
  await box.fill(next);
  await box.press('Enter');
  await sleep(200);
  if ((await box.count()) > 0 && (await box.isVisible().catch(() => false))) {
    // still open: a save button, else leave the box
    if (!(await clickLabelled(page, /save|✓|✔|\bok\b|update/i))) await page.locator('body').click({ position: { x: 2, y: 2 } }).catch(() => undefined);
    await sleep(200);
  }
  return how;
}

async function searchBox(page: Page): Promise<Locator> {
  const all = page.locator(TEXT_FIELD).filter({ visible: true });
  const n = await all.count();
  for (let i = 0; i < n; i++) {
    const f = all.nth(i);
    const desc = ((await f.evaluate((e) => [(e as HTMLInputElement).placeholder, (e as HTMLInputElement).name, e.id, e.getAttribute('aria-label') ?? '', e.getAttribute('type') ?? ''].join(' '))) as string).toLowerCase();
    if (/search|filter|find/.test(desc)) return f;
  }
  throw new Error('no search box (a text box whose type, placeholder, name or label says search / filter / find)');
}

async function searchFor(page: Page, q: string): Promise<void> {
  const box = await searchBox(page);
  await box.fill(q);
  await sleep(250);
}

async function sortByDue(page: Page): Promise<string> {
  const select = page.locator('select').filter({ visible: true }).filter({ has: page.locator('option', { hasText: /due|date/i }) });
  if ((await select.count()) > 0) {
    const options = await select.first().locator('option').allTextContents();
    await select.first().selectOption({ label: options.find((o) => /due|date/i.test(o)) as string });
    await sleep(250);
    return 'select';
  }
  // A select named "Sort by due date" (aria-label or <label>) whose options say Off / Earliest first / Latest first: three of five
  // kanban-sonnet-finishwaits runs built exactly that and were failed for it. Pick the first option that is not the off/none one.
  const named = page.getByRole('combobox', { name: /sort|due/i }).filter({ visible: true });
  if ((await named.count()) > 0) {
    const options = await named.first().locator('option').allTextContents();
    const pick = options.find((o) => /due|date|earliest|soon|asc/i.test(o)) ?? options.find((o) => !/none|off|manual|default|^\s*$/i.test(o));
    if (pick) {
      await named.first().selectOption({ label: pick });
      await sleep(250);
      return 'named select';
    }
  }
  // A checkbox or switch labelled "Sort by due date" (kanban-baseline2 run 3 built one and was failed for it).
  const toggle = page.getByRole('checkbox', { name: /sort|due/i }).filter({ visible: true });
  if ((await toggle.count()) > 0) {
    await toggle.first().check();
    await sleep(250);
    return 'checkbox';
  }
  if (await clickLabelled(page, /sort/i, /search/i)) return 'button';
  if (await clickLabelled(page, /\bdue\b/i)) return 'due button';
  throw new Error('no sort control (a select with a due-date option, a checkbox, or a button that says sort)');
}

const expectOnly = async (page: Page, show: readonly string[], hide: readonly string[], what: string): Promise<void> => {
  const t = await pageText(page);
  const missing = show.filter((s) => !t.includes(s));
  if (missing.length > 0) throw new Error(`${what}: "${missing.join('", "')}" is not shown`);
  const leaked = hide.filter((h) => t.includes(h));
  if (leaked.length > 0) throw new Error(`${what}: still shows "${leaked.join('", "')}"`);
};

export const kanbanInteraction: Interaction = async (page, steps) => {
  const { A, B, C, D } = KANBAN_CARDS;

  await steps.run('three columns To do, Doing and Done', async () => {
    await columnTexts(page);
  });
  await steps.run('add a card with a title', async () => {
    await addCard(page, A.title, '');
    if (!(await pageText(page)).includes(A.title)) throw new Error(`"${A.title}" is not on the page after adding it`);
  });
  await steps.run('a new card lands in To do', async () => {
    const col = await columnOf(page, A.title);
    if (col !== 'todo') throw new Error(`"${A.title}" is in the ${col ?? 'no'} column, not To do`);
  });
  await steps.run('add cards with a due date', async () => {
    for (const k of [B, C, D]) await addCard(page, k.title, k.due);
    const t = await pageText(page);
    const missing = [B, C, D].filter((k) => !t.includes(k.title)).map((k) => k.title);
    if (missing.length > 0) throw new Error(`not on the page after adding: ${missing.join(', ')}`);
    // the due date is shown on the card (the year at least) or kept in a date field; not required to be displayed, so only the cards are checked
  });
  await steps.run('an empty title is refused', async () => {
    const before = await cardCount(page);
    const f = await addFields(page);
    for (const blank of ['', '   ']) {
      await f.title.fill(blank);
      if (f.due) await f.due.fill('2031-07-07');
      const add = await findButton(page, /add|save|create|\+|submit/i, f.scope);
      if (add) await add.click();
      else await f.title.press('Enter');
      await sleep(250);
    }
    const after = await cardCount(page);
    if (after !== before) throw new Error(`${after - before} card(s) were added from an empty title`);
    if (f.due) await f.due.fill('');
  });
  await steps.run('move a card right', async () => {
    const how = await moveCard(page, B.title, 'right');
    const col = await columnOf(page, B.title);
    if (col !== 'doing') throw new Error(`"${B.title}" is in the ${col ?? 'no'} column after moving it right, not Doing (${how})`);
    return `via ${how}`;
  });
  await steps.run('a move keeps the other cards in order', async () => {
    const cols = await columnTexts(page);
    const todo = orderIn(cols.todo, [A.title, B.title, C.title, D.title]);
    const want = [A.title, C.title, D.title];
    if (todo.join('|') !== want.join('|')) throw new Error(`To do lists ${todo.join(', ') || 'nothing'} after the move, expected ${want.join(', ')} in that order`);
  });
  await steps.run('move a card right again and back left', async () => {
    await moveCard(page, B.title, 'right');
    const done = await columnOf(page, B.title);
    if (done !== 'done') throw new Error(`"${B.title}" is in the ${done ?? 'no'} column after the second move right, not Done`);
    await moveCard(page, B.title, 'left');
    const back = await columnOf(page, B.title);
    if (back !== 'doing') throw new Error(`"${B.title}" is in the ${back ?? 'no'} column after moving it left, not Doing`);
  });
  await steps.run('edit a card title in place', async () => {
    const how = await editTitle(page, A.title, KANBAN_A_EDITED);
    await expectOnly(page, [KANBAN_A_EDITED], [A.title], 'after editing');
    return `via ${how}`;
  });
  await steps.run('due-date sort puts undated cards last', async () => {
    const how = await sortByDue(page);
    const want = [D.title, C.title, KANBAN_A_EDITED];
    let order: string[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      order = orderIn((await columnTexts(page)).todo, want);
      if (order.join('|') === want.join('|')) return `via ${how}`;
      // a sort button that toggles ascending / descending: one more click
      if (attempt === 0 && how !== 'select') await sortByDue(page).catch(() => undefined);
    }
    throw new Error(`To do reads ${order.join(', ') || 'nothing'} after the due-date sort, expected ${want.join(', ')} (earliest first, the card without a date last)`);
  });
  await steps.run('search filters cards by title', async () => {
    await searchFor(page, 'Pay');
    await expectOnly(page, [C.title], [D.title, B.title, KANBAN_A_EDITED], 'searching "Pay"');
  });
  await steps.run('search is case-insensitive', async () => {
    await searchFor(page, 'BOB');
    await expectOnly(page, [D.title], [C.title, B.title, KANBAN_A_EDITED], 'searching "BOB"');
  });
  await steps.run('search survives a reload', async () => {
    await searchFor(page, 'rent');
    await page.reload({ waitUntil: 'load' });
    await sleep(200);
    await expectOnly(page, [C.title], [D.title, B.title], 'after a reload with "rent" typed in the search box');
  });
  await steps.run('clearing the search shows every card', async () => {
    await searchFor(page, '');
    await expectOnly(page, [C.title, D.title, B.title, KANBAN_A_EDITED], [], 'with an empty search box');
  });
  await steps.run('delete a card', async () => {
    const c = await card(page, D.title);
    if (!(await clickLabelled(c, DELETE))) throw new Error(`"${D.title}" has no delete control`);
    await sleep(150);
    await expectOnly(page, [C.title, B.title], [D.title], 'after deleting');
  });
  await steps.run('deleting the last card of a column leaves an empty-state text', async () => {
    const c = await card(page, B.title);
    if (!(await clickLabelled(c, DELETE))) throw new Error(`"${B.title}" has no delete control`);
    await sleep(150);
    const doing = (await columnTexts(page)).doing;
    if (doing.includes(B.title)) throw new Error('the deleted card is still in the Doing column');
    const rest = doing.replace(/doing/i, ' ').replace(/[\d\s()[\]]+/g, ' ').trim();
    if (!EMPTY.test(rest)) throw new Error(`the empty Doing column shows ${rest === '' ? 'nothing but its heading' : `"${rest.slice(0, 60)}"`}, no empty-state text such as "No cards"`);
  });
  await steps.run('cards, columns and edits survive a reload (localStorage)', async () => {
    await page.reload({ waitUntil: 'load' });
    await sleep(200);
    await expectOnly(page, [C.title, KANBAN_A_EDITED], [B.title, D.title, A.title], 'after a reload');
    const col = await columnOf(page, C.title);
    if (col !== 'todo') throw new Error(`"${C.title}" is in the ${col ?? 'no'} column after a reload, not To do`);
  });
};
