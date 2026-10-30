/**
 * UI glitch fixes after the phase 4 review (H1 report popover, H2 narrow top bar, M4 shelf scroll, M5 shelf meta, L3 timeline chips,
 * L7 milestone number box, L8 composer footer), against a MOCKED server (nothing on 4318 is touched):
 *
 *   CONSOLE_WEB_PORT=5932 CONSOLE_PORT=4932 npx vite --config web/vite.config.ts web      (vite only; nothing listens on 4932)
 *   CONSOLE_WEB_PORT=5932 npx tsx web/e2e/p4fix-ui.ts
 *
 * Screenshots: docs/screens/p4fix-ui-*.png
 */
import { DEFAULT_NOTIFICATIONS } from '@console/shared';
import type { AgentSummary, FinishedInfo, ServerMessage, TimelineEvent } from '@console/shared';
import type { Page, WebSocketRoute } from 'playwright-core';
import { check, log, openBrowser, shot } from './lib';

const WEB_PORT = Number(process.env.CONSOLE_WEB_PORT ?? 5932);
if (WEB_PORT === 5173) throw new Error('this e2e must not run on the dev web port 5173');
const WEB = `http://127.0.0.1:${WEB_PORT}`;
const ts = '2026-10-31T10:00:00.000Z';
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

const NAMES = ['research-assistant-for-literature-review', 'docs writer', 'linter', 'tester', 'planner', 'reviewer', 'fixer', 'indexer'];
const SPRITES = ['sage', 'slime', 'monk', 'ghost', 'bat', 'viking', 'ogre', 'spider'];
// minutes ago: now, minutes, hours, yesterday, older (so every format shows)
const AGO_MIN = [0.3, 12, 95, 180, 60 * 30, 60 * 49, 60 * 24 * 3, 60 * 24 * 40];

function finished(i: number): FinishedInfo {
  return {
    at: new Date(Date.now() - AGO_MIN[i]! * 60_000).toISOString(),
    durationMs: 42 * 60_000,
    tokens: 35_000 + i * 90_000,
    report: {
      outcome: 'Read through the papers in the shared folder, grouped them by method and wrote a three-page synthesis with a table of the strongest findings.',
      workedWith: i % 2 === 0 ? [{ agentId: 'w1', name: 'worker-one' }] : [],
      decisions: i % 3 === 0 ? ['Kept the v1 endpoints', 'Used tables instead of lists in the reference'] : [],
      source: 'agent',
    },
  };
}

function agent(id: string, name: string, sprite: string, over: Record<string, unknown> = {}, state = 'waiting', fin: FinishedInfo | null = null): AgentSummary {
  return {
    config: { id, name, role: 'worker', customRole: null, model: 'claude-haiku-5-5', effort: 'medium', fallbackModel: null, fastMode: false, mode: 'lean', handoffThreshold: 150000, reportsTo: null, sprite, cwd: null, systemPrompt: '', ...over },
    status: { agentId: id, state, generation: 1, sessionId: 's', contextTokens: 12000, contextWindow: 200000, handoffThreshold: 150000, tokensUsedTotal: 40000, tokensThisGen: 40000, costUsd: 0, fastMode: null, queued: 0, paused: false, milestones: null, error: null, updatedAt: ts },
    finished: fin,
  } as unknown as AgentSummary;
}

function agents(mode = 'lean'): AgentSummary[] {
  const list = [
    agent('boss', 'orchestrator', 'wizard', { role: 'orchestrator', mode }),
    agent('w1', 'worker-one', 'knight', { reportsTo: 'boss', mode }),
    agent('w2', 'worker-two', 'ranger', { reportsTo: 'boss', mode }, 'working'),
  ];
  for (let i = 0; i < 8; i++) list.push(agent(`f${i}`, NAMES[i]!, SPRITES[i]!, { mode }, 'stopped', finished(i)));
  return list;
}

const timeline = (): TimelineEvent[] =>
  (['started', 'milestone', 'message_sent', 'request', 'finished', 'error'] as const).map((kind, i) => ({
    id: `e${i}`,
    agentId: 'w1',
    at: new Date(Date.now() - (i + 1) * 7 * 60_000).toISOString(),
    kind,
    text: kind === 'error' ? 'The run stopped: out of context' : `Did a ${kind} thing`,
  })) as TimelineEvent[];

async function attach(page: Page, list: AgentSummary[], settings: Record<string, unknown>): Promise<void> {
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    if (p === '/api/session') return route.fulfill(json({ secret: 'test' }));
    if (p === '/api/agents') return route.fulfill(json(list));
    if (p === '/api/settings') {
      if (req.method() === 'PATCH') Object.assign(settings, JSON.parse(req.postData() ?? '{}'));
      return route.fulfill(json(settings));
    }
    if (p === '/api/usage') return route.fulfill(json({ pastHourTokens: 0, windows: { fiveHour: null, sevenDay: null, updatedAt: null }, perAgent: [] }));
    if (p === '/api/inbox') return route.fulfill(json([]));
    if (/\/timeline$/.test(p)) return route.fulfill(json({ events: timeline() }));
    if (/\/transcript$/.test(p)) return route.fulfill(json({ items: [], lastSeq: 0 }));
    return route.fulfill({ status: 404, body: '{}' });
  });
  await page.routeWebSocket(/\/ws/, (ws: WebSocketRoute) => {
    ws.send(JSON.stringify({ type: 'hello', serverTime: ts, version: 'test' } satisfies ServerMessage));
    for (const a of list) ws.send(JSON.stringify({ type: 'agent.updated', agent: a }));
  });
}

type Box = { x: number; y: number; width: number; height: number };
const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const box = async (page: Page, sel: string): Promise<Box> => {
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error(`no box for ${sel}`);
  return b;
};
const visible = (page: Page, sel: string) =>
  page
    .locator(sel)
    .first()
    .isVisible()
    .catch(() => false);

async function main() {
  const { browser, ctx } = await openBrowser();
  const problems: string[] = [];

  async function open(size: { width: number; height: number }, opts: { panel?: number; inbox?: 'left' | 'right'; mode?: string; hash?: string } = {}): Promise<Page> {
    const page = await ctx.newPage();
    await page.setViewportSize(size);
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`);
    });
    await attach(page, agents(opts.mode), { permissionMode: 'manual', messagePolicy: 'anyone', workspaceDir: 'C:/tmp', maxConcurrentAgents: 4, notifications: DEFAULT_NOTIFICATIONS });
    await page.addInitScript(
      ([panel, inbox]) => {
        try {
          localStorage.removeItem('console.shelf.open');
          localStorage.removeItem('console.layout.v1');
          localStorage.removeItem('console.inbox.pos');
          if (panel) localStorage.setItem('console.layout.v1', JSON.stringify({ panelW: Number(panel) }));
          if (inbox) localStorage.setItem('console.inbox.pos', JSON.stringify({ side: inbox, top: null }));
        } catch {
          /* ignore */
        }
      },
      [opts.panel ? String(opts.panel) : '', opts.inbox ?? ''],
    );
    await page.goto(WEB);
    await page.waitForSelector('.react-flow, button[aria-label="Settings"]', { timeout: 15_000 });
    await page.waitForTimeout(500);
    return page;
  }

  try {
    // ---- H1 + M4 + M5 at both sizes: 8 finished, report open ----
    for (const size of [
      { width: 1280, height: 800 },
      { width: 1920, height: 1080 },
    ]) {
      const tag = `${size.width}x${size.height}`;
      const page = await open(size);
      check((await page.locator('.fin').count()) === 8, `${tag}: 8 finished on the shelf`);

      // M5: one relative format, tooltip with the full date
      const metas = await page.locator('.fin-m').allInnerTexts();
      log(`meta: ${metas.join(' | ')}`);
      const okFmt = /^(just now|\d+ min ago|\d+ h ago|yesterday|\d{1,2} [A-Z][a-z]{2}( \d{4})?) · \d+k tok$/;
      check(metas.every((m) => okFmt.test(m)), `${tag}: every shelf meta is relative or a date, then tokens`);
      check(metas.some((m) => m.startsWith('12 min ago')) && metas.some((m) => m.startsWith('yesterday')), `${tag}: min ago and yesterday both appear`);
      const tip = await page.locator('.fin-m').first().getAttribute('title');
      check(/^Finished \d{1,2} [A-Z][a-z]{2} \d{4}, \d\d:\d\d$/.test(tip ?? ''), `${tag}: tooltip has the full date-time (${tip})`);

      // M4: the shelf ends above the status bar; a fade shows when more is below
      const usage = await box(page, '.usage');
      const sh = await box(page, '#shelf');
      check(sh.y + sh.height <= usage.y + 1, `${tag}: shelf (bottom ${Math.round(sh.y + sh.height)}) ends above the status bar (${Math.round(usage.y)})`);
      const rows = await page.locator('.shelf-l').evaluate((el) => ({ over: el.scrollHeight > el.clientHeight + 2 }));
      const more = (await page.locator('.shelf-lw.more').count()) === 1;
      check(more === rows.over, `${tag}: fade (${more}) matches whether the list scrolls (${rows.over})`);
      if (rows.over) {
        await page.waitForTimeout(300);
        check(parseFloat(await page.locator('.shelf-lw.more').evaluate((el) => getComputedStyle(el, '::after').opacity)) > 0.9, `${tag}: the fade is visible`);
        await shot(page, `p4fix-ui-shelf-fade-${tag}.png`);
        await page.locator('.shelf-l').evaluate((el) => (el.scrollTop = el.scrollHeight));
        await page.waitForTimeout(150);
        check((await page.locator('.shelf-lw.more').count()) === 0, `${tag}: no fade at the end of the list`);
        await page.locator('.shelf-l').evaluate((el) => (el.scrollTop = 0));
      }

      // H1: report popover clear of zoom group and legend, inside the free canvas
      for (const idx of [0, 3]) {
        await page.locator('.fin').nth(idx).click();
        await page.waitForSelector('.rp');
        await page.waitForTimeout(250);
        const rp = await box(page, '.rp');
        const zoom = await box(page, '.zoom .zgroup');
        const legend = await box(page, '.zoom .legend');
        const top = await box(page, '.c-top');
        const canvas = await box(page, '.canvas');
        check(!overlap(rp, zoom), `${tag} (#${idx}): report clear of the zoom group`);
        check(!overlap(rp, legend), `${tag} (#${idx}): report clear of the legend`);
        check(rp.y >= top.y + top.height - 1 && rp.x >= canvas.x && rp.x + rp.width <= canvas.x + canvas.width, `${tag} (#${idx}): report inside the free canvas`);
        check(rp.y + rp.height < zoom.y, `${tag} (#${idx}): report ends above the zoom controls`);
        if (idx === 0) await shot(page, `p4fix-ui-report-${tag}.png`);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(100);
      }
      await page.close();
    }

    // ---- H2: narrow graph strip: panel 900 at 1280x800, inbox docked left; panel 360 ----
    for (const [size, panel] of [
      [{ width: 1280, height: 800 }, 900],
      [{ width: 1280, height: 800 }, 360],
      [{ width: 1920, height: 1080 }, 900],
    ] as const) {
      const tag = `${size.width}x${size.height}-panel${panel}`;
      const page = await open(size, { panel, inbox: 'left' });
      await page.locator('.react-flow__node').first().click();
      await page.waitForTimeout(600);
      const strip = await box(page, '.c-top');
      log(`${tag}: top bar ${Math.round(strip.width)}px wide`);
      const pill = page.locator('.c-req');
      check(await pill.isVisible(), `${tag}: requests pill visible (bar ${Math.round(strip.width)}px)`);
      const pb = await box(page, '.c-req');
      const nb = await box(page, '.c-top > .btn');
      check(pb.x + pb.width <= strip.x + strip.width + 1 && pb.x >= nb.x + nb.width, `${tag}: pill inside the bar, right of New agent`);
      log(`${tag}: stats ${(await page.locator('.c-stats').innerText()).replace(/\s+/g, ' ')}`);
      const zoom = await box(page, '.zoom .zgroup');
      const inbox = await box(page, '.inbox');
      check(!overlap(inbox, zoom), `${tag}: zoom clear of the inbox`);
      await shot(page, `p4fix-ui-top-${tag}.png`);
      if (panel === 900) {
        // the pill opens the inbox
        await page.locator('.c-req').click();
        await page.waitForTimeout(250);
        check(await visible(page, '.inbox'), `${tag}: the pill still opens the inbox`);
      }
      await page.close();
    }

    // ---- H2: every step of the squeeze: force the bar to a given width (the panel/inbox cannot get it there on their own) ----
    {
      const page = await open({ width: 1280, height: 800 });
      const failing = await page.evaluate(() => {
        // an error and a selection make the longest content
        return document.querySelectorAll('.c-compact').length;
      });
      check(failing === 1, 'compact token is in the DOM');
      for (const w of [520, 430, 400, 341, 340, 300, 276, 275, 230, 190, 189, 150]) {
        await page.evaluate((width) => {
          const top = document.querySelector<HTMLElement>('.c-top')!;
          const canvas = top.closest('.canvas')!.getBoundingClientRect();
          top.style.right = `${canvas.width - 12 - width}px`;
        }, w);
        await page.waitForTimeout(120);
        const strip = await box(page, '.c-top');
        const pb = await page.locator('.c-req').boundingBox();
        const nb = await box(page, '.c-top > .btn');
        const shownTree = await page.locator('.c-rows').isVisible();
        const shownCompact = await page.locator('.c-compact').isVisible();
        const total = (await page.locator('.c-total').isVisible()) ? (await page.locator('.c-total').innerText()).trim() : 'none';
        const text = shownCompact ? (await page.locator('.c-compact').innerText()).replace(/\s+/g, ' ') : shownTree ? 'tree' : 'none';
        const label = await page.locator('.c-new-l').isVisible();
        log(`bar ${w}px: stats=${text}${shownTree || shownCompact ? '' : ' / total ' + total}, New agent ${label ? 'with label' : 'icon only'} (${Math.round(nb.width)}px), pill ${pb ? Math.round(pb.width) + 'px' : 'MISSING'}`);
        check(!!pb && (await page.locator('.c-req').isVisible()), `bar ${w}px: requests pill visible`);
        check(!!pb && pb.x + pb.width <= strip.x + strip.width + 1 && pb.x >= nb.x + nb.width - 1, `bar ${w}px: pill inside the bar, clear of New agent`);
        if (w <= 275) check(!label, `bar ${w}px: New agent is icon-only`);
        else check(label, `bar ${w}px: New agent keeps its label`);
        if ([400, 300, 275, 230, 150].includes(w)) await shot(page, `p4fix-ui-top-bar-${w}.png`);
      }
      await page.close();
    }

    // ---- L3 timeline chips, L8 composer, L7 settings (1280x800, panel 360) ----
    {
      const page = await open({ width: 1280, height: 800 }, { panel: 360, inbox: 'left' });
      await page.locator('[data-agent="w1"]').click();
      await page.waitForSelector('.panel.open');
      await page.waitForTimeout(500);
      const foot = (await page.locator('.cbar .chips').innerText()).replace(/\s+/g, ' ').trim();
      check(foot === 'haiku-5.5 · medium · lean', `composer footer: "${foot}"`);
      await shot(page, 'p4fix-ui-composer-footer.png');
      await page.locator('.p-tab', { hasText: 'Timeline' }).click();
      await page.waitForSelector('.tl-chip');
      await page.waitForTimeout(400);
      const tops = await page.locator('.tl-chip').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
      check(new Set(tops).size === 1, `timeline chips on one row (${tops.join(',')})`);
      const sc = await page.locator('.tl-chips').evaluate((el) => ({ over: el.scrollWidth > el.clientWidth, left: el.scrollLeft }));
      log(`chips: scrolls=${sc.over}`);
      if (sc.over) {
        check((await page.locator('.tl-bar.fade-r').count()) === 1, 'timeline: right edge fades while more chips are off to the right');
        await shot(page, 'p4fix-ui-timeline-chips-360.png');
        await page.locator('.tl-chips').evaluate((el) => (el.scrollLeft = el.scrollWidth));
        await page.waitForTimeout(150);
        check((await page.locator('.tl-bar.fade-r').count()) === 0 && (await page.locator('.tl-bar.fade-l').count()) === 1, 'timeline: fade moves to the left edge at the end');
        await shot(page, 'p4fix-ui-timeline-chips-360-end.png');
        await page.locator('.tl-chip', { hasText: 'Errors' }).click();
        await page.waitForTimeout(200);
        check((await page.locator('.tl-ev').count()) === 1, 'timeline: the last chip (scrolled to) filters');
      } else await shot(page, 'p4fix-ui-timeline-chips-360.png');
      await page.close();
    }
    {
      // an unknown mode value (mocks used 'normal'): no dangling separator
      const page = await open({ width: 1280, height: 800 }, { panel: 360, mode: 'normal' });
      await page.locator('[data-agent="w1"]').click();
      await page.waitForSelector('.cbar .chips');
      const foot = (await page.locator('.cbar .chips').innerText()).replace(/\s+/g, ' ').trim();
      check(!/·\s*$/.test(foot) && !/^\s*·/.test(foot), `composer footer with an odd mode value: "${foot}"`);
      await page.close();
    }
    for (const size of [
      { width: 1280, height: 800 },
      { width: 1920, height: 1080 },
    ]) {
      const tag = `${size.width}x${size.height}`;
      const page = await open(size);
      await page.locator('button[aria-label="Settings"]').click();
      await page.waitForSelector('.gs-every');
      await page.waitForTimeout(400);
      const border = () => page.locator('.gs-every .txt.num').evaluate((el) => ({ b: getComputedStyle(el).borderTopColor, bg: getComputedStyle(el).backgroundColor, c: getComputedStyle(el).color, o: getComputedStyle(el.closest('.gs-sub')!).opacity }));
      const sw = page.locator('button[role=switch][aria-label="Milestones: notify"]');
      if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click();
      await page.waitForTimeout(300);
      let st = await border();
      log(`${tag} on: ${JSON.stringify(st)}`);
      check(st.b === 'rgb(59, 62, 69)', `${tag}: milestone number box uses the stronger border when on`);
      await page.locator('.gs-every').scrollIntoViewIfNeeded();
      await shot(page, `p4fix-ui-settings-on-${tag}.png`);
      // turn the milestones rule off
      await sw.click();
      await page.waitForTimeout(400);
      st = await border();
      log(`${tag} off: ${JSON.stringify(st)}`);
      check(st.b === 'rgb(59, 62, 69)' && Number(st.o) >= 0.5 && Number(st.o) < 1, `${tag}: still has the border when off, only dimmed (opacity ${st.o})`);
      await shot(page, `p4fix-ui-settings-off-${tag}.png`);
      await page.close();
    }

    if (problems.length) throw new Error(`page problems:\n${problems.join('\n')}`);
    log('all ok');
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
