/**
 * "Agents can message" control in the agent Settings tab, on its OWN instance (never 5173 / 4318):
 *   CONSOLE_PORT=4999 CONSOLE_WEB_PORT=5590 CONSOLE_DATA_DIR=<temp> npx tsx server/src/index.ts
 *   CONSOLE_PORT=4999 CONSOLE_WEB_PORT=5590 npx vite --config web/vite.config.ts web
 *   CONSOLE_PORT=4999 CONSOLE_WEB_PORT=5590 npx tsx web/e2e/msg-policy.ts
 * Screenshots: docs/screens/msg-policy-narrow.png and -wide.png
 */
import type { Page } from 'playwright-core';
import { API, WEB, api, check, findOrchestrator, log, openBrowser, shot } from './lib';

if (WEB.endsWith(':5173') || API.endsWith(':4318')) throw new Error('msg-policy e2e must not run against the dev ports');

async function open(page: Page, id: string, panelW: number): Promise<void> {
  await page.goto(`${WEB}/#agent=${id}`);
  await page.waitForSelector('.panel.open');
  await page.evaluate((w) => localStorage.setItem('console.layout.v1', JSON.stringify({ panelW: w, topH: 80 })), panelW);
  await page.reload();
  await page.waitForSelector('.panel.open');
  await page.getByRole('tab', { name: /Settings/ }).click();
  await page.waitForSelector('[role=radiogroup][aria-label="Agents can message"]');
}

async function main(): Promise<void> {
  const { browser, page, errors } = await openBrowser();
  try {
    const orch = await findOrchestrator();
    const group = page.locator('[role=radiogroup][aria-label="Agents can message"]');
    for (const [w, name] of [[360, 'narrow'], [620, 'wide']] as const) {
      await api('PATCH', '/api/settings', { messagePolicy: 'anyone' });
      await open(page, orch.config.id, w);
      const panel = await page.locator('.panel.open').boundingBox();
      log(`${name}: panel ${panel?.width}px`);
      check((await group.locator('[aria-checked=true]').textContent()) === 'Anyone', `${name}: defaults to Anyone`);
      const buttons = group.locator('button');
      check((await buttons.allTextContents()).join('|') === 'Anyone|Their team|Only their orchestrator', `${name}: three options`);
      const over = await group.evaluate((el) => [...el.querySelectorAll('button')].map((b) => b.scrollWidth > b.clientWidth + 1));
      check(!over.some(Boolean), `${name}: no button text is clipped`);
      const sec = page.locator('.set-sec', { has: group });
      check(!(await sec.evaluate((el) => el.scrollWidth > el.clientWidth + 1)), `${name}: no horizontal overflow`);
      await group.getByRole('radio', { name: 'Their team' }).click();
      await page.waitForFunction(() => document.querySelector('[role=radiogroup][aria-label="Agents can message"] [aria-checked=true]')?.textContent === 'Their team');
      await page.waitForTimeout(400);
      check((await api<{ messagePolicy: string }>('GET', '/api/settings')).messagePolicy === 'team', `${name}: saved to the server`);
      await group.getByRole('radio', { name: 'Only their orchestrator' }).click();
      await page.waitForTimeout(300);
      await sec.scrollIntoViewIfNeeded();
      await shot(page, `msg-policy-${name}.png`);
      await group.getByRole('radio', { name: 'Anyone' }).click();
      await page.waitForTimeout(300);
    }
    // the font files 403 when this runs from a git worktree (vite cannot serve the main checkout's node_modules); not related
    const real = errors.filter((e) => !e.includes('403'));
    check(real.length === 0, `no console errors ${real.join(' ')}`);
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
