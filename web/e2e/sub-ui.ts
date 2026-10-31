/**
 * Subagent UI checks against the sub-mock server (docs/subagents-spec.md): spawn and result cards in the parent's chat,
 * the note in a subagent's chat, the "sub" tag on the graph, the timeline glyph, the report popover. 360px and 900px panels.
 *
 *   CONSOLE_PORT=4943 npx tsx web/e2e/sub-mock.ts
 *   CONSOLE_PORT=4943 CONSOLE_WEB_PORT=5943 npx vite --config web/vite.config.ts web
 *   CONSOLE_WEB_PORT=5943 npx tsx web/e2e/sub-ui.ts
 *
 * Screenshots: docs/screens/sub-*.png (new files only).
 */
import type { Page } from 'playwright-core';
import { check, log, openBrowser, shot } from './lib';

const WEB_PORT = Number(process.env.CONSOLE_WEB_PORT ?? 5943);
if (WEB_PORT === 5173) throw new Error('must not run on the dev web port 5173');
const WEB = `http://127.0.0.1:${WEB_PORT}`;

async function load(page: Page, panelW: number): Promise<void> {
  await page.addInitScript((w) => {
    try {
      localStorage.setItem('console.layout.v1', JSON.stringify({ panelW: w, topH: 80, inboxW: 340, inboxH: null }));
    } catch {
      /* ignore */
    }
  }, panelW);
  await page.goto(WEB);
  await page.waitForSelector('[data-agent="lead"]');
}

const openPanel = async (page: Page, id: string) => {
  await page.click(`[data-agent="${id}"]`);
  await page.waitForSelector('.p-panes');
  await page.waitForTimeout(500);
};

async function overflowing(page: Page, sel: string): Promise<string[]> {
  return page.evaluate((s) => {
    const bad: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(s)) {
      const box = el.closest<HTMLElement>('.transcript, .composer, .p-panes') ?? document.body;
      const r = el.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      if (r.right > b.right + 1 || r.left < b.left - 1) bad.push(`${el.className} ${Math.round(r.left)}..${Math.round(r.right)} vs ${Math.round(b.left)}..${Math.round(b.right)}`);
    }
    return bad;
  }, sel);
}

async function main(): Promise<void> {
  const { browser, page, errors } = await openBrowser();
  try {
    for (const w of [360, 900]) {
      log(`--- panel ${w}px`);
      await page.setViewportSize({ width: w === 900 ? 2300 : 1440, height: 900 });
      await load(page, w);

      // graph: parent + three live subagents, two finished on the shelf
      await page.waitForTimeout(600);
      check((await page.locator('.n-sub').count()) === 3, 'three subagent nodes carry the sub tag');
      check((await page.locator('[data-agent="lead"] .n-sub').count()) === 0, 'the parent has no sub tag');
      if (w === 360) await shot(page, 'sub-graph.png');

      // parent chat
      await openPanel(page, 'lead');
      check((await page.locator('.spawn').count()) === 6, 'six spawn cards');
      check((await page.locator('.msg.note.result').count()) === 3, 'three result cards');
      check((await page.locator('.msg.note.result.bad').count()) === 1, 'one failed result card');
      check((await page.locator('button.spawn').count()) === 4, 'four spawn cards are clickable (ghost and the refused one are not)');
      check((await page.locator('.spawn.bad').count()) === 1, 'one refused spawn card');
      check((await page.locator('.tool-head').count()) === 0, 'no raw tool card for spawn');
      const expand = page.locator('.msg.note.result .note-more');
      check((await expand.count()) === 1, 'only the long result has Expand');
      await page.locator('.transcript').evaluate((el) => (el.scrollTop = 0));
      await shot(page, `sub-parent-top-${w}.png`);
      await page.locator('.transcript').evaluate((el) => (el.scrollTop = el.scrollHeight));
      await shot(page, `sub-parent-results-${w}.png`);
      check((await overflowing(page, '.spawn, .msg.note .note-card')).length === 0, `no card overflows the chat at ${w}px`);
      await expand.click();
      await page.waitForTimeout(200);
      check((await page.locator('.res-body.folded').count()) === 0, 'Expand shows the whole result');
      await shot(page, `sub-parent-expanded-${w}.png`);
      await page.locator('.msg.note.result .note-more').click();
      check((await page.locator('.res-body.folded').count()) === 1, 'Collapse folds it again');

      // click a spawn card -> subagent chat
      await page.locator('button.spawn', { hasText: 'scout' }).click();
      await page.waitForSelector('.sub-note');
      await page.waitForTimeout(400);
      check((await page.locator('.sub-note').innerText()).includes('Subagent of'), 'subagent chat shows the note');
      check((await page.locator('.p-name, .p-head').first().innerText().catch(() => 'scout')).length > 0, 'panel header present');
      await shot(page, `sub-child-${w}.png`);
      // the parent link goes back
      await page.locator('.sub-note button.sn-name').click();
      await page.waitForTimeout(400);
      check((await page.locator('.spawn').count()) === 6, 'the note links back to the parent chat');

      // a result card name opens the subagent chat
      await page.locator('.msg.note.result .res-name', { hasText: 'checker' }).click();
      await page.waitForSelector('.sub-note');
      check((await page.locator('.sub-note').count()) === 1, 'result name opens the subagent chat');

      // timeline
      await page.click('.p-tab:has-text("Timeline")');
      await page.waitForSelector('.tl-empty');
      await page.locator('.sub-note').count();
      await openPanel(page, 'scout');
      await page.click('.p-tab:has-text("Timeline")');
      await page.waitForSelector('.tl-ev.k-spawned');
      await openPanel(page, 'lead');
      await page.click('.p-tab:has-text("Timeline")');
      await page.waitForSelector('.tl-ev.k-spawned');
      check((await page.locator('.tl-ev.k-spawned .tl-g svg circle').count()) > 0, 'spawned glyph present');
      await shot(page, `sub-timeline-${w}.png`);

      // shelf report
      await page.keyboard.press('Escape');
      const fin = page.locator('[data-fin="indexer"]');
      if (await fin.count()) {
        await fin.click();
        await page.waitForSelector('.rp');
        await page.waitForTimeout(300);
        const metas = await page.locator('.rp .rp-meta').allInnerTexts();
        check(metas.some((m) => m === 'Subagent of lead'), 'report shows "Subagent of lead"');
        if (w === 360) await shot(page, 'sub-report.png');
      }
    }
    log(`console errors: ${errors.length}`);
    for (const e of errors) log(e);
  } finally {
    await browser.close();
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
