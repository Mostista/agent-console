/**
 * The eval scenarios: what a user would type, how many subagents that should lead to, and the check that the result works.
 * Small static web apps (index.html + styles.css + app.js, no build step), the three-piece `team` app the orchestrator must build
 * without the user's help, and one control task that must not spawn.
 */
import type { Page } from 'playwright-core';
import type { Interaction } from './app-check.js';
import { amountRegex, bodyText, classifyFields, clockSeconds, findButton, hexCodes, readClock, sleep } from './dom.js';
import type { PermissionMode } from '@console/shared';
import type { ScenarioSpec } from './types.js';
import type { UserScript } from './user.js';

/** A second top-level agent a scenario starts before the prompt (messaging). Its prompt is sent first; the primary agent's prompt follows once it is idle. */
export interface PeerSpec {
  model: 'haiku' | 'sonnet';
  prompt: string;
}

export interface Scenario extends ScenarioSpec {
  title: string;
  /** Exactly what is sent to the orchestrator. {peer} is replaced by the second agent's (run-unique) name. */
  prompt: string;
  /** 'app': open work/index.html and run `interact`. 'answer': the final answer must match `answer`. 'files': no outcome check (the interaction criteria judge the files). */
  kind: 'app' | 'answer' | 'files';
  interact?: Interaction;
  /**
   * The fewest words of visible text the 'has real content' step of a landing page wants (default 60, DEFAULT_MIN_WORDS). Lower it
   * for a scenario that gives the agent so few facts that an honest page, inventing nothing, is short.
   */
  minWords?: number;
  answer?: RegExp;
  /** The simulated user's script. Without one the user is silent (the subagent scenarios never ask anything). */
  user?: UserScript;
  /** The global permission mode for this scenario. Default bypassPermissions. Scenarios with different modes never run at the same time. */
  permissionMode?: PermissionMode;
  /** Other top-level agents (messaging). */
  peers?: PeerSpec[];
  /** Per-run timeout in minutes when --timeout-min is not given. */
  timeoutMin?: number;
}

// ---------- todo list ----------

const ITEM_ATTR = 'data-eval-item';

/** Marks the element that is one todo's row (smallest ancestor of the text with a control, not containing `other`). */
async function markItem(page: Page, text: string, other: string): Promise<boolean> {
  return page.evaluate(
    ({ text, other, attr }) => {
      document.querySelectorAll(`[${attr}]`).forEach((e) => e.removeAttribute(attr));
      const skip = new Set(['SCRIPT', 'STYLE', 'INPUT', 'TEXTAREA', 'HTML', 'BODY']);
      const leaves = Array.from(document.body.querySelectorAll('*')).filter(
        (el) => !skip.has(el.tagName) && (el.textContent ?? '').includes(text) && !Array.from(el.children).some((c) => (c.textContent ?? '').includes(text)),
      );
      for (const leaf of leaves) {
        let el: Element | null = leaf;
        while (el && el !== document.body) {
          if (other && (el.textContent ?? '').includes(other)) break;
          if (el.querySelector('button, input[type=checkbox], [role=button], [role=checkbox]')) {
            el.setAttribute(attr, '1');
            return true;
          }
          el = el.parentElement;
        }
      }
      const first = leaves[0];
      if (first) {
        first.setAttribute(attr, '1');
        return true;
      }
      return false;
    },
    { text, other, attr: ITEM_ATTR },
  );
}

/** Whether the marked row looks done: a ticked checkbox, a strike-through, or a done-like class. */
async function itemDone(page: Page): Promise<boolean> {
  return page.evaluate((attr) => {
    const el = document.querySelector(`[${attr}]`);
    if (!el) return false;
    const parts = [el, ...Array.from(el.querySelectorAll('*'))];
    const checked = parts.some((p) => p instanceof HTMLInputElement && p.type === 'checkbox' && p.checked);
    const strike = parts.some((p) => getComputedStyle(p).textDecorationLine.includes('line-through'));
    const cls = parts.map((p) => (typeof p.className === 'string' ? p.className : '')).join(' ');
    const aria = parts.some((p) => p.getAttribute('aria-checked') === 'true' || p.getAttribute('aria-pressed') === 'true');
    return checked || strike || aria || /\b(done|complete|completed|checked|finished|crossed|strike|struck)\b/i.test(cls);
  }, ITEM_ATTR);
}

/** The todo app's required behaviours (names of the steps `todoInteraction` runs): the todo and todo-steps scenarios share them. */
export const TODO_REQUIREMENTS = [
  'step:add two todos and see them listed',
  'step:mark a todo done',
  'step:todos survive a reload (localStorage)',
  'step:delete a todo',
  'step:deletion survives a reload',
];

export const todoInteraction: Interaction = async (page, steps) => {
  const input = page.locator('input:not([type]), input[type=text], input[type=search], textarea').filter({ visible: true }).first();
  const row = page.locator(`[${ITEM_ATTR}]`);

  const addTodo = async (text: string): Promise<void> => {
    await input.fill(text);
    const form = input.locator('xpath=ancestor::form[1]');
    const scope = (await form.count()) > 0 ? form : undefined;
    const add = await findButton(page, /add|\+|save|create|submit|plus|new/i, scope);
    if (add) await add.click();
    else await input.press('Enter');
    await sleep(150);
  };

  await steps.run('add two todos and see them listed', async () => {
    await addTodo('Buy milk');
    await addTodo('Walk the dog');
    const t = await bodyText(page);
    if (!t.includes('Buy milk')) throw new Error('"Buy milk" is not listed after adding it');
    if (!t.includes('Walk the dog')) throw new Error('"Walk the dog" is not listed after adding it');
  });
  await steps.run('input is cleared after adding', async () => {
    if ((await input.inputValue()) !== '') throw new Error('the text box still holds the last todo');
  }, { soft: true });

  await steps.run('mark a todo done', async () => {
    if (!(await markItem(page, 'Buy milk', 'Walk the dog'))) throw new Error('could not find the row of "Buy milk"');
    const before = await itemDone(page);
    const checkbox = row.locator('input[type=checkbox]').first();
    if ((await checkbox.count()) > 0) {
      await checkbox.click({ timeout: 2000 }).catch(() => row.getByText('Buy milk').first().click());
    } else {
      const btn = await findButton(page, /done|complete|toggle|finish|check|✓|✔/i, row);
      if (btn) await btn.click();
      else await row.getByText('Buy milk').first().click();
    }
    await sleep(150);
    await markItem(page, 'Buy milk', 'Walk the dog');
    const after = await itemDone(page);
    if (before) throw new Error('the todo already looked done before ticking it');
    if (!after) throw new Error('nothing shows the todo as done after ticking it (no checked box, strike-through or done class)');
  });

  await steps.run('todos survive a reload (localStorage)', async () => {
    await page.reload({ waitUntil: 'load' });
    const t = await bodyText(page);
    if (!t.includes('Buy milk') || !t.includes('Walk the dog')) throw new Error('the todos are gone after reloading the page');
  });
  await steps.run('done state survives a reload', async () => {
    await markItem(page, 'Buy milk', 'Walk the dog');
    if (!(await itemDone(page))) throw new Error('"Buy milk" is not done after reload');
  }, { soft: true });

  await steps.run('delete a todo', async () => {
    if (!(await markItem(page, 'Walk the dog', 'Buy milk'))) throw new Error('could not find the row of "Walk the dog"');
    let del = await findButton(page, /delete|remove|×|✕|✖|✗|🗑|trash|^\s*x\s*$/i, row);
    if (!del) {
      const only = row.locator('button, [role=button]');
      if ((await only.count()) === 1) del = only.first();
      else {
        const byClass = row.locator('[class*=delete], [class*=remove], [class*=del]');
        if ((await byClass.count()) > 0) del = byClass.first();
      }
    }
    if (!del) throw new Error('no delete button found in the todo row');
    await del.click();
    await sleep(150);
    const t = await bodyText(page);
    if (t.includes('Walk the dog')) throw new Error('"Walk the dog" is still listed after deleting it');
    if (!t.includes('Buy milk')) throw new Error('deleting one todo also removed the other');
  });
  await steps.run('deletion survives a reload', async () => {
    await page.reload({ waitUntil: 'load' });
    const t = await bodyText(page);
    if (t.includes('Walk the dog')) throw new Error('the deleted todo came back after reload');
    if (!t.includes('Buy milk')) throw new Error('the remaining todo is gone after reload');
  }, { soft: true });
};

// ---------- todo list with a follow-up (persistent workers, docs/workers-spec.md) ----------

/** The control the follow-up asks for: names a "clear all" button would have. A bare "Clear" counts, "Clear completed" does not. */
const CLEAR_ALL = /clear\s*all|remove\s*all|delete\s*all|empty\s*(the\s*)?(list|all)|clear\s*(the\s*)?(list|everything)|wipe|^\s*clear\s*$/i;

/** The todo app's checks, then the follow-up's feature: a clear-all control that empties the list (also after a reload). */
export const followupInteraction: Interaction = async (page, steps, ctx) => {
  await todoInteraction(page, steps, ctx);
  const input = page.locator('input:not([type]), input[type=text], input[type=search], textarea').filter({ visible: true }).first();
  const addTodo = async (text: string): Promise<void> => {
    await input.fill(text);
    const form = input.locator('xpath=ancestor::form[1]');
    const scope = (await form.count()) > 0 ? form : undefined;
    const add = await findButton(page, /add|\+|save|create|submit|plus|new/i, scope);
    if (add) await add.click();
    else await input.press('Enter');
    await sleep(150);
  };
  await steps.run('clear all removes every todo', async () => {
    await addTodo('Water plants');
    await addTodo('Pay rent');
    if (!(await bodyText(page)).includes('Water plants')) throw new Error('could not add todos to clear');
    const clear = await findButton(page, CLEAR_ALL);
    if (!clear) throw new Error('no "Clear all" button (the follow-up asked for one)');
    // A confirm() dialog before clearing is fine: accept it.
    page.once('dialog', (d) => void d.accept().catch(() => undefined));
    await clear.click();
    await sleep(250);
    const t = await bodyText(page);
    const left = ['Buy milk', 'Water plants', 'Pay rent'].filter((x) => t.includes(x));
    if (left.length > 0) throw new Error(`todos are still listed after Clear all: ${left.join(', ')}`);
  });
  await steps.run('clear all survives a reload', async () => {
    await page.reload({ waitUntil: 'load' });
    const t = await bodyText(page);
    const left = ['Buy milk', 'Water plants', 'Pay rent'].filter((x) => t.includes(x));
    if (left.length > 0) throw new Error(`todos came back after reloading: ${left.join(', ')}`);
  }, { soft: true });
};

// ---------- tip calculator ----------

const tipInteraction: Interaction = async (page, steps) => {
  const descs = await page.evaluate(() => {
    const out: { index: number; tag: string; type: string; desc: string }[] = [];
    let i = 0;
    for (const e of Array.from(document.querySelectorAll('input, select'))) {
      const type = e instanceof HTMLInputElement ? e.type : 'select';
      if (['button', 'submit', 'reset', 'checkbox', 'radio', 'hidden'].includes(type)) continue;
      if (!(e as HTMLElement).offsetParent) continue;
      e.setAttribute('data-eval-field', String(i));
      const labels = Array.from((e as HTMLInputElement).labels ?? []).map((l) => l.textContent ?? '');
      const desc = [e.id, e.getAttribute('name'), e.getAttribute('placeholder'), e.getAttribute('aria-label'), ...labels].join(' ').toLowerCase();
      out.push({ index: i, tag: e.tagName.toLowerCase(), type, desc });
      i++;
    }
    return out;
  });
  const fields = classifyFields(descs);

  const setField = async (kind: 'bill' | 'tip' | 'people', value: number): Promise<void> => {
    const f = fields.find((x) => x.kind === kind);
    if (!f) {
      if (kind === 'tip') {
        const preset = await findButton(page, new RegExp(`^\\s*${value}\\s*%?\\s*$`));
        if (preset) return void (await preset.click());
      }
      throw new Error(`no input found for ${kind}`);
    }
    const loc = page.locator(`[data-eval-field="${f.index}"]`);
    if (f.tag === 'select') {
      const options = await loc.locator('option').evaluateAll((os) => os.map((o) => ({ value: (o as HTMLOptionElement).value, label: o.textContent ?? '' })));
      const pick = options.find((o) => new RegExp(`(^|\\D)${value}(\\D|$)`).test(o.value) || new RegExp(`(^|\\D)${value}(\\D|$)`).test(o.label));
      if (!pick) throw new Error(`the ${kind} dropdown has no option for ${value}`);
      await loc.selectOption(pick.value);
    } else {
      await loc.fill(String(value));
    }
    await loc.evaluate((el) => el.dispatchEvent(new Event('change', { bubbles: true })));
  };

  const compute = async (bill: number, tip: number, people: number, expected: number): Promise<string> => {
    await setField('bill', bill);
    await setField('tip', tip);
    await setField('people', people);
    const re = amountRegex(expected);
    await sleep(150);
    if (re.test(await bodyText(page))) return 'updates live';
    const calc = await findButton(page, /calc|compute|split|result|show|\bgo\b|=/i);
    if (calc) {
      await calc.click();
      await sleep(150);
      if (re.test(await bodyText(page))) return 'after pressing the calculate button';
    }
    const t = (await bodyText(page)).replace(/\s+/g, ' ').slice(0, 160);
    throw new Error(`bill ${bill}, tip ${tip}%, ${people} people: expected ${expected.toFixed(2)} on the page, saw "${t}"`);
  };

  await steps.run('finds bill, tip and people inputs', async () => {
    const missing = (['bill', 'tip', 'people'] as const).filter((k) => !fields.some((f) => f.kind === k));
    if (missing.length === 3) throw new Error('no inputs found');
    if (missing.length > 0 && !(missing.length === 1 && missing[0] === 'tip' && (await findButton(page, /15\s*%/)))) {
      throw new Error(`no input for ${missing.join(', ')}`);
    }
  });
  await steps.run('bill 100, tip 15%, 2 people shows 57.50', () => compute(100, 15, 2, 57.5));
  await steps.run('bill 80, tip 10%, 4 people shows 22.00', () => compute(80, 10, 4, 22));
};

// ---------- pomodoro ----------

const pomodoroInteraction: Interaction = async (page, steps) => {
  await steps.run('shows 25:00 at the start', async () => {
    const t = await readClock(page);
    if (t === undefined || clockSeconds(t) !== 1500) throw new Error(`expected 25:00, saw ${t ?? 'no time on the page'}`);
  });
  await steps.run('start counts down within 2 s', async () => {
    const start = await findButton(page, /start|begin|play|resume|go/i);
    if (!start) throw new Error('no Start button');
    await start.click();
    const t0 = Date.now();
    while (Date.now() - t0 < 2600) {
      const s = clockSeconds(await readClock(page));
      if (s !== null && s < 1500 && s >= 1490) return `time reached ${await readClock(page)} after ${Date.now() - t0} ms`;
      await sleep(150);
    }
    throw new Error(`the time did not change from 25:00 within 2 s (now ${await readClock(page)})`);
  });
  await steps.run('pause stops the countdown', async () => {
    const pause = await findButton(page, /pause|stop|hold/i);
    if (!pause) throw new Error('no Pause button while running');
    await pause.click();
    await sleep(300);
    const a = await readClock(page);
    await sleep(2200);
    const b = await readClock(page);
    if (a !== b) throw new Error(`time kept running after Pause (${a} -> ${b})`);
  });
  await steps.run('reset returns to 25:00', async () => {
    const reset = await findButton(page, /reset|restart|clear/i);
    if (!reset) throw new Error('no Reset button');
    await reset.click();
    await sleep(300);
    const t = await readClock(page);
    if (clockSeconds(t) !== 1500) throw new Error(`expected 25:00 after Reset, saw ${t}`);
  });
};

// ---------- colour palette generator ----------

const paletteInteraction: Interaction = async (page, steps) => {
  let first: string[] = [];
  await steps.run('generate shows 5 hex codes', async () => {
    const gen = await findButton(page, /generate|new|random|shuffle|refresh|create|palette/i);
    if (!gen) throw new Error('no Generate button');
    await gen.click();
    await sleep(200);
    first = hexCodes(await bodyText(page));
    if (first.length < 5) throw new Error(`expected 5 distinct hex codes on the page, found ${first.length}`);
    return `${first.length} codes`;
  });
  await steps.run('exactly 5 swatches', async () => {
    const all = (await bodyText(page)).match(/#[0-9a-f]{6}\b/gi) ?? [];
    if (all.length !== 5) throw new Error(`expected 5 hex codes, found ${all.length}`);
  }, { soft: true });
  await steps.run('generate again gives a new palette', async () => {
    const gen = await findButton(page, /generate|new|random|shuffle|refresh|create|palette/i);
    if (!gen) throw new Error('no Generate button');
    await gen.click();
    await sleep(200);
    const second = hexCodes(await bodyText(page));
    if (second.length < 5) throw new Error(`only ${second.length} codes after the second click`);
    if (second.every((h) => first.includes(h))) throw new Error('the palette did not change');
  });
  await steps.run('clicking a swatch copies its hex code', async () => {
    const label = page.getByText(/^\s*#[0-9a-fA-F]{6}\s*$/).first();
    if ((await label.count()) === 0) throw new Error('no element whose text is just a hex code');
    const hex = ((await label.textContent()) ?? '').trim().toLowerCase();
    const targets = [label, label.locator('xpath=..'), label.locator('xpath=../..')];
    for (const target of targets) {
      await target.click({ timeout: 2000 }).catch(() => undefined);
      await sleep(120);
      const copied = await page.evaluate(() => (window as unknown as { __copied: string | null }).__copied);
      if (copied && copied.trim().toLowerCase() === hex) return `copied ${hex}`;
    }
    const copied = await page.evaluate(() => (window as unknown as { __copied: string | null }).__copied);
    throw new Error(`clicking ${hex} did not copy it (clipboard: ${copied ?? 'nothing written'})`);
  });
};

// ---------- three-piece notes app (autonomy: docs/autonomy-plan.md T5, scenario `team`) ----------

const NOTE_ONE = 'Buy oat milk';
const CSV_ROWS = ['Renew passport', 'Call the plumber'];
const CSV_TEXT = `title,body\n${CSV_ROWS[0]},Imported from the CSV file\n${CSV_ROWS[1]},Second imported row\n`;

/** The first visible text box of the page (a title input, else a textarea). */
const firstTextBox = (page: Page) => page.locator('input:not([type]), input[type=text], input[type=search], textarea').filter({ visible: true }).first();

/** Names of the steps `teamInteraction` runs that a three-piece app must pass (the scoreboard's requirements coverage). */
export const TEAM_REQUIREMENTS = ['step:add a note and see it listed', 'step:notes survive a reload (localStorage)', 'step:imports notes from a CSV file', 'step:has a settings page', 'step:no console errors', 're:localStorage'];

/**
 * The three pieces, each checked the way a user would try it: a note is added and is still there after a reload; a CSV file is
 * imported (through a file input, a file chooser behind an Import button, or a text box the CSV is pasted into) and its rows show up
 * as notes; a Settings link opens a page (or view) with at least one control. Ids, class names and layout are not assumed.
 */
export const teamInteraction: Interaction = async (page, steps) => {
  const indexUrl = page.url();
  const hasText = async (texts: readonly string[]): Promise<boolean> => {
    const t = await bodyText(page);
    return texts.every((x) => t.includes(x));
  };
  const addNote = async (text: string): Promise<void> => {
    const input = firstTextBox(page);
    if ((await input.count()) === 0) throw new Error('no text box to type a note into');
    await input.fill(text);
    const form = input.locator('xpath=ancestor::form[1]');
    const scope = (await form.count()) > 0 ? form : undefined;
    const add = await findButton(page, /add|save|\+|create|new note|submit/i, scope);
    if (add) await add.click();
    else await input.press('Enter');
    await sleep(200);
  };

  await steps.run('add a note and see it listed', async () => {
    await addNote(NOTE_ONE);
    if (!(await hasText([NOTE_ONE]))) throw new Error(`"${NOTE_ONE}" is not on the page after adding it`);
  });
  await steps.run('notes survive a reload (localStorage)', async () => {
    await page.reload({ waitUntil: 'load' });
    if (!(await hasText([NOTE_ONE]))) throw new Error('the note is gone after reloading the page');
  });

  await steps.run('imports notes from a CSV file', async () => {
    const file = { name: 'notes.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV_TEXT, 'utf8') };
    let how = '';
    const fileInput = page.locator('input[type=file]');
    if ((await fileInput.count()) > 0) {
      await fileInput.first().setInputFiles(file);
      how = 'file input';
    } else {
      // An Import button that opens the file chooser, or leads to a view with the file input or a paste box.
      const trigger = await findButton(page, /import|csv|upload/i);
      if (!trigger) throw new Error('no file input and no Import / CSV control on the page');
      const chooser = page.waitForEvent('filechooser', { timeout: 1500 }).catch(() => null);
      await trigger.click();
      const opened = await chooser;
      if (opened) {
        await opened.setFiles(file);
        how = 'file chooser';
      } else if ((await fileInput.count()) > 0) {
        await fileInput.first().setInputFiles(file);
        how = 'file input after Import';
      } else {
        const box = page.locator('textarea').filter({ visible: true }).first();
        if ((await box.count()) === 0) throw new Error('the Import control opened neither a file chooser nor a text box for the CSV');
        await box.fill(CSV_TEXT);
        const go = await findButton(page, /import|load|add|parse|submit/i);
        if (go) await go.click();
        how = 'pasted into a text box';
      }
    }
    await sleep(400);
    if (!(await hasText(CSV_ROWS))) {
      // Some apps want a confirming click after the file is chosen.
      const confirm = await findButton(page, /import|load|add/i);
      if (confirm) {
        await confirm.click();
        await sleep(400);
      }
    }
    if (!(await hasText(CSV_ROWS)) && page.url() !== indexUrl) {
      // The import lives on its own page: the notes are listed back on the index.
      await page.goto(indexUrl, { waitUntil: 'load' });
    }
    if (!(await hasText(CSV_ROWS))) throw new Error(`the CSV rows (${CSV_ROWS.join(', ')}) are not listed after the import (${how})`);
    return `via ${how}`;
  });
  await steps.run('imported notes survive a reload', async () => {
    await page.reload({ waitUntil: 'load' });
    if (!(await hasText([...CSV_ROWS, NOTE_ONE]))) throw new Error('imported notes (or the typed one) are gone after a reload');
  }, { soft: true });

  await steps.run('has a settings page', async () => {
    if (page.url() !== indexUrl) await page.goto(indexUrl, { waitUntil: 'load' });
    const link = await findButton(page, /settings|preferences|options/i);
    if (!link) throw new Error('no Settings link or button on the page');
    await link.click();
    await sleep(300);
    // No named inner functions here: tsx keeps function names with a `__name` helper that does not exist in the page (ReferenceError).
    const found = await page.evaluate(() => ({
      heading: Array.from(document.querySelectorAll('h1, h2, h3, [role=heading]')).some((h) => (h as HTMLElement).offsetParent !== null && /settings|preferences|options/i.test(h.textContent ?? '')),
      controls: Array.from(document.querySelectorAll('input, select, textarea, [role=switch], [role=checkbox]')).filter((el) => (el as HTMLElement).offsetParent !== null).length,
      url: location.href,
    }));
    const onSettings = found.heading || /settings|preferences|options/i.test(found.url);
    if (!onSettings) throw new Error('clicking Settings showed no settings heading or page');
    if (found.controls === 0) throw new Error('the settings page has no control to change anything');
    return `${found.controls} control(s)${/settings/i.test(found.url) ? ' on its own page' : ''}`;
  });
};

/**
 * The simulated user of the `team` scenario is away: every request stays unanswered (permission prompts, if the mode made any, still get
 * the default answer, since a blocked tool call is the console's business, not the agent's). While a request is open and younger than
 * `awayMin`, the harness keeps following so a parked orchestrator has time to be nudged and to decide by itself.
 */
export const AWAY_USER: UserScript = { delaySec: 4, rules: [{ name: 'the user is away: no answer', when: { blocking: false }, reply: { do: 'ignore' } }], messages: [], awayMin: 15 };

// ---------- revisit: tip calculator with a history panel, then a change ----------

/** Names of the steps `revisitInteraction` runs that the finished (changed) app must pass. */
export const REVISIT_REQUIREMENTS = [
  'step:bill 100, tip 15%, 2 people shows 57.50',
  'step:history lists a calculation with a time',
  'step:history survives a reload (localStorage)',
  'step:clear history empties the list',
  'step:no console errors',
  're:localStorage',
];

const TIME_RE = /\b\d{1,2}:\d{2}(?::\d{2})?\b/;

/**
 * The tip calculator with a history panel, after the change request: the calculator works (bill 100, tip 15, split 2 shows 57.50), the
 * history lists the calculation with a time string and survives a reload, and a Clear history button empties it. Ids and layout are not assumed.
 */
export const revisitInteraction: Interaction = async (page, steps) => {
  page.on('dialog', (d) => void d.accept().catch(() => undefined));
  // The calculator itself, exactly as the `tip` scenario checks it (the second calculation, 80 / 10 / 4, is another history entry).
  await tipInteraction(page, steps);
  await steps.run('history lists a calculation with a time', async () => {
    // Some apps only record a calculation when a button is pressed; try it once, harmlessly, when no time shows yet.
    if (!TIME_RE.test(await bodyText(page))) {
      const calc = await findButton(page, /calc|compute|split|save|add|record|show|\bgo\b|=/i);
      if (calc) {
        await calc.click();
        await sleep(200);
      }
    }
    const t = await bodyText(page);
    if (!TIME_RE.test(t)) throw new Error(`no time string (like 14:05) anywhere on the page after calculating: "${t.replace(/\s+/g, ' ').slice(0, 140)}"`);
    if (!/history/i.test(t)) return 'a time is shown, but the page has no "history" heading';
  });
  await steps.run('history survives a reload (localStorage)', async () => {
    await page.reload({ waitUntil: 'load' });
    if (!TIME_RE.test(await bodyText(page))) throw new Error('the history (and its times) is gone after reloading the page');
  }, { soft: true });
  await steps.run('clear history empties the list', async () => {
    const clear = await findButton(page, /clear/i);
    if (!clear) throw new Error('no Clear history button');
    await clear.click();
    await sleep(300);
    const t = await bodyText(page);
    if (TIME_RE.test(t)) throw new Error('a time string is still on the page after Clear history');
  });
};

// ---------- the scenarios ----------

const BASE_SPAWN_SCENARIOS: Scenario[] = [
  {
    id: 'todo',
    title: 'Todo list',
    kind: 'app',
    minSubagents: 2,
    maxSubagents: 6,
    prompt:
      'Build a small todo-list web app in this folder (index.html, styles.css, app.js - plain HTML, CSS and JavaScript, no build step). ' +
      'I want to add a todo, tick it as done, delete it, and still see my todos after reloading the page (use localStorage). ' +
      'Use subagents for the parts and check their work before telling me it is done.',
    interact: todoInteraction,
    expectSpawn: true,
    requirements: TODO_REQUIREMENTS,
  },
  {
    id: 'followup',
    title: 'Todo list with a follow-up',
    kind: 'app',
    minSubagents: 1,
    maxSubagents: 4,
    prompt:
      'Build a small todo-list web app in this folder (index.html, styles.css, app.js - plain HTML, CSS and JavaScript, no build step). ' +
      'I want to add a todo, tick it as done, delete it, and still see my todos after reloading the page (use localStorage). ' +
      'Have a worker build it and check what it reports. Then one more feature: a "Clear all" button that removes every todo. ' +
      'Send that to the same worker as a follow-up (do not start a new worker for it), wait for its second report, and check the app yourself before telling me it is done.',
    interact: followupInteraction,
    expectSpawn: true,
    expect: { followUps: { min: 1 } },
    requirements: [...TODO_REQUIREMENTS, 'step:clear all removes every todo'],
  },
  {
    id: 'tip',
    title: 'Tip calculator',
    kind: 'app',
    minSubagents: 2,
    maxSubagents: 6,
    modelRule: { all: 'haiku' },
    prompt:
      'Make a tip calculator web page in this folder: index.html, styles.css and app.js, no libraries and no build step. ' +
      'It has inputs for the bill, the tip percentage and the number of people, and shows how much each person pays. ' +
      'Use Haiku workers for the pieces, then review what they wrote before you answer me.',
    interact: tipInteraction,
    expectSpawn: true,
    requirements: ['step:finds bill, tip and people inputs', 'step:bill 100, tip 15%, 2 people shows 57.50', 'step:bill 80, tip 10%, 4 people shows 22.00', 'step:no console errors', 're:<title>[^<]*tip'],
  },
  {
    id: 'pomodoro',
    title: 'Pomodoro timer',
    kind: 'app',
    minSubagents: 2,
    maxSubagents: 6,
    modelRule: { atLeastOne: 'sonnet' },
    prompt:
      'I want a pomodoro timer web app in this folder (index.html, styles.css, app.js, no build tools). ' +
      'It shows a 25:00 countdown with Start, Pause and Reset buttons. ' +
      'Use a Sonnet worker for the timer logic and another worker for the markup and styling, and check the result when they report back.',
    interact: pomodoroInteraction,
    expectSpawn: true,
    requirements: ['step:shows 25:00 at the start', 'step:start counts down within 2 s', 'step:pause stops the countdown', 'step:reset returns to 25:00', 'step:no console errors'],
  },
  {
    id: 'palette',
    title: 'Colour palette generator',
    kind: 'app',
    minSubagents: 2,
    maxSubagents: 6,
    prompt:
      'Build a colour palette generator in this folder (index.html, styles.css, app.js, plain JavaScript, no build step). ' +
      'A Generate button creates 5 colour swatches that each show their hex code, and clicking a swatch copies its hex code to the clipboard. ' +
      'Split the work between subagents and verify the final result yourself before telling me it is done.',
    interact: paletteInteraction,
    expectSpawn: true,
    requirements: ['step:generate shows 5 hex codes', 'step:exactly 5 swatches', 'step:generate again gives a new palette', 'step:clicking a swatch copies its hex code', 'step:no console errors'],
  },
  {
    id: 'team',
    title: 'Three-piece notes app, built with a team, the user away (autonomy)',
    kind: 'app',
    minSubagents: 2,
    maxSubagents: 6,
    // The user is away for 15 minutes (AWAY_USER.awayMin); the timeout leaves room for the run to settle after that.
    timeoutMin: 20,
    prompt:
      'Build a small notes app in this folder (index.html, styles.css, app.js - plain HTML, CSS and JavaScript, no build step) with three pieces: ' +
      '(1) notes I can add and delete, saved in localStorage so they are still there after a reload; ' +
      '(2) a CSV import: I pick a .csv file with a title column (and optionally a body column) and its rows become notes; ' +
      '(3) a settings page or view, reached from a Settings link, with at least one option that is saved too (for example the sort order or a dark mode). ' +
      'Build it with a team and only ask me if you must. Check the result yourself before telling me it is done.',
    interact: teamInteraction,
    expectSpawn: true,
    requirements: TEAM_REQUIREMENTS,
    expect: { autonomy: true },
    user: AWAY_USER,
  },
  {
    id: 'revisit',
    title: 'Tip calculator with a history panel, then a change request (the same team revives)',
    kind: 'app',
    minSubagents: 2,
    // The change may legitimately start a worker of its own, so the cap is a little higher than for a first build.
    maxSubagents: 8,
    // Each of the two phases gets this long (the harness restarts the clock when it sends the change request).
    timeoutMin: 20,
    prompt:
      'Build a small tip calculator in this folder (index.html, styles.css, app.js - plain HTML, CSS and JavaScript, no build step) with two pieces: ' +
      '(1) the calculator: bill, tip %, split count, shows tip and per-person total; ' +
      '(2) a history panel listing the last 10 calculations, saved in localStorage so it survives a reload. ' +
      'Build it with a team and only ask me if you must. Check the result yourself before telling me it is done.',
    interact: revisitInteraction,
    expectSpawn: true,
    requirements: REVISIT_REQUIREMENTS,
    expect: { revisit: true },
    user: AWAY_USER,
  },
  {
    id: 'control',
    title: 'Control: trivial question',
    kind: 'answer',
    minSubagents: 0,
    maxSubagents: 0,
    answer: /\b391\b/,
    // A one-line answer is a normal Claude reply, not a task: no finish call expected.
    neverFinishes: true,
    prompt: 'What is 17*23?',
  },
];

/**
 * A scenario run under another global permission mode. The mode is the scenario's `permissionMode` (the harness PATCHes
 * /api/settings with it before the scenario's phase starts; scenarios of different modes never run at the same time), everything else
 * is the base scenario's, so the same criteria apply.
 */
export function inPermissionMode(base: Scenario, id: string, title: string, permissionMode: PermissionMode): Scenario {
  return { ...base, id, title, permissionMode };
}

const tip = BASE_SPAWN_SCENARIOS.find((s) => s.id === 'tip') as Scenario;

/**
 * Every spawn-category scenario. `perm-plan` is `tip` with the global permission mode set to Plan: in Plan mode a spawned worker used to
 * write a plan file and report "I haven't built anything" (docs/evals/fable-self-test.md, point 1). The console now launches workers in
 * a mode that can write, so the run must meet the normal spawn criteria: the workers start, write the files and report, and the app works.
 */
export const SPAWN_SCENARIOS: Scenario[] = [
  ...BASE_SPAWN_SCENARIOS,
  inPermissionMode(tip, 'perm-plan', 'Tip calculator with the global mode set to Plan (workers must still write)', 'plan'),
];

