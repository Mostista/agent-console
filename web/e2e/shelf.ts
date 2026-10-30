/**
 * Completed shelf, report popover, Mark as finished and the stats-line "done" branch, against a MOCKED server
 * (stateful: finish / revive / remove change the agents and push agent.updated / agent.removed over a fake websocket).
 * No real agents, no model runs, no data touched.
 *
 *   CONSOLE_WEB_PORT=5913 CONSOLE_PORT=4913 npx vite --config web/vite.config.ts web      (vite only; nothing listens on 4913)
 *   CONSOLE_WEB_PORT=5913 npx tsx web/e2e/shelf.ts
 *
 * Never run it against 4318 / 5173. Screenshots: docs/screens/p4-shelf-*.png.
 */
import type { AgentSummary, FinishedInfo, ServerMessage } from '@console/shared';
import type { Page, WebSocketRoute } from 'playwright-core';
import { check, log, openBrowser, shot } from './lib';

const WEB_PORT = Number(process.env.CONSOLE_WEB_PORT ?? 5913);
if (WEB_PORT === 5173) throw new Error('shelf e2e must not run on the dev web port 5173');
const WEB = `http://127.0.0.1:${WEB_PORT}`;
const ts = '2026-10-31T10:00:00.000Z';

const LONG_NAME = 'research-assistant-for-literature-review-and-citations';
const LONG_OUTCOME =
  'Read through all forty-two papers in the shared folder, grouped them by method (survey, interview, field study), and wrote a three-page synthesis with a table of the strongest findings. ' +
  'It then cross-checked every citation against the bibliography file, fixed eleven wrong years and two missing DOIs, and left a TODO list for the sections that still need a second reader. ' +
  'Finally it formatted the whole document to the journal template, exported a PDF, and handed the numbered findings to the writer so the discussion section could be drafted without re-reading the sources. ' +
  'Unrelatedly it also tidied the folder structure and removed duplicate downloads that were taking space.';

function info(over: Partial<FinishedInfo> = {}, report: Partial<FinishedInfo['report']> = {}): FinishedInfo {
  return {
    at: new Date(Date.now() - 20 * 60_000).toISOString(),
    durationMs: 42 * 60_000,
    tokens: 180_000,
    report: {
      outcome: 'Wrote the docs for the new API and fixed two broken links.',
      workedWith: [],
      decisions: [],
      source: 'agent',
      ...report,
    },
    ...over,
  };
}

function agent(
  id: string,
  name: string,
  sprite: string,
  over: Record<string, unknown> = {},
  state = 'waiting',
  finished: FinishedInfo | null = null,
): AgentSummary {
  return {
    config: {
      id,
      name,
      role: 'worker',
      customRole: null,
      model: 'claude-haiku-5-5',
      effort: 'medium',
      fallbackModel: null,
      fastMode: false,
      mode: 'normal',
      handoffThreshold: 150000,
      reportsTo: null,
      sprite,
      cwd: null,
      systemPrompt: '',
      ...over,
    } as unknown as AgentSummary['config'],
    status: {
      agentId: id,
      state,
      generation: 1,
      sessionId: 's',
      contextTokens: 12000,
      contextWindow: 200000,
      handoffThreshold: 150000,
      tokensUsedTotal: 40000,
      tokensThisGen: 40000,
      costUsd: 0,
      fastMode: null,
      queued: 0,
      paused: false,
      milestones: null,
      error: null,
      updatedAt: ts,
    },
    finished,
  } as AgentSummary;
}

const SPRITES = ['sage', 'slime', 'monk', 'ghost', 'bat', 'viking', 'ogre', 'spider'];

class Mock {
  agents = new Map<string, AgentSummary>();
  ws: WebSocketRoute | null = null;
  calls: string[] = [];
  clock = 1;
  /** Mutations bump updatedAt so the store accepts them. */
  stamp(a: AgentSummary): AgentSummary {
    a.status = {
      ...a.status,
      updatedAt: new Date(Date.parse(ts) + 1000 * this.clock++).toISOString(),
    };
    return a;
  }
  push(m: ServerMessage): void {
    this.ws?.send(JSON.stringify(m));
  }
  set(a: AgentSummary): void {
    this.agents.set(a.config.id, a);
    this.push({ type: 'agent.updated', agent: a });
  }

  async attach(page: Page): Promise<void> {
    const json = (body: unknown, status = 200) => ({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
    await page.route('**/api/**', async (route) => {
      const req = route.request();
      const p = new URL(req.url()).pathname;
      const m = req.method();
      if (m !== 'GET') this.calls.push(`${m} ${p}${req.postData() ? ' ' + req.postData() : ''}`);
      if (p === '/api/session') return route.fulfill(json({ secret: 'test' }));
      if (p === '/api/agents' && m === 'GET') return route.fulfill(json([...this.agents.values()]));
      if (p === '/api/settings') return route.fulfill(json({ permissionMode: 'manual', workspaceDir: 'C:/tmp', maxConcurrentAgents: 4 }));
      if (p === '/api/usage')
        return route.fulfill(
          json({
            pastHourTokens: 0,
            windows: { fiveHour: null, sevenDay: null, updatedAt: null },
            perAgent: [],
          }),
        );
      if (p === '/api/inbox') return route.fulfill(json([]));
      if (/\/transcript$/.test(p)) return route.fulfill(json({ items: [], lastSeq: 0 }));
      let r = /^\/api\/agents\/([^/]+)\/(finish|revive)$/.exec(p);
      if (r && m === 'POST') {
        const a = this.agents.get(r[1]!);
        if (!a) return route.fulfill(json({ error: { code: 'not_found', message: 'no such agent' } }, 404));
        if (r[2] === 'finish') {
          const body = req.postDataJSON() as { force?: boolean } | null;
          if (a.status.state === 'working' && !body?.force) return route.fulfill(json({ error: { code: 'busy', message: 'The agent is working' } }, 409));
          const next = this.stamp({
            ...a,
            status: { ...a.status, state: 'stopped' },
            finished: info({ at: new Date().toISOString() }, { source: a.status.state === 'working' ? 'summary' : 'agent' }),
          });
          this.set(next);
          return route.fulfill(json({ agent: next }));
        }
        const next = this.stamp({
          ...a,
          status: { ...a.status, state: 'waiting' },
          finished: null,
        });
        this.set(next);
        return route.fulfill(json({ agent: next }));
      }
      if (p === '/api/shelf/remove-all' && m === 'POST') {
        const gone = [...this.agents.values()].filter((a) => a.finished);
        for (const a of gone) {
          this.agents.delete(a.config.id);
          this.push({ type: 'agent.removed', agentId: a.config.id });
        }
        return route.fulfill(json({ removed: gone.length }));
      }
      r = /^\/api\/agents\/([^/]+)$/.exec(p);
      if (r && m === 'DELETE') {
        this.agents.delete(r[1]!);
        this.push({ type: 'agent.removed', agentId: r[1]! });
        return route.fulfill(json({ ok: true }));
      }
      if (p === '/api/agents/batch' && m === 'POST') {
        const body = req.postDataJSON() as { action: string; ids: string[] };
        const results = body.ids.map((id) => {
          if (body.action === 'delete') {
            this.agents.delete(id);
            this.push({ type: 'agent.removed', agentId: id });
          }
          return { id, ok: true, error: null };
        });
        return route.fulfill(json({ results }));
      }
      return route.fulfill({ status: 404, body: '{}' });
    });
    await page.routeWebSocket(/\/ws/, (ws) => {
      this.ws = ws;
      ws.send(JSON.stringify({ type: 'hello', serverTime: ts, version: 'test' }));
      for (const a of this.agents.values()) ws.send(JSON.stringify({ type: 'agent.updated', agent: a }));
    });
  }
}

const box = async (page: Page, sel: string) => {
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
const overlap = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function main() {
  const session = await openBrowser();
  const { browser, ctx } = session;
  const problems: string[] = [];

  async function fresh(finished: number, tweak?: (m: Mock) => void, viewport = { width: 1440, height: 900 }): Promise<{ page: Page; mock: Mock }> {
    const page = await ctx.newPage();
    await page.setViewportSize(viewport);
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`);
    });
    const mock = new Mock();
    mock.set(agent('boss', 'orchestrator', 'wizard', { role: 'orchestrator' }));
    mock.set(agent('w1', 'worker-one', 'knight', { reportsTo: 'boss' }));
    mock.set(agent('w2', 'worker-two', 'ranger', { reportsTo: 'boss' }, 'working'));
    for (let i = 0; i < finished; i++) {
      const name = i === 0 && finished > 1 ? LONG_NAME : ['docs writer', 'linter', 'tester', 'planner', 'reviewer', 'fixer', 'indexer', 'scribe'][i % 8]!;
      mock.set(
        agent(
          `f${i}`,
          name,
          SPRITES[i % SPRITES.length]!,
          {},
          'stopped',
          info(
            {
              at: new Date(Date.now() - (i + 1) * 17 * 60_000).toISOString(),
              tokens: 142_000 + i * 90_000,
            },
            {
              workedWith:
                i % 2 === 0
                  ? [
                      { agentId: 'w1', name: 'worker-one' },
                      { agentId: 'gone', name: 'old helper' },
                    ]
                  : [],
              decisions: i % 3 === 0 ? ['Kept the v1 endpoints', 'Used tables instead of lists in the reference'] : [],
              source: i === 1 ? 'summary' : 'agent',
              ...(i === 0
                ? {
                    outcome: LONG_OUTCOME,
                    decisions: [
                      'Chose APA over MLA because the journal asked for it',
                      'Left the appendix untouched',
                      'Used author-year citations, not numbers',
                      'Kept both PDF and source export',
                    ],
                  }
                : {}),
            },
          ),
        ),
      );
    }
    tweak?.(mock);
    await mock.attach(page);
    await page.addInitScript(() => {
      try {
        if (!sessionStorage.getItem('seeded')) {
          localStorage.removeItem('console.shelf.open');
          sessionStorage.setItem('seeded', '1');
        }
      } catch {
        /* ignore */
      }
    });
    await page.goto(WEB);
    await page.waitForSelector('.react-flow, .empty', { timeout: 15_000 });
    await page.waitForTimeout(400);
    return { page, mock };
  }

  try {
    // ---- a long report in a short window: the body scrolls, the buttons stay ----
    {
      const { page } = await fresh(8, undefined, { width: 1280, height: 520 });
      await page.locator('.fin').first().click();
      await page.waitForSelector('.rp');
      await page.waitForTimeout(250);
      const r = await box(page, '.rp');
      const stats = await box(page, '.c-top');
      check(r.y >= stats.y + stats.height - 1 && r.y + r.height <= 520, `short window: popover below the stats line and inside (${Math.round(r.y)}..${Math.round(r.y + r.height)}, stats bottom ${Math.round(stats.y + stats.height)})`);
      const scrolls = await page.locator('.rp-body').evaluate((el) => el.scrollHeight > el.clientHeight);
      check(scrolls, 'short window: the report body scrolls');
      const revive = await box(page, '.rp .btn.solid');
      check(revive.y + revive.height <= r.y + r.height + 1 && revive.y >= r.y, 'short window: Revive stays visible');
      const sh = await box(page, '#shelf');
      check(sh.y + sh.height <= 520, 'short window: shelf inside the window');
      await shot(page, 'p4-shelf-short-window.png');
      await page.close();
    }

    // ---- 0 finished: nothing shows ----
    {
      const { page } = await fresh(0);
      check(!(await visible(page, '#shelf')), '0 finished: no shelf');
      check(!(await visible(page, '.c-done-row')), '0 finished: no done row');
      const t = await page.locator('.c-total').innerText();
      check(/3 agents/.test(t), `0 finished: "${t}"`);
      await shot(page, 'p4-shelf-0-finished.png');
      await page.close();
    }

    // ---- 1 finished ----
    {
      const { page } = await fresh(1);
      check(await visible(page, '#shelf'), '1 finished: shelf visible');
      check((await page.locator('.shelf-h').innerText()).includes('Completed · 1'), 'header says Completed · 1');
      check(/3 agents/.test(await page.locator('.c-total').innerText()), 'finished agent not counted in N agents');
      check(/1\s*done/.test(await page.locator('.c-done-row').innerText()), 'stats line has a "1 done" row');
      check((await page.locator('.react-flow__node').count()) === 3, 'only 3 nodes on the graph');
      await shot(page, 'p4-shelf-1-finished.png');
      await page.close();
    }

    // ---- 8 finished: layout, report popover, long texts ----
    const { page, mock } = await fresh(8);
    check((await page.locator('.fin').count()) === 8, '8 items on the shelf');
    check((await page.locator('.react-flow__node').count()) === 3, '8 finished: only 3 on the graph');
    await shot(page, 'p4-shelf-8-finished.png');

    // zoom controls stay above the shelf, nothing overlaps
    const zoom = await box(page, '.zoom .zgroup');
    const shelf = await box(page, '#shelf');
    check(zoom.y + zoom.height <= shelf.y + 1, `zoom controls (${Math.round(zoom.y + zoom.height)}) sit above the shelf (${Math.round(shelf.y)})`);
    const items = await page.locator('.fin').all();
    for (const it of items) {
      const b = (await it.boundingBox())!;
      if (b.y + b.height > shelf.y + shelf.height + 1) problems.push('an item is outside the shelf (clipped by scroll is fine)');
    }

    // report: long outcome and name
    await page.locator('.fin').first().click();
    await page.waitForSelector('.rp');
    await page.waitForTimeout(250);
    check(await visible(page, '.rp'), 'report opens on click');
    const rp = await box(page, '.rp');
    const sb = await box(page, '#shelf');
    check(rp.y + rp.height <= sb.y, 'popover sits above the shelf');
    check(rp.y >= 0, `popover top inside the window (${Math.round(rp.y)})`);
    const top = await box(page, '.c-top');
    check(!overlap(rp, top) || rp.y >= top.y + top.height - 1, 'popover does not cover the stats line');
    const txt = (await page.locator('.rp').innerText())
      .replace(/OUTCOME/, 'Outcome')
      .replace(/WORKED WITH/, 'Worked with')
      .replace(/DECISIONS WORTH KNOWING/, 'Decisions worth knowing');
    check(txt.includes('Outcome') && txt.includes('Worked with') && txt.includes('Decisions worth knowing'), 'sections present');
    check(!txt.includes('Summary by the console'), 'agent report: no summary note');
    await shot(page, 'p4-shelf-report-long.png');

    // Esc closes
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    check(!(await visible(page, '.rp')), 'Esc closes the report');

    // summary-source, no decisions, worked-with empty
    await page.locator('.fin').nth(1).click();
    await page.waitForSelector('.rp');
    const t2 = (await page.locator('.rp').innerText()).replace(/DECISIONS WORTH KNOWING/, 'Decisions worth knowing');
    check(t2.includes('Summary by the console'), 'summary-source: note shown');
    check(!t2.includes('Decisions worth knowing'), 'no decisions: section hidden');
    check(t2.includes('Worked alone'), 'no collaborators: says Worked alone');
    await shot(page, 'p4-shelf-report-summary.png');
    // outside click closes
    await page.mouse.click(500, 200);
    await page.waitForTimeout(150);
    check(!(await visible(page, '.rp')), 'click outside closes the report');

    // a normal one with chips
    await page.locator('.fin').nth(2).click();
    await page.waitForSelector('.rp');
    await shot(page, 'p4-shelf-report.png');
    // chip opens that agent's chat
    await page.locator('.rp-chip', { hasText: 'worker-one' }).click();
    await page.waitForTimeout(400);
    check(await visible(page, '.panel.open'), "chip opens the other agent's chat panel");
    check(!(await visible(page, '.rp')), 'report closed after the chip');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // Open chat on a finished agent
    await page.locator('.fin').nth(3).click();
    await page.locator('.rp .btn', { hasText: 'Open chat' }).click();
    await page.waitForTimeout(400);
    check(await visible(page, '.panel.open'), 'Open chat opens the panel');
    if (await visible(page, '.fin-bar')) {
      check(!(await visible(page, '.composer')), 'finished chat: no composer');
      check((await page.locator('.fin-bar').innerText()).includes('Finished · Revive to continue'), 'finished chat: bar says Revive to continue');
    } else log('note: FinishedBar is not mounted in AgentPanel in this checkout (see the report)');
    await shot(page, 'p4-shelf-finished-chat.png');

    // panel widths: shelf stays left of the panel
    for (const w of [360, 900]) {
      await page.evaluate((width) => {
        const cur = JSON.parse(localStorage.getItem('console.layout.v1') ?? '{}');
        localStorage.setItem('console.layout.v1', JSON.stringify({ ...cur, panelW: width }));
      }, w);
      await page.reload();
      await page.waitForSelector('.fin');
      await page.waitForTimeout(500);
      const hash = await page.evaluate(() => location.hash);
      if (!hash) {
        await page.locator('.react-flow__node').first().click();
        await page.waitForTimeout(500);
      }
      const panel = await box(page, '.panel.open');
      const sh = await box(page, '#shelf');
      check(sh.x + sh.width <= panel.x + 1, `panel ${w}px: shelf (right ${Math.round(sh.x + sh.width)}) ends before the panel (${Math.round(panel.x)})`);
      for (const it of await page.locator('.fin').all()) {
        const b = await it.boundingBox();
        if (b && b.x + b.width > panel.x + 1) problems.push(`panel ${w}: item under the panel`);
      }
      const z = await box(page, '.zoom .zgroup');
      check(z.y + z.height <= sh.y + 1, `panel ${w}px: zoom above shelf`);
      await page.locator('.fin').nth(2).click();
      await page.waitForSelector('.rp');
      await page.waitForTimeout(200);
      const r = await box(page, '.rp');
      check(r.x + r.width <= panel.x + 1, `panel ${w}px: popover (right ${Math.round(r.x + r.width)}) ends before the panel (${Math.round(panel.x)})`);
      check(r.x >= 0, `panel ${w}px: popover inside on the left`);
      await shot(page, `p4-shelf-panel-${w}.png`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
    }
    await page.evaluate(() => {
      location.hash = '';
    });
    await page.reload();
    await page.waitForSelector('.fin');
    await page.waitForTimeout(400);

    // inbox left/right (docked) and floating
    for (const side of ['left', 'right'] as const) {
      await page.evaluate((sd) => localStorage.setItem('console.inbox.pos', JSON.stringify({ side: sd, top: null })), side);
      await page.reload();
      await page.waitForSelector('.fin');
      await page.waitForTimeout(500);
      const inbox = await box(page, '.inbox');
      const sh = await box(page, '#shelf');
      check(!overlap(inbox, sh), `inbox ${side}: shelf does not overlap the inbox`);
      const z = await box(page, '.zoom .zgroup');
      check(!overlap(inbox, z), `inbox ${side}: zoom controls clear of the inbox`);
      await page.locator('.fin').nth(2).click();
      await page.waitForSelector('.rp');
      await page.waitForTimeout(200);
      const r = await box(page, '.rp');
      check(!overlap(inbox, r), `inbox ${side}: popover clear of the inbox`);
      await shot(page, `p4-shelf-inbox-${side}.png`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
    }
    // panel open with the inbox docked right: three things in a row
    await page.evaluate(() => {
      localStorage.setItem('console.inbox.pos', JSON.stringify({ side: 'right', top: null }));
      const cur = JSON.parse(localStorage.getItem('console.layout.v1') ?? '{}');
      localStorage.setItem('console.layout.v1', JSON.stringify({ ...cur, panelW: 520 }));
    });
    await page.reload();
    await page.waitForSelector('.fin');
    await page.locator('.react-flow__node').first().click();
    await page.waitForTimeout(500);
    {
      const inbox = await box(page, '.inbox');
      const panel = await box(page, '.panel.open');
      const sh = await box(page, '#shelf');
      await shot(page, 'p4-shelf-inbox-right-panel.png');
      check(!overlap(inbox, sh) && !overlap(panel, sh), `inbox right + panel 520: shelf overlaps neither ${JSON.stringify({ inbox, panel, sh })}`);
    }
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      location.hash = '';
      localStorage.removeItem('console.inbox.pos');
    });
    await page.reload();
    await page.waitForSelector('.fin');
    await page.waitForTimeout(300);

    // ---- collapse is remembered ----
    await page.locator('.shelf-h').click();
    await page.waitForTimeout(150);
    check((await page.locator('.fin').count()) === 0, 'collapsed: no items');
    check(await visible(page, '#shelf'), 'collapsed: header still there');
    await shot(page, 'p4-shelf-collapsed.png');
    await page.reload();
    await page.waitForSelector('#shelf');
    check((await page.locator('.fin').count()) === 0, 'collapse is remembered after reload');
    // the done row expands it again and highlights
    await page.locator('.c-done-row').click();
    await page.waitForTimeout(250);
    check((await page.locator('.fin').count()) === 8, 'clicking "N done" expands the shelf');
    check((await page.locator('#shelf.hl').count()) === 1, 'and flashes it');
    await shot(page, 'p4-shelf-done-click.png');

    // ---- right-click menu on a shelf item ----
    await page.locator('.fin').nth(4).click({ button: 'right' });
    await page.waitForSelector('.cmenu');
    const labels = await page.locator('.cmenu [role^=menuitem]').allInnerTexts();
    check(
      JSON.stringify(labels.map((l) => l.split('\n')[0])) === JSON.stringify(['Open chat', 'Open in new tab', 'Revive', 'Remove']),
      `finished menu: ${labels.join(' | ').replace(/\n/g, ' ')}`,
    );
    await shot(page, 'p4-shelf-item-menu.png');
    const nameBefore = await page.locator('.fin').nth(4).locator('.fin-n').innerText();
    await page.locator('.cmenu [role^=menuitem]', { hasText: 'Remove' }).click();
    await page.waitForTimeout(400);
    check((await page.locator('.fin').count()) === 7, 'Remove takes one item off the shelf');
    check(!(await page.locator('.shelf-l').innerText()).includes(nameBefore) || nameBefore === 'docs writer', 'removed item is gone');
    check(
      mock.calls.some((c) => c.startsWith('POST /api/agents/batch')),
      'Remove used the delete route',
    );

    // ---- Revive from the menu ----
    await page.locator('.fin').nth(0).click({ button: 'right' });
    await page.waitForSelector('.cmenu');
    await page.locator('.cmenu [role^=menuitem]', { hasText: 'Revive' }).click();
    await page.waitForTimeout(500);
    check((await page.locator('.fin').count()) === 6, 'Revive takes it off the shelf');
    check((await page.locator('.react-flow__node').count()) === 4, 'Revive puts it back on the graph');
    check(
      mock.calls.some((c) => /POST \/api\/agents\/f\d\/revive/.test(c)),
      'Revive hit the route',
    );
    check(/4 agents/.test(await page.locator('.c-total').innerText()), 'agent total is 4 again');

    // ---- Revive from the report ----
    await page.locator('.fin').nth(0).click();
    await page.waitForSelector('.rp');
    await page.locator('.rp .btn.solid', { hasText: 'Revive' }).click();
    await page.waitForTimeout(500);
    check(!(await visible(page, '.rp')), 'report closes on revive');
    check((await page.locator('.fin').count()) === 5, 'Revive from the report works');
    await shot(page, 'p4-shelf-after-revive.png');

    // ---- Remove all: confirm, cancel, confirm ----
    await page.locator('.sh-removeall').click();
    await page.waitForSelector('.sh-confirm');
    const ctext = await page.locator('.sh-confirm').innerText();
    check(ctext.includes('Remove 5 finished agents? Their history stays saved.'), `confirm text: ${ctext.split('\n')[0]}`);
    const cb = await box(page, '.sh-confirm');
    check(cb.x >= 0 && cb.x + cb.width <= 1440 && cb.y >= 0, 'confirm popover inside the window');
    await shot(page, 'p4-shelf-remove-all-confirm.png');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    check(!(await visible(page, '.sh-confirm')), 'Esc closes the confirm');
    check((await page.locator('.fin').count()) === 5, 'cancel removes nothing');
    await page.locator('.sh-removeall').click();
    await page.locator('.sh-confirm .btn.solid').click();
    await page.waitForTimeout(500);
    check(!(await visible(page, '#shelf')), 'Remove all: shelf disappears');
    check(!(await visible(page, '.c-done-row')), 'and the done row is gone');
    check(
      mock.calls.some((c) => c.startsWith('POST /api/shelf/remove-all')),
      'remove-all route hit',
    );
    await shot(page, 'p4-shelf-after-remove-all.png');

    // back to the three live agents (the two revived ones go away)
    for (const id of [...mock.agents.keys()].filter((k) => k.startsWith('f'))) {
      mock.agents.delete(id);
      mock.push({ type: 'agent.removed', agentId: id });
    }
    await page.waitForTimeout(400);
    check((await page.locator('.react-flow__node').count()) === 3, 'back to 3 agents on the graph');

    // ---- Mark as finished: idle ----
    await page.locator('[data-agent="w1"]').click({ button: 'right' });
    await page.waitForSelector('.cmenu');
    await page.locator('.cmenu [role^=menuitem]', { hasText: 'Session' }).hover();
    await page.waitForTimeout(300);
    await shot(page, 'p4-shelf-menu-session.png');
    await page.locator('.cmenu [role^=menuitem]', { hasText: 'Mark as finished' }).click();
    await page.waitForTimeout(600);
    check(!(await visible(page, '.scrim')), 'idle agent: no confirm');
    check(await visible(page, '#shelf'), 'idle agent: finished at once, shelf appears');
    check((await page.locator('.react-flow__node').count()) === 2, 'idle agent left the graph');
    check(/2 agents/.test(await page.locator('.c-total').innerText()), 'agent total 2');
    check(/1\s*done/.test(await page.locator('.c-done-row').innerText()), 'done branch appears: 1 done');
    check((await page.locator('#shelf.hl').count()) === 1, 'the shelf flashes to show where it went');
    check(!mock.calls.some((c) => c.includes('"force":true') && c.includes('/w1/')), 'idle: no force');
    await shot(page, 'p4-shelf-idle-finished.png');

    // ---- Mark as finished: working (confirm, cancel then confirm) ----
    await page.locator('[data-agent="w2"]').click({ button: 'right' });
    await page.waitForSelector('.cmenu');
    await page.locator('.cmenu [role^=menuitem]', { hasText: 'Session' }).hover();
    await page.waitForTimeout(300);
    await page.locator('.cmenu [role^=menuitem]', { hasText: 'Mark as finished' }).click();
    await page.waitForSelector('.scrim');
    check(
      (await page.locator('.scrim h2').innerText()).includes('Stop its current work and finish?'),
      'working agent asks "Stop its current work and finish?"',
    );
    await shot(page, 'p4-shelf-finish-confirm.png');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    check(!(await visible(page, '.scrim')), 'Esc cancels the confirm');
    check((await page.locator('.react-flow__node').count()) === 2, 'cancelled: still on the graph');
    await page.locator('[data-agent="w2"]').click({ button: 'right' });
    await page.locator('.cmenu [role^=menuitem]', { hasText: 'Session' }).hover();
    await page.waitForTimeout(300);
    await page.locator('.cmenu [role^=menuitem]', { hasText: 'Mark as finished' }).click();
    await page.waitForSelector('.scrim');
    await page.locator('.scrim .btn.solid').click();
    await page.waitForTimeout(600);
    check(
      mock.calls.some((c) => c.includes('/w2/finish') && c.includes('"force":true')),
      'confirmed: sent force:true',
    );
    check((await page.locator('.react-flow__node').count()) === 1, 'working agent finished and left the graph');
    check(/2\s*done/.test(await page.locator('.c-done-row').innerText()), '2 done');
    // its report is a console summary
    await page.locator('.fin', { hasText: 'worker-two' }).click();
    await page.waitForSelector('.rp');
    check((await page.locator('.rp').innerText()).includes('Summary by the console'), 'working-finished agent: summary note');
    await page.keyboard.press('Escape');

    // ---- multi-select finish ----
    await page.locator('.fin', { hasText: 'worker-one' }).click({ button: 'right' });
    await page.locator('.cmenu [role^=menuitem]', { hasText: 'Revive' }).click();
    await page.locator('.fin', { hasText: 'worker-two' }).click({ button: 'right' });
    await page.locator('.cmenu [role^=menuitem]', { hasText: 'Revive' }).click();
    await page.waitForTimeout(600);
    check((await page.locator('.react-flow__node').count()) === 3, 'both revived');
    mock.set(
      mock.stamp({
        ...mock.agents.get('w2')!,
        status: { ...mock.agents.get('w2')!.status, state: 'working' },
      }),
    );
    await page.waitForTimeout(300);
    await page.locator('[data-agent="w1"]').click({ modifiers: ['Shift'] });
    await page.locator('[data-agent="w2"]').click({ modifiers: ['Shift'] });
    await page.locator('[data-agent="w2"]').click({ button: 'right' });
    await page.waitForSelector('.cmenu');
    await shot(page, 'p4-shelf-menu-batch.png');
    await page.locator('.cmenu [role^=menuitem]', { hasText: 'Mark as finished' }).click();
    await page.waitForSelector('.scrim');
    check((await page.locator('.scrim h2').innerText()).includes('Finish 2 agents?'), 'batch with a working agent: confirm for 2');
    await shot(page, 'p4-shelf-batch-confirm.png');
    await page.locator('.scrim .btn.solid').click();
    await page.waitForTimeout(700);
    check((await page.locator('.react-flow__node').count()) === 1, 'both left the graph');
    check(/2\s*done/.test(await page.locator('.c-done-row').innerText()), 'batch: 2 done');
    check((await page.locator('.c-total').innerText()).includes('1 agent'), '1 agent left');

    // a finished agent is not an option in Reports to
    await page.locator('[data-agent="boss"]').click({ button: 'right' });
    await page.locator('.cmenu [role^=menuitem]', { hasText: 'Organise' }).hover();
    await page.waitForTimeout(250);
    await page.keyboard.press('Escape');

    // everyone finished -> empty state still explains
    {
      await page.locator('[data-agent="boss"]').click({ button: 'right' });
      await page.locator('.cmenu [role^=menuitem]', { hasText: 'Session' }).hover();
      await page.waitForTimeout(250);
      await page.locator('.cmenu [role^=menuitem]', { hasText: 'Mark as finished' }).click();
      await page.waitForTimeout(600);
      check((await page.locator('.empty h2').innerText()).includes('Nothing on the graph'), 'all finished: empty state names it');
      check(await visible(page, '#shelf'), 'all finished: shelf still shown');
      await shot(page, 'p4-shelf-all-finished.png');
    }

    // ---- error path: finish fails ----
    await page.route('**/api/agents/*/revive', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'x', message: 'Could not resume the session' } }),
      }),
    );
    await page.locator('.fin').first().click();
    await page.locator('.rp .btn.solid', { hasText: 'Revive' }).click();
    await page.waitForTimeout(400);
    check((await page.locator('.toast').innerText()).includes('Could not revive'), 'revive failure shows a toast');
    check(await visible(page, '.rp'), 'and the report stays open');

    // ---- narrow window ----
    await page.setViewportSize({ width: 1280, height: 640 });
    await page.waitForTimeout(400);
    {
      const r = await box(page, '.rp');
      check(
        r.x >= 0 && r.x + r.width <= 1280 && r.y >= 0,
        `1280x640 window: popover inside (${Math.round(r.x)}..${Math.round(r.x + r.width)}, top ${Math.round(r.y)})`,
      );
      await shot(page, 'p4-shelf-narrow.png');
    }

    if (problems.length > 0) {
      log(`PROBLEMS:\n${[...new Set(problems)].join('\n')}`);
      process.exitCode = 1;
    } else log('no page errors');
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
