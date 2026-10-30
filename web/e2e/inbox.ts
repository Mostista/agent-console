/**
 * Inbox checks against a MOCKED server (no real agents, no model runs, no data touched):
 * the Requests button, the draggable inbox that snaps to a side, and purpose-first approval cards.
 *
 *   CONSOLE_WEB_PORT=5590 CONSOLE_PORT=4999 npx vite --config web/vite.config.ts web      (vite only; nothing listens on 4999)
 *   CONSOLE_WEB_PORT=5590 npx tsx web/e2e/inbox.ts
 *
 * Every /api call is answered by this script, the websocket stays silent. Never run it against 4318 / 5173.
 * Screenshots: docs/screens/inbox-*.png
 */
import type { AgentSummary, InboxItem } from '@console/shared';
import type { Page } from 'playwright-core';
import { check, log, openBrowser, shot } from './lib';

const WEB_PORT = Number(process.env.CONSOLE_WEB_PORT ?? 5590);
if (WEB_PORT === 5173) throw new Error('inbox e2e must not run on the dev web port 5173');
const WEB = `http://127.0.0.1:${WEB_PORT}`;
const ts = '2026-10-30T10:00:00.000Z';

const agent = (id: string, name: string, sprite: string): AgentSummary => ({
  config: { id, name, role: 'worker', customRole: null, model: 'claude-haiku-5-5', effort: 'medium', fallbackModel: null, fastMode: false, mode: 'normal', handoffThreshold: 150000, reportsTo: null, sprite, cwd: null, systemPrompt: '' } as unknown as AgentSummary['config'],
  status: { agentId: id, state: 'waiting', generation: 1, sessionId: null, contextTokens: 0, contextWindow: null, handoffThreshold: 150000, tokensUsedTotal: 0, tokensThisGen: 0, costUsd: 0, fastMode: null, queued: 0, paused: false, milestones: null, error: null, updatedAt: ts },
});

const item = (id: string, agentId: string, over: Partial<InboxItem>): InboxItem => ({
  id, agentId, kind: 'approval', title: 'Bash', detail: null, tool: 'Bash', status: 'pending', comment: null, createdAt: ts, resolvedAt: null, blocking: true, agentSays: null, longInput: false, deliveryFailed: false, ...over,
});

const ITEMS: InboxItem[] = [
  item('i1', 'a1', { detail: 'mkdir -p data/bats', agentSays: 'Create folder for the bats essay section' }),
  item('i2', 'a2', { tool: 'Edit', title: 'Edit', detail: JSON.stringify({ file_path: 'web/src/App.tsx', old_string: 'a', new_string: 'b' }, null, 2), createdAt: '2026-10-30T10:01:00.000Z' }),
  item('i3', 'a1', { detail: `echo start\n…\n${'x'.repeat(40)}`, agentSays: 'Run the build', longInput: true, createdAt: '2026-10-30T10:02:00.000Z' }),
];

async function mock(page: Page, items: InboxItem[]): Promise<void> {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    if (p === '/api/session') return route.fulfill(json({ secret: 'test' }));
    if (p === '/api/agents') return route.fulfill(json([agent('a1', 'Ada', 'wizard'), agent('a2', 'Bo', 'knight')]));
    if (p === '/api/settings') return route.fulfill(json({ permissionMode: 'manual', workspaceDir: 'C:/tmp', maxConcurrentAgents: 4 }));
    if (p === '/api/usage') return route.fulfill(json({ pastHourTokens: 0, windows: { fiveHour: null, sevenDay: null, updatedAt: null }, perAgent: [] }));
    if (p === '/api/inbox') return route.fulfill(json(items));
    if (/\/transcript$/.test(p)) return route.fulfill(json({ items: [], lastSeq: 0 }));
    return route.fulfill({ status: 404, body: '{}' });
  });
  await page.routeWebSocket(/\/ws/, () => undefined);
}

const box = async (page: Page, sel: string) => {
  const b = await page.locator(sel).boundingBox();
  if (!b) throw new Error(`no box for ${sel}`);
  return b;
};

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);
}

async function main(): Promise<void> {
  const { browser, ctx, page, errors } = await openBrowser();
  try {
    await mock(page, ITEMS);
    await page.goto(WEB);
    await page.waitForSelector('.node', { timeout: 20_000 });

    // ---- 1. Requests button ----
    const req = page.getByRole('button', { name: /Requests: 3 pending/ });
    check(await req.isVisible(), 'Requests button is in the stats line');
    check(/3 requests/.test((await req.textContent()) ?? ''), 'it reads "3 requests"');
    check(await req.evaluate((el) => el.classList.contains('amb')), 'amber while requests are pending');
    await page.locator('.in-fold').click();
    check((await page.locator('.in-list').count()) === 0, 'inbox collapses to its header');
    check((await page.locator('.in-fold').getAttribute('aria-expanded')) === 'false', 'fold button reports collapsed');
    await req.click();
    await page.waitForSelector('.inbox:not(.collapsed) .in-list');
    await page.waitForSelector('.inbox.hl', { timeout: 1000 });
    check(true, 'inbox is highlighted after the click');
    check((await page.locator('.in-list').evaluate((el) => el.scrollTop)) === 0, 'list is scrolled to the top');
    check((await page.locator('.in-list article.card').count()) === 3, 'all three pending requests are listed');

    // ---- 3. purpose-first cards ----
    const first = page.locator('article.card[data-item="i3"]');
    check((await first.locator('.c-purpose').textContent()) === 'Run the build', 'main line is the agent description');
    check((await first.locator('.c-says-l').count()) === 0, 'no grey label beside the tool pill');
    check((await first.locator('.c-info').getAttribute('title')) === 'Written by the agent. Check the command before approving.', "a quiet info glyph says it is the agent's own claim");
    check((await first.locator('.tool-pill').textContent()) === 'Bash', 'tool pill stays visible');
    check(await first.locator('.c-long').isVisible(), 'long-command warning shows while the command is collapsed');
    check((await first.locator('pre.cmd').count()) === 0, 'command is collapsed');
    const toggle = first.getByRole('button', { name: 'Show command' });
    check((await toggle.getAttribute('aria-expanded')) === 'false', 'toggle reports collapsed');
    await toggle.click();
    check((await first.locator('pre.cmd').count()) === 1, 'command shows after Show command');
    check((await first.getByRole('button', { name: 'Hide command' }).getAttribute('aria-expanded')) === 'true', 'toggle reports expanded');
    const second = page.locator('article.card[data-item="i2"]');
    check((await second.locator('.c-purpose').textContent()) === 'Edit web/src/App.tsx', 'no description: derived "Edit <file>"');
    check((await second.locator('.c-info').getAttribute('title')) === 'Summary of the command', 'a derived line says it is a summary of the command');
    await shot(page, 'inbox-docked.png');

    // ---- 2. drag, snap, remember ----
    const head = await box(page, '.in-head');
    const dockedBox = await box(page, '.inbox');
    check(Math.abs(dockedBox.x + dockedBox.width - 1440) < 2, 'starts docked against the right edge');
    await drag(page, { x: head.x + 110, y: head.y + 20 }, { x: 200, y: 330 });
    check((await page.locator('.inbox').getAttribute('data-side')) === 'left', 'dropped on the left half: snaps left');
    const left = await box(page, '.inbox');
    check(Math.abs(left.x - 12) < 2, 'sits against the left edge of the canvas');
    check(left.y > 200 && left.y + left.height < 900, 'vertical position kept and inside the viewport');
    check((await page.locator('.graph, .react-flow').first().isVisible()), 'graph still renders');
    await shot(page, 'inbox-left.png');
    const stored = await page.evaluate(() => localStorage.getItem('console.inbox.pos'));
    check(stored !== null && JSON.parse(stored).side === 'left', 'position is remembered in localStorage');
    await page.reload();
    await page.waitForSelector('.inbox');
    check((await page.locator('.inbox').getAttribute('data-side')) === 'left', 'position survives a reload');

    // dragging past the bottom is clamped into the viewport
    const h2 = await box(page, '.in-head');
    await drag(page, { x: h2.x + 110, y: h2.y + 20 }, { x: 1300, y: 890 });
    check((await page.locator('.inbox').getAttribute('data-side')) === 'right', 'dropped on the right half: snaps right');
    const right = await box(page, '.inbox');
    check(right.y + right.height <= 900 - 12 + 1, 'clamped inside the viewport at the bottom');

    // ---- inbox stays usable beside an open agent panel ----
    await page.evaluate(() => document.documentElement.style.setProperty('--panel-w', '520px'));
    await page.evaluate(() => (location.hash = '#agent=a1'));
    await page.waitForSelector('.panel.open');
    await page.waitForTimeout(500);
    const beside = await box(page, '.inbox');
    const panel = await box(page, '.panel.open');
    check(beside.x + beside.width <= panel.x + 1, 'floating inbox sits to the left of the open panel');
    check(await page.locator('.inbox article.card').first().isVisible(), 'inbox cards stay visible with the panel open');
    await shot(page, 'inbox-beside-panel.png');
    // dock back at the top: full height beside the panel
    const h3 = await box(page, '.in-head');
    await drag(page, { x: h3.x + 110, y: h3.y + 20 }, { x: h3.x + 110, y: 4 });
    check((await page.locator('.inbox').getAttribute('data-docked')) === 'true', 'dropped at the top edge: docks again');
    const dockedRight = await box(page, '.inbox');
    check(dockedRight.x + dockedRight.width <= (await box(page, '.panel.open')).x + 1, 'docked inbox also sits left of the panel');

    // ---- keyboard handle ----
    await page.locator('.in-grip').focus();
    await page.keyboard.press('ArrowLeft');
    check((await page.locator('.inbox').getAttribute('data-side')) === 'left', 'ArrowLeft on the grip moves it to the left');

    // ---- 1b. zero requests: present but quiet ----
    const quiet = await ctx.newPage();
    await mock(quiet, []);
    await quiet.goto(WEB);
    await quiet.waitForSelector('.node', { timeout: 20_000 });
    const zero = quiet.getByRole('button', { name: /Requests: none pending/ });
    check(await zero.isVisible(), 'Requests button is still there with no requests');
    check(/0 requests/.test((await zero.textContent()) ?? ''), 'reads "0 requests"');
    check(!(await zero.evaluate((el) => el.classList.contains('amb'))), 'not amber at zero');
    await quiet.close();
  } finally {
    if (errors.length > 0) log(`browser errors:\n  ${errors.join('\n  ')}`);
    await browser.close();
  }
  // Vite refuses the @fontsource files when node_modules sits outside a git worktree (403 on /@fs/...): not an app error.
  const real = errors.filter((e) => !/status of 403/.test(e));
  check(real.length === 0, 'no console or page errors');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
