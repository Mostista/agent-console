/**
 * Resizable inbox + agent panel header checks against a MOCKED server (no real agents, no model runs, no data touched).
 * Real mouse drags in headless Chrome.
 *
 *   CONSOLE_WEB_PORT=5591 CONSOLE_PORT=4999 npx vite --config web/vite.config.ts web      (vite only; nothing listens on 4999)
 *   CONSOLE_WEB_PORT=5591 npx tsx web/e2e/inbox-resize.ts
 *
 * Never run it against 4318 / 5173. Screenshots: docs/screens/inbox-resize.png, header-narrow.png (+ a few inbox-resize-*.png).
 */
import type { AgentSummary, InboxItem } from '@console/shared';
import type { Page } from 'playwright-core';
import { check, log, openBrowser, shot } from './lib';

const WEB_PORT = Number(process.env.CONSOLE_WEB_PORT ?? 5591);
if (WEB_PORT === 5173) throw new Error('inbox-resize e2e must not run on the dev web port 5173');
const WEB = `http://127.0.0.1:${WEB_PORT}`;
const ts = '2026-10-30T10:00:00.000Z';
const LONG = 'research-assistant-for-literature-review';

const agent = (id: string, name: string, sprite: string, over: Record<string, unknown> = {}): AgentSummary => ({
  config: { id, name, role: 'worker', customRole: null, model: 'claude-haiku-5-5', effort: 'medium', fallbackModel: null, fastMode: false, mode: 'normal', handoffThreshold: 150000, reportsTo: null, sprite, cwd: null, systemPrompt: '', ...over } as unknown as AgentSummary['config'],
  status: { agentId: id, state: 'stopped', generation: 1, sessionId: null, contextTokens: 12000, contextWindow: 200000, handoffThreshold: 150000, tokensUsedTotal: 40000, tokensThisGen: 40000, costUsd: 0, fastMode: null, queued: 0, paused: false, milestones: null, error: null, updatedAt: ts },
});

const item = (id: string, agentId: string, over: Partial<InboxItem>): InboxItem => ({
  id, agentId, kind: 'approval', title: 'Bash', detail: null, tool: 'Bash', status: 'pending', comment: null, createdAt: ts, resolvedAt: null, blocking: true, agentSays: null, longInput: false, deliveryFailed: false, ...over,
});

const ITEMS: InboxItem[] = [
  item('i1', 'a1', { detail: 'mkdir -p data/bats', agentSays: 'Create folder for the bats essay section' }),
  item('i2', 'a2', { tool: 'Edit', title: 'Edit', detail: JSON.stringify({ file_path: 'web/src/App.tsx', old_string: 'a', new_string: 'b' }, null, 2), createdAt: '2026-10-30T10:01:00.000Z' }),
  item('i3', 'a1', { detail: 'npm run build', agentSays: 'Run the build', createdAt: '2026-10-30T10:02:00.000Z' }),
  item('i4', 'a2', { detail: 'git status', agentSays: 'Check the working tree', createdAt: '2026-10-30T10:03:00.000Z' }),
];

async function mock(page: Page): Promise<void> {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/api/session') return route.fulfill(json({ secret: 'test' }));
    if (p === '/api/agents') return route.fulfill(json([agent('a1', LONG, 'wizard', { role: 'none', customRole: 'Literature review assistant', reportsTo: 'a2' }), agent('a2', 'Bo', 'knight'), agent('a3', 'worker-bee', 'ranger', { reportsTo: 'a2' })]));
    if (p === '/api/settings') return route.fulfill(json({ permissionMode: 'manual', workspaceDir: 'C:/tmp', maxConcurrentAgents: 4 }));
    if (p === '/api/usage') return route.fulfill(json({ pastHourTokens: 0, windows: { fiveHour: null, sevenDay: null, updatedAt: null }, perAgent: [] }));
    if (p === '/api/inbox') return route.fulfill(json(ITEMS));
    if (/\/transcript$/.test(p)) return route.fulfill(json({ items: [], lastSeq: 0 }));
    return route.fulfill({ status: 404, body: '{}' });
  });
  await page.routeWebSocket(/\/ws/, () => undefined);
}

const box = async (page: Page, sel: string) => {
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error(`no box for ${sel}`);
  return b;
};

/** A real mouse drag with intermediate moves. */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(150);
}

/** The centre of the inbox's width handle. */
async function widthHandle(page: Page): Promise<{ x: number; y: number }> {
  const b = await box(page, '.inbox .in-resize');
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 + 60 };
}
const inboxW = async (page: Page) => Math.round((await box(page, '.inbox')).width);
const inboxH = async (page: Page) => Math.round((await box(page, '.inbox')).height);
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('console.layout.v1') ?? '{}') as { inboxW?: number; inboxH?: number | null; panelW?: number });

async function setPanelWidth(page: Page, w: number): Promise<void> {
  await page.evaluate((width) => {
    const cur = JSON.parse(localStorage.getItem('console.layout.v1') ?? '{}');
    localStorage.setItem('console.layout.v1', JSON.stringify({ ...cur, panelW: width }));
  }, w);
}

/** Header sanity: nothing wraps, nothing is chopped mid-word, nothing overflows its row. */
async function headerReport(page: Page, scope = '.panel.open'): Promise<{ pillOneLine: boolean; nameEllipsis: boolean; sub: string; subOverflow: boolean; actFits: boolean; openIconOnly: boolean }> {
  return page.evaluate((sc) => {
    const root = document.querySelector(sc) as HTMLElement;
    const pill = root.querySelector('.gen-pill') as HTMLElement;
    const name = root.querySelector('.p-name') as HTMLElement;
    const sub = root.querySelector('.p-sub') as HTMLElement;
    const act = root.querySelector('.p-act') as HTMLElement | null;
    const head = root.querySelector('.p-head') as HTMLElement;
    // Parts that wrapped out of the one-line box are hidden by overflow; what is left, in visual (left to right) order.
    const subTop = sub.getBoundingClientRect().top;
    const visibleText = [...sub.querySelectorAll('.p-part')]
      .filter((s) => s.getBoundingClientRect().top < subTop + 12)
      .reverse()
      .map((s) => (s.textContent ?? '').trim());
    const lbl = root.querySelector('.p-open-lbl') as HTMLElement | null;
    return {
      pillOneLine: pill.getBoundingClientRect().height <= 20 && pill.getBoundingClientRect().width > 30,
      nameEllipsis: name.scrollWidth > name.clientWidth,
      sub: visibleText.join(' | '),
      subOverflow: [...sub.querySelectorAll('.mono')].some((c) => (c as HTMLElement).scrollWidth > (c as HTMLElement).clientWidth + 1),
      actFits: act ? act.getBoundingClientRect().right <= head.getBoundingClientRect().right + 0.5 : true,
      openIconOnly: lbl ? getComputedStyle(lbl).display === 'none' : false,
    };
  }, scope);
}

async function main(): Promise<void> {
  const { browser, page, errors } = await openBrowser();
  try {
    await mock(page);
    await page.goto(WEB);
    await page.waitForSelector('.node', { timeout: 20_000 });
    await page.evaluate(() => localStorage.removeItem('console.layout.v1'));
    await page.reload();
    await page.waitForSelector('.inbox');

    // ---- docked right: resize from the left edge ----
    check((await inboxW(page)) === 340, 'starts at the default 340px');
    const hb = await box(page, '.inbox .in-resize');
    const ib = await box(page, '.inbox');
    check(hb.width >= 8 && Math.abs(hb.x + hb.width / 2 - ib.x) < 6, 'docked right: the handle sits on the left (inner) edge');
    check((await page.locator('.inbox .in-resize-b').count()) === 0, 'docked: no height handle');
    await page.locator('.inbox .in-resize').hover();
    check((await page.locator('.inbox .in-resize').evaluate((el) => getComputedStyle(el).cursor)) === 'col-resize', 'col-resize cursor on the handle');
    {
      // mid-drag screenshot: the handle line turns amber and the cursor stays col-resize everywhere
      const h = await widthHandle(page);
      await page.mouse.move(h.x, h.y);
      await page.waitForTimeout(200);
      await page.screenshot({ path: 'docs/screens/inbox-resize-hover.png', clip: { x: h.x - 60, y: h.y - 80, width: 120, height: 160 } });
      await page.mouse.down();
      await page.mouse.move(h.x - 60, h.y, { steps: 6 });
      await page.mouse.move(h.x - 120, h.y + 20, { steps: 6 });
      check((await page.evaluate(() => document.body.dataset.resizing)) === 'col-resize', 'body locks the col-resize cursor while dragging');
      check((await page.locator('.inbox .in-resize').evaluate((el) => 'dragging' in (el as HTMLElement).dataset)) === true, 'the grabbed handle is marked as dragging');
      await shot(page, 'inbox-resize.png', false);
      await page.mouse.up();
      await page.waitForTimeout(150);
      check((await page.evaluate(() => document.body.dataset.resizing)) === undefined, 'cursor lock is released');
    }
    check((await inboxW(page)) === 460,'dragging the left edge 120px left widens it to 460');
    const grid = await page.evaluate(() => getComputedStyle(document.querySelector('.main') as Element).gridTemplateColumns);
    check(Math.abs(parseFloat(grid.split(' ')[1]!) - 460) < 1, 'the docked grid column follows the width (graph does not slide under)');
    await shot(page, 'inbox-resize-wide.png');
    check((await stored(page)).inboxW === 460, 'width is saved');
    await drag(page, await widthHandle(page), { x: 1400, y: 400 });
    check((await inboxW(page)) === 280, 'dragging far right stops at the 280px minimum');
    await drag(page, await widthHandle(page), { x: 5, y: 400 });
    check((await inboxW(page)) === 640, 'dragging far left stops at the 640px maximum');
    await page.locator('.inbox .in-resize').dblclick();
    check((await inboxW(page)) === 340, 'double-click resets to 340');
    await page.locator('.inbox .in-resize').focus();
    await page.keyboard.press('ArrowLeft');
    check((await inboxW(page)) === 360, 'ArrowLeft grows it by 20 (docked right)');
    await page.keyboard.press('Shift+ArrowRight');
    check((await inboxW(page)) === 280, 'Shift+ArrowRight shrinks by 80, to the minimum');
    await page.keyboard.press('Home');
    check((await inboxW(page)) === 340, 'Home resets');
    await drag(page, await widthHandle(page), { x: (await widthHandle(page)).x - 80, y: 400 });
    await page.reload();
    await page.waitForSelector('.inbox');
    check((await inboxW(page)) === 420, 'width survives a reload');

    // dragging the header must not resize, and resizing must not move
    const head = await box(page, '.in-head');
    await drag(page, { x: head.x + 120, y: head.y + 20 }, { x: 300, y: 300 });
    check((await page.locator('.inbox').getAttribute('data-side')) === 'left', 'header drag still moves it (snaps left)');
    check((await inboxW(page)) === 420, 'header drag did not change the width');

    // ---- snapped left, floating: handle on the right edge ----
    const f = await box(page, '.inbox');
    const hl = await box(page, '.inbox .in-resize');
    check(Math.abs(hl.x + hl.width / 2 - (f.x + f.width)) < 6, 'snapped left: the handle sits on the right (inner) edge');
    const pos0 = { x: f.x, y: f.y };
    await drag(page, { x: hl.x + hl.width / 2, y: hl.y + 200 }, { x: hl.x + hl.width / 2 + 100, y: hl.y + 200 });
    check((await inboxW(page)) === 520, 'snapped left: dragging the right edge 100px right widens it');
    const f2 = await box(page, '.inbox');
    check(Math.abs(f2.x - pos0.x) < 1 && Math.abs(f2.y - pos0.y) < 1, 'resizing did not move the inbox');
    await page.locator('.inbox .in-resize').focus();
    await page.keyboard.press('ArrowRight');
    check((await inboxW(page)) === 540, 'ArrowRight grows by 20 when snapped left');

    // ---- floating height ----
    check((await page.locator('.inbox .in-resize-b').count()) === 1, 'floating: a height handle appears');
    const h0 = await inboxH(page);
    const bb = await box(page, '.inbox .in-resize-b');
    await drag(page, { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }, { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 - 150 });
    const h1 = await inboxH(page);
    check(Math.abs(h1 - (h0 - 150)) <= 2, `dragging the bottom edge up 150px shortens it (${h0} -> ${h1})`);
    check((await box(page, '.inbox')).y === f2.y, 'the top edge stays put');
    await drag(page, { x: bb.x + bb.width / 2, y: (await box(page, '.inbox .in-resize-b')).y + 4 }, { x: bb.x + bb.width / 2, y: 60 });
    check((await inboxH(page)) === 200, 'height stops at the 200px minimum');
    await shot(page, 'inbox-resize-short.png');
    await page.locator('.inbox .in-resize-b').dblclick();
    check((await inboxH(page)) === h0, 'double-click on the bottom edge goes back to the default height');
    await page.locator('.inbox .in-resize-b').focus();
    await page.keyboard.press('ArrowUp');
    check((await inboxH(page)) === h0 - 20, 'ArrowUp on the height handle shortens by 20');
    await page.keyboard.press('Home');
    check((await inboxH(page)) === h0, 'Home resets the height');
    check((await stored(page)).inboxH === null, 'default height is stored as null');
    await drag(page, { x: bb.x + bb.width / 2, y: (await box(page, '.inbox .in-resize-b')).y + 4 }, { x: bb.x + bb.width / 2, y: (await box(page, '.inbox .in-resize-b')).y + 4 - 100 });
    const hSaved = await inboxH(page);
    await page.reload();
    await page.waitForSelector('.inbox');
    check(Math.abs((await inboxH(page)) - hSaved) <= 1, 'height survives a reload');

    // ---- collapsed: width still adjustable, no height handle ----
    await page.locator('.in-fold').click();
    check((await page.locator('.inbox .in-resize-b').count()) === 0, 'collapsed: no height handle');
    check((await page.locator('.inbox .in-resize').count()) === 1, 'collapsed: width handle stays');
    await page.locator('.in-fold').click();

    // ---- the agent panel at 360 and 900 with the inbox on each side ----
    for (const pw of [360, 900]) {
      await setPanelWidth(page, pw);
      await page.reload();
      await page.waitForSelector('.inbox');
      await page.evaluate(() => (location.hash = '#agent=a1'));
      await page.waitForSelector('.panel.open');
      await page.waitForTimeout(500);
      const panel = await box(page, '.panel.open');
      // the panel and the expanded inbox always leave a 300px strip of graph (and a 12px gap): the panel gives way first
      const wantPanel = Math.min(pw, 1440 - 300 - 12 - Math.round((await box(page, '.inbox')).width));
      check(Math.round(panel.width) === wantPanel, `panel is ${wantPanel}px wide (picked ${pw})`);
      // inbox on the right, then on the left
      for (const side of ['right', 'left'] as const) {
        await page.locator('.in-grip').focus();
        await page.keyboard.press(side === 'right' ? 'ArrowRight' : 'ArrowLeft');
        await page.waitForTimeout(300);
        const ib2 = await box(page, '.inbox');
        const pnl = await box(page, '.panel.open');
        if (side === 'right') check(ib2.x + ib2.width <= pnl.x + 1, `${pw}px panel, inbox right: sits beside the panel, not over it`);
        // grow to the widest the window allows: it must not run under the panel / off the canvas
        const hdl = await widthHandle(page);
        await drag(page, hdl, { x: side === 'right' ? 5 : 1435, y: hdl.y });
        const wide = await box(page, '.inbox');
        const shownPanel = Math.round((await box(page, '.panel.open')).width);
        const max = Math.max(280, Math.min(640, 1440 - shownPanel - 12 - 300));
        check(Math.round(wide.width) === max, `${pw}px panel, inbox ${side}: widest is ${max} (got ${Math.round(wide.width)})`);
        if (side === 'right') check(wide.x + wide.width <= (await box(page, '.panel.open')).x + 1, `${pw}px panel: widest inbox still clear of the panel`);
        else check(wide.x + wide.width <= 1440 - shownPanel - 300 + 1, `${pw}px panel, inbox left: leaves a 300px graph strip`);
        await shot(page, `inbox-resize-${side}-${pw}.png`);
        // header while all this happens
        const rep = await headerReport(page);
        log(`header @${pw}: ${JSON.stringify(rep)}`);
        check(rep.pillOneLine, `${pw}px: gen badge stays on one line`);
        check(rep.nameEllipsis || pw >= 900, `${pw}px: the long name truncates with an ellipsis (or fits)`);
        check(rep.actFits, `${pw}px: header buttons stay inside the header`);
        await page.locator('.inbox .in-resize').dblclick();
      }
    }

    // ---- header at every width from the minimum up ----
    await page.evaluate(() => localStorage.removeItem('console.layout.v1'));
    await page.reload();
    await page.waitForSelector('.inbox');
    await page.locator('.in-fold').click(); // out of the way
    const widths = [360, 380, 400, 420, 440, 460, 480, 520, 640, 900];
    const sweepDir = process.env.SWEEP_DIR ?? 'docs/screens';
    for (const id of ['a1', 'a3']) {
      for (const pw of widths) {
        await setPanelWidth(page, pw);
        await page.reload();
        await page.waitForSelector('.inbox');
        await page.evaluate((agentId) => (location.hash = `#agent=${agentId}`), id);
        await page.waitForSelector('.panel.open');
        await page.waitForTimeout(400);
        const rep = await headerReport(page);
        log(`header ${id} @${pw}: ${JSON.stringify(rep)}`);
        check(rep.pillOneLine, `${id} ${pw}px: badge on one line`);
        check(rep.actFits, `${id} ${pw}px: buttons inside`);
        check(/Stopped|Waiting/.test(rep.sub), `${id} ${pw}px: the status always stays ("${rep.sub}")`);
        if (id === 'a1' && pw === 360) {
          await page.screenshot({ path: 'docs/screens/header-narrow.png', clip: { x: 1440 - 360, y: 0, width: 360, height: 220 } });
          log('screenshot docs/screens/header-narrow.png');
        }
        await page.screenshot({ path: `${sweepDir}/header-${id}-${pw}.png`, clip: { x: 1440 - pw, y: 0, width: pw, height: 130 } });
      }
    }

    // ---- the agent's own tab ----
    await page.evaluate(() => localStorage.removeItem('console.layout.v1'));
    await page.reload();
    await page.waitForSelector('.inbox');
    await page.locator('.in-fold').click();
    await page.evaluate(() => (location.hash = '#agent=a1'));
    await page.waitForSelector('.panel.open');
    const open = page.locator('.panel.open .p-open');
    await open.click();
    await page.waitForSelector('.agent-panel.is-tab');
    await page.waitForTimeout(400);
    const tabRep = await headerReport(page, '.agent-panel.is-tab');
    log(`tab header: ${JSON.stringify(tabRep)}`);
    check(tabRep.pillOneLine && /Literature|Worker|haiku/.test(tabRep.sub), 'agent tab: full meta line, badge on one line');
    await shot(page, 'header-tab.png');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForTimeout(300);
    const tabNarrow = await headerReport(page, '.agent-panel.is-tab');
    log(`tab header @1280 window (the app minimum): ${JSON.stringify(tabNarrow)}`);
    check(tabNarrow.pillOneLine, 'agent tab in the smallest supported window: badge on one line');
    await shot(page, 'header-tab-1280.png');
  } finally {
    if (errors.length > 0) log(`browser errors:\n  ${errors.join('\n  ')}`);
    await browser.close();
  }
  const real = errors.filter((e) => !/status of 403/.test(e));
  check(real.length === 0, 'no console or page errors');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
