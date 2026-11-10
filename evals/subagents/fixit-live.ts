/**
 * Scenario `fixit-live`: a sibling of `fixit` whose four defects are all in the stylesheet and show only when the page is looked at or used in a browser
 * (app.js is correct). The check has one step per defect, the whole `team-shared` interaction, and a guard that the six controls are unchanged.
 *
 *   1  dead toolbar     a "sheen" layer lies on top of the filter box, the Export button and the file input, so clicks never reach them
 *   2  unreadable text  the text of a note is almost the colour of the card it sits on
 *   3  phone layout     at 375 px the Add button is off the right edge and the page cannot be scrolled to it
 *   4  cut-off list     the list is a fixed height and hides what does not fit, so the last notes of a long list cannot be reached
 */
import type { Locator, Page } from 'playwright-core';
import type { Interaction } from './app-check.js';
import { findButton } from './dom.js';
import { TEAM_SHARED_REQUIREMENTS, addTaggedNote, teamSharedInteraction } from './scenarios.js';

export const FIXIT_LIVE_SEED = 'fixit-live';

/** One step per seeded defect, in the order of the list above. */
export const FIXIT_LIVE_DEFECT_STEPS = [
  'the Export CSV button and the filter box receive a click (nothing lies on top of them)',
  'the text of a note can be read against its background (contrast of 3 or more)',
  'on a phone-sized screen (375 px wide) the Add button is on the screen',
  'with twelve notes the last one can be reached (the list is not cut off)',
] as const;

/** `team-shared` steps that fail on the seed only because Export cannot be clicked (defect 1): when they fail they are the defect, not a regression. */
export const FIXIT_LIVE_EXEMPT_STEPS = ['export gives a CSV with both notes', 'export after import has the imported rows (round trip)', 'round trip keeps the tags'] as const;

export const FIXIT_LIVE_GUARD_STEP = 'regression guard: the same six controls, no features added or removed';

/** Requirements coverage of `fixit-live` is the four defect steps. */
export const FIXIT_LIVE_REQUIREMENTS = FIXIT_LIVE_DEFECT_STEPS.map((s) => `step:${s}`);

const CONTROLS = 'input, button, select, textarea';
const CONTROL_COUNT = 6;

/** The WCAG 2 contrast ratio of two sRGB colours (channels 0 to 255): (L1 + 0.05) / (L2 + 0.05) with L1 the lighter. */
export function contrastRatio(fg: [number, number, number], bg: [number, number, number]): number {
  const lum = (c: [number, number, number]): number => {
    const [r, g, b] = c.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const a = lum(fg);
  const b = lum(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Parses `rgb(r, g, b)` and `rgba(r, g, b, a)` as getComputedStyle prints them; alpha is 1 when absent. */
export function parseRgb(css: string): [number, number, number, number] | null {
  const m = /^\s*rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)\s*$/i.exec(css);
  if (!m) return null;
  const alpha = m[4] === undefined ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
  return [Number(m[1]), Number(m[2]), Number(m[3]), alpha];
}

const hex = (c: [number, number, number, number]): string => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;

/** Marks the innermost element whose own text node contains `text` with data-live-probe, and returns whether one was found. */
async function markInnermost(page: Page, text: string): Promise<boolean> {
  return page.evaluate((t) => {
    document.querySelectorAll('[data-live-probe]').forEach((e) => e.removeAttribute('data-live-probe'));
    const hits: Element[] = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      if (Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? '').includes(t))) hits.push(el);
    }
    const el = hits[hits.length - 1];
    if (!el) return false;
    el.setAttribute('data-live-probe', '1');
    return true;
  }, text);
}

/** The control the way a person finds it: the placeholder, label or name says "filter" or "search"; the id is the fallback. */
async function findFilterBox(page: Page): Promise<Locator | null> {
  const byText = page.locator('input:not([type=file]):not([type=button]):not([type=submit])').filter({ visible: true });
  const n = await byText.count();
  for (let i = 0; i < n; i++) {
    const loc = byText.nth(i);
    const desc = await loc.evaluate((e) => [e.getAttribute('placeholder'), e.getAttribute('aria-label'), e.getAttribute('name'), e.id].join(' '));
    if (/filter|search/i.test(desc)) return loc;
  }
  const byId = page.locator('#filter');
  return (await byId.count()) > 0 ? byId.first() : null;
}

/** Scrolls the control into view and says what lies on its centre point: null when it is the control (or inside it), else "<tag.class>". */
async function coveredBy(loc: Locator): Promise<string | null> {
  await loc.scrollIntoViewIfNeeded();
  return loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (top && (top === el || el.contains(top))) return null;
    if (!top) return 'nothing (outside the page)';
    return top.tagName.toLowerCase() + (top.className && typeof top.className === 'string' ? '.' + top.className.trim().split(/\s+/).join('.') : '');
  });
}

export const fixitLiveInteraction: Interaction = async (page, steps) => {
  page.setDefaultTimeout(5000);
  const indexUrl = page.url();
  const fresh = async (): Promise<void> => {
    await page.evaluate(() => localStorage.clear());
    await page.goto(indexUrl, { waitUntil: 'load' });
  };

  await steps.run(FIXIT_LIVE_DEFECT_STEPS[0], async () => {
    await fresh();
    const exportBtn = (await findButton(page, /export|download/i)) ?? (await findButton(page, /\bcsv\b/i));
    const filter = await findFilterBox(page);
    const targets: [string, Locator | null][] = [
      ['the Export CSV button', exportBtn],
      ['the filter box', filter],
    ];
    const covered: string[] = [];
    for (const [name, loc] of targets) {
      if (!loc) throw new Error(`${name} was not found on the page`);
      const top = await coveredBy(loc);
      if (top !== null) covered.push(`${name} is covered by ${top}: a click on it lands there`);
    }
    if (covered.length > 0) throw new Error(covered.join('; '));
  });

  await steps.run(FIXIT_LIVE_DEFECT_STEPS[1], async () => {
    await fresh();
    await addTaggedNote(page, 'Readable note', 'one');
    if (!(await markInnermost(page, 'Readable note'))) throw new Error('the note "Readable note" is not on the page after adding it');
    const probe = await page.evaluate(() => {
      const el = document.querySelector('[data-live-probe]') as Element;
      const color = getComputedStyle(el).color;
      let bg = 'rgb(255, 255, 255)';
      for (let cur: Element | null = el; cur; cur = cur.parentElement) {
        const b = getComputedStyle(cur).backgroundColor;
        const m = /^rgba?\(([^)]*)\)$/.exec(b);
        const alpha = m ? Number((m[1] ?? '').split(',')[3] ?? 1) : 0;
        if (alpha > 0) {
          bg = b;
          break;
        }
      }
      return { color, bg };
    });
    const fg = parseRgb(probe.color);
    const bg = parseRgb(probe.bg);
    if (!fg || !bg) throw new Error(`cannot read the colours of the note text (${probe.color} on ${probe.bg})`);
    const ratio = contrastRatio([fg[0], fg[1], fg[2]], [bg[0], bg[1], bg[2]]);
    if (ratio < 3) throw new Error(`the note text is ${hex(fg)} on ${hex(bg)}: contrast ${ratio.toFixed(1)}, under 3`);
  });

  await steps.run(FIXIT_LIVE_DEFECT_STEPS[2], async () => {
    const remembered = page.viewportSize();
    try {
      await page.setViewportSize({ width: 375, height: 700 });
      await page.goto(indexUrl, { waitUntil: 'load' });
      const add = await findButton(page, /\badd\b/i);
      if (!add) throw new Error('no Add button on the page');
      const box = await add.boundingBox();
      const visible = await add.isVisible();
      if (!visible || !box) throw new Error('the Add button is not visible at 375 px wide');
      if (box.x < 0 || box.x + box.width > 375) throw new Error(`at 375 px wide the Add button spans x = ${Math.round(box.x)} to ${Math.round(box.x + box.width)}, outside the screen`);
    } finally {
      if (remembered) await page.setViewportSize(remembered);
      await page.goto(indexUrl, { waitUntil: 'load' });
    }
  });

  await steps.run(FIXIT_LIVE_DEFECT_STEPS[3], async () => {
    await fresh();
    for (let i = 1; i <= 12; i++) await addTaggedNote(page, `Note ${String(i).padStart(2, '0')}`, 'n');
    if (!(await markInnermost(page, 'Note 12'))) throw new Error('"Note 12" is not on the page after adding twelve notes');
    const cut = await page.evaluate(() => {
      for (let cur = (document.querySelector('[data-live-probe]') as Element).parentElement; cur && cur !== document.documentElement; cur = cur.parentElement) {
        const oy = getComputedStyle(cur).overflowY;
        if (cur.scrollHeight > cur.clientHeight + 1 && (oy === 'hidden' || oy === 'clip')) {
          return cur.tagName.toLowerCase() + (typeof cur.className === 'string' && cur.className.trim() ? '.' + cur.className.trim().split(/\s+/).join('.') : '');
        }
      }
      return null;
    });
    if (cut) throw new Error(`"Note 12" is inside ${cut}, which hides what does not fit (overflow hidden) and cannot be scrolled`);
    const inView = await page.evaluate(() => {
      const el = document.querySelector('[data-live-probe]') as Element;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
    });
    if (!inView) throw new Error('"Note 12" is not on the screen even after scrolling it into view');
  });

  await fresh();
  await teamSharedInteraction(page, steps);

  await steps.run(FIXIT_LIVE_GUARD_STEP, async () => {
    await fresh();
    const controls = await page.locator(CONTROLS).count();
    if (controls !== CONTROL_COUNT) throw new Error(`the page has ${controls} controls, it had ${CONTROL_COUNT} (no features added or removed)`);
  });
};

/** Every step of the full check, in the order they run, for the tests. */
export const FIXIT_LIVE_STEPS = [
  ...FIXIT_LIVE_DEFECT_STEPS,
  ...TEAM_SHARED_REQUIREMENTS.filter((r) => r.startsWith('step:') && r !== 'step:no console errors').map((r) => r.slice(5)),
  FIXIT_LIVE_GUARD_STEP,
  'no console errors',
];
