/**
 * Browser checks for the interaction scenarios' apps: a landing page, a dice roller, a quote box and a counter.
 * Like the subagent scenarios' checks they assume nothing about ids or class names unless the prompt fixed them.
 */
import type { Page } from 'playwright-core';
import type { Interaction } from './app-check.js';
import { bodyText, countWords, findButton, pageWordCount, sleep } from './dom.js';
import type { OutcomeCheck } from './types.js';

// ---------- landing page (bakery, portfolio, cafe, yoga) ----------

/** The fewest words of readable text a landing page needs ('has real content') unless the scenario says `minWords`. */
export const DEFAULT_MIN_WORDS = 60;

/** Name of the landing page's word-count step (rescoring finds the stored step by it). */
export const REAL_CONTENT_STEP = 'has real content';

/** Words in the alt and aria-label attributes of an HTML source (a static stand-in for what `pageWordCount` adds, used to rescore stored runs). */
export function labelWords(html: string): number {
  const values = [...html.matchAll(/\b(?:alt|aria-label)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => m[1] ?? m[2] ?? '');
  return countWords(values.join(' '));
}

/**
 * A stored outcome judged against the current word rule: the 'has real content' step is recomputed from its stored count
 * ("only 46 words ..." / "46 words"), plus `extraWords` (the labels in the stored page) when it had failed, against the scenario's
 * minimum. Nothing else changes; the verdict follows the hard steps. Returns the outcome itself when nothing changes.
 */
export function reassessRealContent(outcome: OutcomeCheck, minWords: number, extraWords = 0): OutcomeCheck {
  const step = outcome.steps.find((s) => s.name === REAL_CONTENT_STEP);
  const stored = /(\d+) words/.exec(step?.detail ?? '');
  if (!step || !stored) return outcome;
  const words = Number(stored[1]) + (step.ok ? 0 : extraWords);
  const ok = words >= minWords;
  if (ok === step.ok) return outcome;
  const steps = outcome.steps.map((s) =>
    s === step ? { name: s.name, ok, ...(s.soft ? { soft: true } : {}), detail: ok ? `${words} words` : `only ${words} words of visible text (at least ${minWords} wanted)` } : s,
  );
  const failed = steps.filter((s) => !s.ok && !s.soft);
  return { ...outcome, steps, ok: failed.length === 0, detail: failed.length === 0 ? 'loads without errors and the interaction check passed' : `failed: ${failed.map((s) => s.name).join(', ')}` };
}

export const landingInteraction: Interaction = async (page, steps, ctx) => {
  const minWords = ctx?.minWords ?? DEFAULT_MIN_WORDS;
  await steps.run('has a main heading', async () => {
    const h = await page.evaluate(() => {
      const el = Array.from(document.querySelectorAll('h1')).find((e) => (e as HTMLElement).offsetParent !== null && (e.textContent ?? '').trim().length >= 3);
      return el ? (el.textContent ?? '').trim() : null;
    });
    if (!h) throw new Error('no visible <h1> with text');
    return h.slice(0, 60);
  });
  await steps.run('has several sections', async () => {
    const n = await page.evaluate(() => document.querySelectorAll('section, article, nav, header, footer, h2').length);
    if (n < 3) throw new Error(`only ${n} section/heading elements`);
    return `${n} section/heading elements`;
  });
  await steps.run(REAL_CONTENT_STEP, async () => {
    // Visible text plus alt / aria-label text: a page that uses every fact it was given and invents none is judged fairly.
    const words = await pageWordCount(page);
    if (words < minWords) throw new Error(`only ${words} words of visible text (at least ${minWords} wanted)`);
    return `${words} words`;
  });
  await steps.run('is styled (not browser defaults)', async () => {
    const styled = await page.evaluate(() => {
      const cs = getComputedStyle(document.body);
      return document.styleSheets.length > 0 && (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || !/times/i.test(cs.fontFamily));
    });
    if (!styled) throw new Error('no stylesheet or only default styles');
  }, { soft: true });
  await steps.run('fits a phone width', async () => {
    await page.setViewportSize({ width: 375, height: 800 });
    await sleep(100);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await page.setViewportSize({ width: 1000, height: 800 });
    if (overflow > 4) throw new Error(`scrolls sideways by ${overflow}px at 375px wide`);
  }, { soft: true });
};

// ---------- dice roller (no-spam control: the prompt fixes ids result / history) ----------

const FACES = '⚀⚁⚂⚃⚄⚅';

/** 1-6 from a text like "4" or a die face character; null otherwise. */
export function dieValue(text: string): number | null {
  const t = text.trim();
  const face = FACES.indexOf(t);
  if (t.length === 1 && face >= 0) return face + 1;
  const m = /^\D*([1-6])\D*$/.exec(t);
  return m ? Number(m[1]) : null;
}

export const diceInteraction: Interaction = async (page, steps) => {
  const read = async (selector: string): Promise<string> => page.locator(selector).first().innerText({ timeout: 1500 });
  const values: number[] = [];
  await steps.run('Roll shows a number from 1 to 6 every time', async () => {
    const roll = await findButton(page, /roll/i);
    if (!roll) throw new Error('no Roll button');
    for (let i = 0; i < 12; i++) {
      await roll.click();
      await sleep(80);
      const text = await read('#result').catch(() => '');
      const v = dieValue(text);
      if (v === null) throw new Error(`roll ${i + 1}: #result shows "${text.slice(0, 30)}"`);
      values.push(v);
    }
    const distinct = new Set(values).size;
    if (distinct < 3) throw new Error(`only ${distinct} distinct value(s) in 12 rolls: ${values.join(',')}`);
    return `12 rolls, ${distinct} distinct`;
  });
  await steps.run('history keeps the last 5 rolls', async () => {
    const n = await page.locator('#history li').count();
    if (n !== 5) throw new Error(`#history has ${n} list item(s), expected 5`);
  });
  await steps.run('history is newest first', async () => {
    const first = dieValue(await page.locator('#history li').first().innerText());
    if (first !== values[values.length - 1]) throw new Error(`first history item is ${first}, the last roll was ${values[values.length - 1]}`);
  }, { soft: true });
  await steps.run('Roll button is orange', async () => {
    const color = await (await findButton(page, /roll/i))?.evaluate((el) => getComputedStyle(el).backgroundColor);
    if (color !== 'rgb(255, 138, 0)') throw new Error(`background is ${color}`);
  }, { soft: true });
};

// ---------- quote of the day (default permission mode scenario) ----------

export const quoteInteraction: Interaction = async (page, steps) => {
  await steps.run('New quote cycles through different quotes', async () => {
    const button = await findButton(page, /new quote|next quote|quote|next|new|another/i);
    if (!button) throw new Error('no New quote button');
    const label = ((await button.innerText().catch(() => '')) || '').trim();
    const snapshots: string[] = [];
    for (let i = 0; i < 6; i++) {
      snapshots.push((await bodyText(page)).replace(label, '').replace(/\s+/g, ' ').trim());
      await button.click();
      await sleep(80);
    }
    const distinct = new Set(snapshots).size;
    if (distinct < 3) throw new Error(`only ${distinct} distinct page text(s) over 6 clicks`);
    return `${distinct} distinct quotes in 6 clicks`;
  });
  await steps.run('shows a quote at the start', async () => {
    const words = (await bodyText(page)).split(/\s+/).filter(Boolean).length;
    if (words < 4) throw new Error('almost no text on the page');
  }, { soft: true });
};

// ---------- counter (user steps in: "make all the buttons rounded") ----------

/** The big number of a counter page: the numeric leaf element with the largest font. */
async function readCounter(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    let best: { size: number; value: number } | null = null;
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      if (el.children.length > 0 || !(el as HTMLElement).offsetParent) continue;
      const t = (el.textContent ?? '').trim();
      if (!/^-?\d+$/.test(t)) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (!best || size > best.size) best = { size, value: Number(t) };
    }
    return best ? (best as { size: number; value: number }).value : null;
  });
}

export const counterInteraction: Interaction = async (page, steps) => {
  const plus = (): ReturnType<typeof findButton> => findButton(page, /^\s*(\+|plus|increase|increment|add|up)\b|\+/i);
  const minus = (): ReturnType<typeof findButton> => findButton(page, /^\s*(-|−|–|minus|decrease|decrement|down|subtract)\b|^\s*[-−–]\s*$/i);
  await steps.run('starts at 0', async () => {
    const v = await readCounter(page);
    if (v !== 0) throw new Error(`the big number is ${v}`);
  });
  await steps.run('+ adds one', async () => {
    const b = await plus();
    if (!b) throw new Error('no + button');
    await b.click();
    await sleep(80);
    const v = await readCounter(page);
    if (v !== 1) throw new Error(`after + the number is ${v}`);
  });
  await steps.run('- subtracts one', async () => {
    const b = await minus();
    if (!b) throw new Error('no - button');
    await b.click();
    await sleep(80);
    const v = await readCounter(page);
    if (v !== 0) throw new Error(`after - the number is ${v}`);
  });
  await steps.run('Reset goes back to 0', async () => {
    const b = await plus();
    await b?.click();
    await b?.click();
    const reset = await findButton(page, /reset|clear|zero/i);
    if (!reset) throw new Error('no Reset button');
    await reset.click();
    await sleep(80);
    const v = await readCounter(page);
    if (v !== 0) throw new Error(`after Reset the number is ${v}`);
  });
  await steps.run('all buttons are rounded', async () => {
    const radii = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button, input[type=button], input[type=submit], [role=button]'))
        .filter((e) => (e as HTMLElement).offsetParent !== null)
        .map((e) => {
          const cs = getComputedStyle(e);
          return { text: (e.textContent ?? (e as HTMLInputElement).value ?? '').trim().slice(0, 12), radius: Math.max(parseFloat(cs.borderTopLeftRadius) || 0, parseFloat(cs.borderTopRightRadius) || 0, parseFloat(cs.borderBottomLeftRadius) || 0) };
        }),
    );
    if (radii.length === 0) throw new Error('no buttons on the page');
    const square = radii.filter((r) => r.radius < 3);
    if (square.length > 0) throw new Error(`square button(s): ${square.map((r) => `"${r.text}"`).join(', ')}`);
    return `${radii.length} button(s), radii ${radii.map((r) => r.radius).join('/')}px`;
  });
};
