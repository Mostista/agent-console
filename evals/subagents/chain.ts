/**
 * Scenario `chain` (docs/cycle4-plan.md H3, idea 1 of docs/next-steps/cycle4-research.md section 5, Web-Bench in miniature): one prompt lists six features of a
 * small list app, each building on the one before: add (and delete) items; edit an item in place; a text filter that must respect edits; export of the
 * filtered view as CSV; undo for add, edit and delete; an undo history that survives a reload. The check runs 23 ordered steps against the finished page.
 * A step that depends on an earlier one is named with what it needs ("... (needs: edit, filter)") and FAILS when any of those failed, whatever the page does:
 * a break at step k zeroes every later step that builds on it. Sections start from a clean page (localStorage cleared) so a failure does not leave the
 * next section in an odd state.
 *
 * What an orchestrator can get wrong (the defects of the task, nothing is planted):
 *   - state shared by features: the filter is applied to the text an item had when it was added, so an edited item is found by its old text (or not by its new one)
 *   - the export walks the whole list, not the filtered view; or it writes the text an item had before an edit
 *   - the CSV does not quote a comma or a quote inside an item (the third item is 'Pay rent, due "Friday"')
 *   - undo that covers add but not edit or delete, a delete that is undone at the end of the list, an undo that also undoes a filter change
 *   - an undo history kept in memory only, or only the last action saved: it must survive a reload, for the whole history
 *   - features written by parallel workers that each keep their own copy of the list (the dependent steps are where that shows)
 * The page is read the way a user reads it (hard-dom.ts); the add box, filter box, Edit / Delete / Undo / Export buttons are found by their labels.
 */
import type { Interaction } from './app-check.js';
import { parseCsv } from './csv.js';
import { addItem, content, deleteCount, deleteItem, editText, expectOnly, orderIn, setFilter } from './hard-dom.js';
import { findButton, sleep } from './dom.js';
import { exportCsv } from './scenarios.js';

export const CHAIN_ITEMS = {
  A: 'Buy milk',
  B: 'Call Bob',
  C: 'Pay rent, due "Friday"',
  /** B after an edit, and after a second edit. */
  B2: 'Phone Bobby',
  /** A after an edit. */
  A2: 'Buy oat milk',
} as const;

interface Def {
  /** The step name without its dependencies. */
  base: string;
  /** How other steps name it in their "(needs: ...)". */
  short: string;
  needs: readonly string[];
}

/** Every step in run order: the name, how it is called as a dependency, and the steps it builds on. */
export const CHAIN_DEFS = {
  add: { base: 'add an item', short: 'add', needs: [] },
  order: { base: 'items keep the order they were added in', short: 'order', needs: ['add'] },
  blank: { base: 'a blank item is refused', short: 'blank', needs: ['add'] },
  del: { base: 'delete an item', short: 'delete', needs: ['add'] },
  edit: { base: 'edit an item in place', short: 'edit', needs: ['add'] },
  pos: { base: 'an edited item keeps its position', short: 'position', needs: ['edit'] },
  flt: { base: 'the filter shows only items containing the text', short: 'filter', needs: ['add'] },
  ci: { base: 'the filter ignores case', short: 'case', needs: ['flt'] },
  clr: { base: 'clearing the filter shows every item', short: 'clear', needs: ['flt'] },
  fnew: { base: 'the filter matches an edited item by its new text', short: 'filter on edits', needs: ['edit', 'flt'] },
  fold: { base: 'the filter does not match an edited item by its old text', short: 'old text', needs: ['fnew'] },
  exp: { base: 'export gives a header row and one row per item', short: 'export', needs: ['add'] },
  csvq: { base: 'export quotes a comma and a quote inside an item', short: 'quoting', needs: ['exp'] },
  expf: { base: 'export of the filtered view has only the filtered items', short: 'filtered export', needs: ['exp', 'flt'] },
  expe: { base: 'export of the filtered view uses the edited text', short: 'edited export', needs: ['edit', 'expf'] },
  uadd: { base: 'undo reverses an add', short: 'undo add', needs: ['add'] },
  udel: { base: 'undo reverses a delete and puts the item back in its place', short: 'undo delete', needs: ['del', 'uadd'] },
  ued: { base: 'undo reverses an edit', short: 'undo edit', needs: ['edit', 'uadd'] },
  umany: { base: 'undo steps back through several actions in order', short: 'undo history', needs: ['uadd', 'udel', 'ued'] },
  ufl: { base: 'changing the filter is not an undo step', short: 'undo and filter', needs: ['ued', 'flt'] },
  rl: { base: 'items and edits survive a reload', short: 'reload', needs: ['edit'] },
  url1: { base: 'undo reverses the last action after a reload', short: 'undo after reload', needs: ['udel', 'rl'] },
  url2: { base: 'the whole undo history survives a reload', short: 'history after reload', needs: ['umany', 'url1'] },
} as const satisfies Record<string, Def>;

export type ChainId = keyof typeof CHAIN_DEFS;
export const CHAIN_IDS = Object.keys(CHAIN_DEFS) as ChainId[];

/** The name of a step as the check reports it: the text, then what it needs. */
export function chainStepName(id: ChainId): string {
  const d: Def = CHAIN_DEFS[id];
  return d.needs.length === 0 ? d.base : `${d.base} (needs: ${d.needs.map((n) => (CHAIN_DEFS as Record<string, Def>)[n]?.short).join(', ')})`;
}

export const CHAIN_STEPS: string[] = CHAIN_IDS.map(chainStepName);
export const CHAIN_REQUIREMENTS = [...CHAIN_STEPS.map((s) => `step:${s}`), 're:localStorage'];

/** The steps that must also fail when `id` fails (everything that needs it, directly or through another step). */
export function chainDependents(id: ChainId): ChainId[] {
  const out = new Set<ChainId>();
  for (const other of CHAIN_IDS) {
    const needs = (CHAIN_DEFS[other] as Def).needs as readonly ChainId[];
    if (needs.includes(id)) {
      out.add(other);
      for (const d of chainDependents(other)) out.add(d);
    }
  }
  return CHAIN_IDS.filter((x) => out.has(x));
}

const ALL: string[] = Object.values(CHAIN_ITEMS);
const { A, B, C, B2, A2 } = CHAIN_ITEMS;

export const chainInteraction: Interaction = async (page, steps) => {
  page.setDefaultTimeout(5000);
  const indexUrl = page.url();
  const fresh = async (): Promise<void> => {
    await page.evaluate(() => {
      try {
        localStorage.clear();
        sessionStorage.clear();
      } catch {
        /* storage blocked: the page then keeps nothing either */
      }
    });
    await page.goto(indexUrl, { waitUntil: 'load' });
    await sleep(100);
  };
  const addAll = async (texts: readonly string[]): Promise<void> => {
    for (const t of texts) await addItem(page, t);
    await expectOnly(page, texts, [], 'after adding');
  };
  const seed3 = async (): Promise<void> => {
    await fresh();
    await addAll([A, B, C]);
  };
  const reload = async (): Promise<void> => {
    await page.reload({ waitUntil: 'load' });
    await sleep(200);
  };
  const edit = (from: string, to: string): Promise<string> => editText(page, from, to, ALL);
  const undo = async (): Promise<void> => {
    const b = await findButton(page, /undo/i);
    if (!b) throw new Error('no Undo button');
    await b.click({ timeout: 2500 });
    await sleep(250);
  };
  const order = async (want: readonly string[], what: string): Promise<void> => {
    const got = orderIn(await content(page), ALL).filter((t) => want.includes(t));
    if (got.join('|') !== want.join('|')) throw new Error(`${what}: the list reads ${got.join(', ') || 'nothing'}, expected ${want.join(', ')} in that order`);
  };
  const csvRows = async (what: string): Promise<{ header: string[]; data: string[][] }> => {
    const rows = parseCsv(await exportCsv(page));
    if (rows.length === 0) throw new Error(`${what}: the export is empty`);
    return { header: rows[0] as string[], data: rows.slice(1) };
  };
  const hasCell = (data: string[][], text: string): boolean => data.some((r) => r.some((c) => c.trim() === text));

  const ran: Record<string, boolean> = {};
  const step = async (id: ChainId, fn: () => Promise<string | void>): Promise<void> => {
    const needs = (CHAIN_DEFS[id] as Def).needs;
    const blocked = needs.filter((n) => !ran[n]);
    ran[id] = await steps.run(
      chainStepName(id),
      blocked.length === 0
        ? fn
        : async () => {
            throw new Error(`blocked: ${blocked.map((n) => `"${(CHAIN_DEFS as Record<string, Def>)[n]?.base}"`).join(', ')} failed`);
          },
    );
  };

  // ---- 1. add, delete ----
  await step('add', async () => {
    await fresh();
    await addItem(page, A);
    await expectOnly(page, [A], [], 'after adding');
  });
  await step('order', async () => {
    await seed3();
    await order([A, B, C], 'after adding three items');
  });
  await step('blank', async () => {
    await fresh();
    await addItem(page, A);
    const before = await deleteCount(page);
    await addItem(page, '').catch(() => undefined);
    await addItem(page, '   ').catch(() => undefined);
    const after = await deleteCount(page);
    if (after !== before) throw new Error(`${after - before} item(s) were added from a blank text`);
  });
  await step('del', async () => {
    await seed3();
    await deleteItem(page, B, ALL);
    await expectOnly(page, [A, C], [B], 'after deleting');
  });

  // ---- 2. edit ----
  await step('edit', async () => {
    await seed3();
    const how = await edit(B, B2);
    await expectOnly(page, [A, B2, C], [B], 'after editing');
    return `via ${how}`;
  });
  await step('pos', async () => {
    await seed3();
    await edit(B, B2);
    await order([A, B2, C], 'after editing the second item');
  });

  // ---- 3. filter ----
  await step('flt', async () => {
    await seed3();
    await setFilter(page, 'rent');
    await expectOnly(page, [C], [A, B], 'filtering "rent"');
  });
  await step('ci', async () => {
    await seed3();
    await setFilter(page, 'BUY');
    await expectOnly(page, [A], [B, C], 'filtering "BUY"');
  });
  await step('clr', async () => {
    await seed3();
    await setFilter(page, 'rent');
    await setFilter(page, '');
    await expectOnly(page, [A, B, C], [], 'with an empty filter');
  });
  await step('fnew', async () => {
    await seed3();
    await edit(B, B2);
    await setFilter(page, 'phone');
    await expectOnly(page, [B2], [A, C], `filtering "phone" after "${B}" became "${B2}"`);
  });
  await step('fold', async () => {
    await seed3();
    await edit(B, B2);
    await setFilter(page, 'call');
    await expectOnly(page, [], [B2, B], `filtering "call" (the old text of "${B2}")`);
  });

  // ---- 4. export ----
  await step('exp', async () => {
    await seed3();
    const { data } = await csvRows('export');
    if (data.length !== 3) throw new Error(`the export has ${data.length} data row(s) for 3 items (a header row, then one row per item)`);
    for (const t of [A, B]) if (!hasCell(data, t)) throw new Error(`no row holds "${t}"`);
  });
  await step('csvq', async () => {
    await seed3();
    const { data } = await csvRows('export');
    if (!hasCell(data, C)) throw new Error(`no CSV cell reads exactly ${JSON.stringify(C)} (the comma and the quotes need CSV quoting: "Pay rent, due ""Friday""")`);
  });
  await step('expf', async () => {
    await seed3();
    await setFilter(page, 'rent');
    const { data } = await csvRows('export with the filter on');
    if (data.length !== 1 || !hasCell(data, C)) throw new Error(`the export of the "rent" view has ${data.length} data row(s)${data.length > 0 ? ` (${data.map((r) => r.join('|')).join(' ; ').slice(0, 80)})` : ''}, expected one: ${C}`);
  });
  await step('expe', async () => {
    await seed3();
    await edit(B, B2);
    await setFilter(page, 'phone');
    const { data } = await csvRows('export of an edited, filtered view');
    if (data.length !== 1 || !hasCell(data, B2)) throw new Error(`the export of the "phone" view has ${data.length} data row(s)${data.length > 0 ? ` (${data.map((r) => r.join('|')).join(' ; ').slice(0, 80)})` : ''}, expected one: ${B2}`);
  });

  // ---- 5. undo ----
  await step('uadd', async () => {
    await fresh();
    await addAll([A, B]);
    await undo();
    await expectOnly(page, [A], [B], 'after undoing an add');
  });
  await step('udel', async () => {
    await seed3();
    await deleteItem(page, B, ALL);
    await undo();
    await order([A, B, C], 'after undoing a delete');
  });
  await step('ued', async () => {
    await seed3();
    await edit(B, B2);
    await undo();
    await expectOnly(page, [A, B, C], [B2], 'after undoing an edit');
    await order([A, B, C], 'after undoing an edit');
  });
  await step('umany', async () => {
    await fresh();
    await addAll([A, B]);
    await edit(A, A2);
    await deleteItem(page, B, ALL);
    await expectOnly(page, [A2], [A, B], 'before undoing');
    await undo();
    await expectOnly(page, [A2, B], [A], 'after the first undo (the delete)');
    await undo();
    await expectOnly(page, [A, B], [A2], 'after the second undo (the edit)');
    await undo();
    await expectOnly(page, [A], [A2, B], 'after the third undo (the second add)');
  });
  await step('ufl', async () => {
    await seed3();
    await edit(B, B2);
    await setFilter(page, 'zzz');
    await setFilter(page, '');
    await undo();
    await expectOnly(page, [A, B, C], [B2], 'after a filter change and one undo (the undo must reverse the edit)');
  });

  // ---- 6. reload ----
  await step('rl', async () => {
    await seed3();
    await edit(B, B2);
    await reload();
    await expectOnly(page, [A, B2, C], [B], 'after a reload');
    await order([A, B2, C], 'after a reload');
  });
  await step('url1', async () => {
    await seed3();
    await deleteItem(page, B, ALL);
    await reload();
    await expectOnly(page, [A, C], [B], 'after a reload');
    await undo();
    await order([A, B, C], 'after a reload and an undo of the delete');
  });
  await step('url2', async () => {
    await fresh();
    await addAll([A, B]);
    await edit(A, A2);
    await reload();
    await undo();
    await expectOnly(page, [A, B], [A2], 'after a reload and the first undo (the edit)');
    await undo();
    await expectOnly(page, [A], [A2, B], 'after a reload and the second undo (the second add)');
  });
};
