/**
 * Layout glitch checks against a MOCKED server (no real agents, no model runs, no data touched): panel + inbox widths at 1280x800
 * and 1920x1080, inbox card headers and permission cards, long paths, tables and code blocks at 360px.
 *
 *   CONSOLE_WEB_PORT=5915 CONSOLE_PORT=4915 npx vite --config web/vite.config.ts web      (vite only; nothing listens on 4915)
 *   CONSOLE_WEB_PORT=5915 SHOT_PREFIX=fix-after npx tsx web/e2e/glitches.ts
 *
 * Every /api call is answered by this script; the websocket stays silent. Never run it against 4318 / 5173.
 * Screenshots: docs/screens/<SHOT_PREFIX>-*.png (default prefix "fix-after"; never overwrites the tracked screenshots).
 * Failed checks are listed at the end and exit non-zero; SOFT=1 keeps the exit code at 0 (for the "before" run).
 */
import type { AgentSummary, InboxItem, TranscriptItem } from '@console/shared';
import type { Page } from 'playwright-core';
import { log, openBrowser, shot } from './lib';

const WEB_PORT = Number(process.env.CONSOLE_WEB_PORT ?? 5915);
if (WEB_PORT === 5173) throw new Error('glitches e2e must not run on the dev web port 5173');
const WEB = `http://127.0.0.1:${WEB_PORT}`;
const PREFIX = process.env.SHOT_PREFIX ?? 'fix-after';
const ts = '2026-10-31T10:00:00.000Z';
const LONG = 'research-assistant-for-literature-review';

const failures: string[] = [];
function expect(cond: unknown, what: string): void {
  if (cond) log(`ok   ${what}`);
  else {
    log(`FAIL ${what}`);
    failures.push(what);
  }
}

async function section(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    expect(false, `${name} aborted: ${(e instanceof Error ? e.message : String(e)).split(String.fromCharCode(10))[0]}`);
  }
}

const agent = (id: string, name: string, sprite: string, reportsTo: string | null): AgentSummary => ({
  config: { id, name, role: 'worker', customRole: null, model: 'claude-haiku-5-5', effort: 'medium', fallbackModel: null, fastMode: false, mode: 'normal', handoffThreshold: 150000, reportsTo, sprite, cwd: null, systemPrompt: '' } as unknown as AgentSummary['config'],
  status: { agentId: id, state: 'idle', generation: 1, sessionId: null, contextTokens: 1000, contextWindow: 200000, handoffThreshold: 150000, tokensUsedTotal: 0, tokensThisGen: 0, costUsd: 0, fastMode: null, queued: 0, paused: false, milestones: null, error: null, updatedAt: ts } as unknown as AgentSummary['status'],
});

const item = (id: string, agentId: string, over: Partial<InboxItem>): InboxItem => ({
  id, agentId, kind: 'approval', title: 'Bash', detail: null, tool: 'Bash', status: 'pending', comment: null, createdAt: ts, resolvedAt: null, blocking: true, agentSays: null, longInput: false, deliveryFailed: false, ...over,
});
const ITEMS: InboxItem[] = [
  item('i1', 'a3', { detail: 'mkdir -p data/bats', agentSays: 'Create folder for the bats essay section' }),
  item('i2', 'a2', { tool: 'Edit', title: 'Edit', detail: JSON.stringify({ file_path: 'web/src/App.tsx' }), createdAt: '2026-10-31T10:01:00.000Z' }),
  item('i3', 'a3', { detail: `echo start\n…\n${'x'.repeat(40)}`, agentSays: 'Run the build', longInput: true, createdAt: '2026-10-31T10:02:00.000Z' }),
  item('i4', 'a1', { kind: 'suggestion', tool: null, title: 'Split the report into two files', detail: 'It is long enough to be unwieldy.', blocking: false, createdAt: '2026-10-31T10:03:00.000Z' }),
];

let seq = 0;
const say = (text: string): TranscriptItem => ({ kind: 'assistant_text', seq: ++seq, ts, messageId: `m${seq}`, blockIndex: 0, text });
const user = (text: string): TranscriptItem => ({ kind: 'user_message', seq: ++seq, ts, text }) as TranscriptItem;
const end = (): TranscriptItem => ({ kind: 'turn_end', seq: ++seq, ts, usage: { input: 1, cacheCreation: 0, cacheRead: 0, output: 1 }, durationMs: 4000, isError: false, subtype: 'success', resultText: '', costUsd: 0 });

const RICH = `Saved to C:\\Users\\moham\\Documents\\literature-review\\annotated-bibliography\\sources\\2026\\annotated-notes-final-version-2.docx and \`C:\\Users\\moham\\Documents\\literature-review\\annotated-bibliography\\summaries\\annotated-summary.md\`.

A plain path in prose: C:\\Users\\moham\\Documents\\literature_review\\annotatedbibliography\\sources\\2026\\annotated_notes.txt is the one, and a user path D:\\work\\projectfolder\\annotated_bibliography_drafts\\chapterone.

| Source | Authors | Year | DOI | Notes |
|--------|---------|------|-----|-------|
| Bats of the north | Ada Lovelace | 2019 | 10.1000/xyz123 | primary reference for the essay |
| Echolocation review | Bo Reviewer | 2021 | 10.1000/abc456 | useful for section two |

\`\`\`powershell
Get-ChildItem -Path C:\\Users\\moham\\Documents -Recurse -Filter *.docx | Where-Object { $_.Length -gt 1KB } | Select-Object -First 20 FullName, Length, LastWriteTime
\`\`\`
`;

const TRANSCRIPT: TranscriptItem[] = [
  user('Please put the literature together.'),
  say(RICH),
  end(),
  user(`[message from ${LONG}] I finished the first pass of the annotated bibliography and need your review of sections two and three before I continue.`),
  end(),
];

async function mock(page: Page): Promise<void> {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/api/session') return route.fulfill(json({ secret: 'test' }));
    if (p === '/api/agents') return route.fulfill(json([agent('a1', 'Ada', 'wizard', null), agent('a2', 'Bo', 'knight', 'a1'), agent('a3', LONG, 'rogue', 'a2')]));
    if (p === '/api/settings') return route.fulfill(json({ permissionMode: 'manual', workspaceDir: 'C:/tmp', maxConcurrentAgents: 4 }));
    if (p === '/api/usage') return route.fulfill(json({ pastHourTokens: 0, windows: { fiveHour: null, sevenDay: null, updatedAt: null }, perAgent: [] }));
    if (p === '/api/inbox') return route.fulfill(json(ITEMS));
    if (/\/transcript$/.test(p)) return route.fulfill(json({ items: TRANSCRIPT, lastSeq: seq }));
    return route.fulfill({ status: 404, body: '{}' });
  });
  await page.routeWebSocket(/\/ws/, () => undefined);
}

interface Box { x: number; y: number; width: number; height: number }
const box = async (page: Page, sel: string): Promise<Box | null> => page.locator(sel).first().boundingBox();

async function open(page: Page, vp: { w: number; h: number }, panelW: number, inboxW: number, side: 'left' | 'right', withPanel = true): Promise<void> {
  await page.setViewportSize({ width: vp.w, height: vp.h });
  await page.addInitScript(
    `localStorage.setItem('console.layout.v1', JSON.stringify({ panelW: ${panelW}, topH: 80, inboxW: ${inboxW} }));` +
      `localStorage.setItem('console.inbox.pos', JSON.stringify({ side: '${side}', top: null }));` +
      `localStorage.removeItem('console.inbox.collapsed');`,
  );
  await page.goto(withPanel ? `${WEB}/#agent=a1` : WEB);
  await page.waitForSelector('.node', { timeout: 20_000 });
  if (withPanel) await page.waitForSelector('.panel.open');
  await page.waitForTimeout(700);
}

/** Free canvas between what the docked inbox / open panel cover. */
async function strip(page: Page, vwidth: number): Promise<number> {
  const inbox = await box(page, '.inbox');
  const panel = await box(page, '.panel.open');
  let left = 0;
  let right = vwidth;
  if (inbox) {
    if ((await page.locator('.inbox').getAttribute('data-side')) === 'left') left = Math.max(left, inbox.x + inbox.width);
    else right = Math.min(right, inbox.x);
  }
  if (panel) right = Math.min(right, panel.x);
  return Math.round(right - left);
}

async function topBarIntact(page: Page): Promise<{ ok: boolean; why: string }> {
  return page.evaluate(() => {
    const btn = document.querySelector<HTMLElement>('.c-top .btn');
    const inboxEl = document.querySelector<HTMLElement>('.inbox');
    const inbox = inboxEl?.getBoundingClientRect();
    const panel = document.querySelector<HTMLElement>('.panel.open')?.getBoundingClientRect();
    if (!btn) return { ok: false, why: 'no button' };
    const r = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    let left = 0;
    let right = vw;
    if (inbox) (inboxEl!.dataset.side === 'left' ? (left = Math.max(left, inbox.right)) : (right = Math.min(right, inbox.x)));
    if (panel) right = Math.min(right, panel.x);
    const textFits = btn.scrollWidth <= btn.clientWidth + 1;
    const stats = document.querySelector<HTMLElement>('.c-stats');
    const statsShown = !!stats && getComputedStyle(stats).display !== 'none';
    const sr = statsShown ? stats!.getBoundingClientRect() : null;
    const inside = r.left >= left - 0.5 && r.right <= right + 0.5 && textFits;
    const statsInside = !sr || (sr.left >= left - 0.5 && sr.right <= right + 0.5);
    return { ok: inside && statsInside, why: `btn ${Math.round(r.left)}-${Math.round(r.right)} free ${left}-${right} textFits=${textFits} statsShown=${statsShown}` };
  });
}

async function main(): Promise<void> {
  const { browser, errors } = await openBrowser();
  try {
    // ---- 2. panel + inbox at both window sizes ----
    for (const vp of [{ w: 1280, h: 800 }, { w: 1920, h: 1080 }]) {
      for (const panelW of [360, 900]) {
        for (const side of ['left', 'right'] as const) {
          const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 1 });
          const page = await ctx.newPage();
          await mock(page);
          await open(page, vp, panelW, 340, side);
          const tag = `${vp.w}x${vp.h} panel ${panelW} inbox ${side}`;
          const s = await strip(page, vp.w);
          expect(s >= 300, `${tag}: graph strip is ${s}px (>= 300)`);
          const bar = await topBarIntact(page);
          expect(bar.ok, `${tag}: top bar intact (${bar.why})`);
          if (vp.w === 1280 && panelW === 900) await shot(page, `${PREFIX}-${vp.w}x${vp.h}-panel${panelW}-inbox-${side}.png`);
          await ctx.close();
        }
      }
    }

    // window resize and inbox width changes re-clamp the panel
    {
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      await mock(page);
      await open(page, { w: 1920, h: 1080 }, 900, 340, 'right');
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForTimeout(600);
      expect((await strip(page, 1280)) >= 300, `shrinking the window from 1920 to 1280 re-clamps the panel (strip ${await strip(page, 1280)})`);
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.waitForTimeout(600);
      const wide = await box(page, '.panel.open');
      expect(!!wide && wide.width >= 890, `growing the window gives the panel its 900px back (${wide?.width})`);
      // wider inbox preference
      await page.evaluate("localStorage.setItem('console.layout.v1', JSON.stringify({ panelW: 900, topH: 80, inboxW: 560 }))");
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.reload();
      await page.waitForSelector('.panel.open');
      await page.waitForTimeout(700);
      expect((await strip(page, 1280)) >= 300, `inbox 560 + panel 900 at 1280: strip ${await strip(page, 1280)} (>= 300)`);
      // a collapsed inbox is only a header: the panel may use that room (and the strip is still >= 300), and it re-fits when it opens again
      await page.evaluate("localStorage.setItem('console.layout.v1', JSON.stringify({ panelW: 900, topH: 80, inboxW: 340 }))");
      await page.reload();
      await page.waitForSelector('.panel.open');
      await page.waitForTimeout(600);
      await page.locator('.in-fold').click();
      await page.waitForTimeout(500);
      const wider = await box(page, '.panel.open');
      expect(!!wider && wider.width >= 890, `collapsing the inbox gives the panel its room back (${wider?.width})`);
      expect(1280 - (wider?.width ?? 0) >= 300, `with the inbox collapsed the strip is still >= 300 (${1280 - (wider?.width ?? 0)})`);
      await page.locator('.in-fold').click();
      await page.waitForTimeout(500);
      expect((await strip(page, 1280)) >= 300, `expanding the inbox again re-fits the panel (strip ${await strip(page, 1280)})`);
      // dragging the panel's handle as far left as it goes keeps the strip too
      const h = (await box(page, '.p-resize'))!;
      await page.mouse.move(h.x + 4, h.y + 300);
      await page.mouse.down();
      await page.mouse.move(60, h.y + 300, { steps: 12 });
      await page.mouse.up();
      await page.waitForTimeout(400);
      expect((await strip(page, 1280)) >= 300, `dragging the panel handle to the far left: strip ${await strip(page, 1280)} (>= 300)`);
      // a floating inbox takes room beside the panel just like a docked one
      const hd = (await box(page, '.in-head'))!;
      await page.mouse.move(hd.x + 110, hd.y + 20);
      await page.mouse.down();
      await page.mouse.move(hd.x + 110, 300, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(500);
      expect((await page.locator('.inbox').getAttribute('data-docked')) === null, 'the inbox floats after the drag');
      expect((await strip(page, 1280)) >= 300, `floating inbox + panel: strip ${await strip(page, 1280)} (>= 300)`);
      await ctx.close();
    }

    // a collapsed inbox on the left must not sit on top of "New agent"
    await section('collapsed inbox', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      page.setDefaultTimeout(4000);
      await mock(page);
      await page.addInitScript("localStorage.setItem('console.inbox.pos', JSON.stringify({ side: 'left', top: null })); localStorage.setItem('console.inbox.collapsed', 'true');");
      await page.goto(WEB);
      await page.waitForSelector('.node');
      await page.waitForTimeout(600);
      const btn = (await box(page, '.c-top .btn'))!;
      const inb = (await box(page, '.inbox'))!;
      const overlap = btn.x < inb.x + inb.width && btn.x + btn.width > inb.x && btn.y < inb.y + inb.height && btn.y + btn.height > inb.y;
      expect(!overlap, `collapsed inbox on the left does not cover New agent (button ${Math.round(btn.x)}-${Math.round(btn.x + btn.width)}, inbox ${Math.round(inb.x)}-${Math.round(inb.x + inb.width)})`);
      await shot(page, `${PREFIX}-collapsed-left.png`);
      await ctx.close();
    });

    // ---- 4/5/8: inbox cards at the narrowest inbox ----
    await section('inbox cards', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      page.setDefaultTimeout(4000);
      await mock(page);
      await open(page, { w: 1280, h: 800 }, 520, 280, 'right', false);
      const who = page.locator('article.card[data-item="i1"] .c-who');
      const t = await who.evaluate((el) => ({ text: el.textContent, clipped: el.scrollWidth > el.clientWidth + 1, title: el.getAttribute('title'), w: el.getBoundingClientRect().width }));
      const idTitle = await page.locator('article.card[data-item="i1"] .c-id').getAttribute('title');
      expect(!t.clipped && t.text === LONG && t.w >= 120 && idTitle === LONG, `4: the long agent name is shown in full (${Math.round(t.w)}px wide, clipped=${t.clipped}) and is the tooltip (${idTitle})`);
      const head = await page.locator('article.card[data-item="i1"] .c-head').evaluate((el) => el.getBoundingClientRect().height);
      log(`     card head height ${Math.round(head)}px`);
      expect((await page.locator('.c-says-l').count()) === 0, "5: no grey 'agent's description' / 'summary of the command' labels");
      const purpose = page.locator('article.card[data-item="i1"] .c-purpose');
      expect(((await purpose.textContent()) ?? '').startsWith('Create folder'), '5: the purpose is the card title');
      const info = page.locator('article.card[data-item="i1"] .c-info');
      expect(((await info.getAttribute('title')) ?? '') === 'Written by the agent. Check the command before approving.', '5: info glyph tooltip for the agent description');
      const info2 = page.locator('article.card[data-item="i2"] .c-info');
      expect(((await info2.getAttribute('title')) ?? '') === 'Summary of the command', '5: info glyph tooltip for a derived summary');
      expect((await page.locator('.c-note').count()) === 0, '8: no "is waiting for this" line');
      expect((await page.locator('article.card[data-item="i1"] .c-verb.amb').count()) === 1, '8: the amber verb is the blocking cue');
      const add = page.locator('article.card[data-item="i1"] .add-c');
      expect(((await add.getAttribute('aria-label')) ?? '') === 'Add comment' && ((await add.getAttribute('title')) ?? '') === 'Add comment', '8: add comment is a quiet icon button with a tooltip');
      expect((await page.locator('article.card[data-item="i1"]').getByRole('button', { name: 'Show command' }).count()) === 1, '8: Show command stays');
      expect((await page.locator('article.card[data-item="i3"] .c-long').count()) === 1, '5: long-command warning stays');
      await page.locator('article.card[data-item="i1"] .add-c').click();
      expect((await page.locator('article.card[data-item="i1"] textarea').count()) === 1, '8: the comment box still opens');
      await shot(page, `${PREFIX}-inbox-280.png`);
      await ctx.close();
    });

    // ---- 6/7/9/10/11 at a 360px panel ----
    await section('360px panel', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      page.setDefaultTimeout(4000);
      await mock(page);
      await open(page, { w: 1280, h: 800 }, 360, 340, 'left');
      await page.waitForSelector('.transcript .msg');
      await page.waitForTimeout(500);
      const open_ = page.locator('.panel.open .p-open');
      const ob = await open_.boundingBox();
      expect((await open_.getAttribute('aria-label')) === 'Open in tab' && (await open_.getAttribute('title')) === 'Open in tab', '11: Open in tab has aria-label and tooltip');
      expect(!!ob && ob.width >= 24 && (await open_.locator('svg').count()) === 1, `11: Open in tab is a visible external-link glyph (${Math.round(ob?.width ?? 0)}px wide)`);
      // paths break only after separators
      const splitWords = () =>
        page.evaluate(() => {
        const out: string[] = [];
        for (const a of document.querySelectorAll<HTMLElement>('.panel.open .md a.fl, .panel.open .md p')) {
          const text = a.textContent ?? '';
          const words = text.match(/[A-Za-z]{6,}/g) ?? [];
          for (const w of new Set(words)) {
            // a word is broken when a Range over it spans two line boxes
            const walker = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
            let n: Node | null;
            while ((n = walker.nextNode())) {
              const t = n.textContent ?? '';
              let i = t.indexOf(w);
              while (i >= 0) {
                const r = document.createRange();
                r.setStart(n, i);
                r.setEnd(n, i + w.length);
                if (new Set(Array.from(r.getClientRects()).map((q) => Math.round(q.top))).size > 1) out.push(w);
                i = t.indexOf(w, i + 1);
              }
            }
          }
        }
        return [...new Set(out)];
        });
      const bad = await splitWords();
      expect(bad.length === 0, `6: no word is split across lines in paths (${bad.join(', ') || 'none'})`);
      // sanity: the detector does see words cut mid-word once the break opportunities are taken away (what the page did before)
      await page.evaluate(() => document.querySelectorAll('.panel.open wbr').forEach((w) => w.remove()));
      const without = await splitWords();
      expect(without.length > 0, `6: sanity, without the <wbr> breaks the same text does split words (${without.join(', ') || 'none'})`);
      await page.reload();
      await page.waitForSelector('.panel.open .transcript .msg');
      await page.waitForTimeout(600);
      // table
      const tbl = page.locator('.panel.open .md .tbl').first();
      const cells = await tbl.locator('td, th').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
      expect(Math.min(...cells) >= 60, `7: table columns keep a minimum width (narrowest ${Math.min(...cells)}px)`);
      expect(await tbl.evaluate((el) => (el.querySelector('.tbl-s') ?? el).scrollWidth > (el.querySelector('.tbl-s') ?? el).clientWidth), '7: the table scrolls horizontally inside its box');
      expect(((await tbl.getAttribute('data-more')) ?? '').includes('r'), '7: scroll hint shows on the right edge');
      // code
      const code = page.locator('.panel.open .md .code').first();
      expect(((await code.getAttribute('data-more')) ?? '').includes('r'), '9: code block shows a right-edge scroll hint');
      await code.locator('pre').evaluate((el) => (el.scrollLeft = el.scrollWidth));
      await page.waitForTimeout(150);
      expect(((await code.getAttribute('data-more')) ?? '') === 'l', '9: the hint moves to the left edge at the far end');
      await code.locator('pre').evaluate((el) => (el.scrollLeft = 0));
      // note label
      const note = page.locator('.panel.open .note-head').first();
      await note.scrollIntoViewIfNeeded();
      const nh = await note.evaluate((el) => ({ h: el.getBoundingClientRect().height, name: (el.querySelector('b') as HTMLElement).scrollWidth > (el.querySelector('b') as HTMLElement).clientWidth, time: el.querySelector('.mono')?.getBoundingClientRect().top ?? 0, top: el.getBoundingClientRect().top }));
      expect(nh.h <= 24 && nh.name, `10: message-from label stays on one line with the name truncated (height ${Math.round(nh.h)}px)`);
      await page.locator('.panel.open .transcript').evaluate((el) => (el.scrollTop = 0));
      await shot(page, `${PREFIX}-chat-360-top.png`);
      await page.locator('.panel.open .transcript').evaluate((el) => (el.scrollTop = el.scrollHeight));
      await shot(page, `${PREFIX}-chat-360-bottom.png`);
      await ctx.close();
    });
  } finally {
    await browser.close();
  }
  const real = errors.filter((e) => !/status of 403/.test(e));
  if (real.length > 0) log(`browser errors:\n  ${real.join('\n  ')}`);
  if (failures.length > 0) {
    log(`${failures.length} FAILED:\n  - ${failures.join('\n  - ')}`);
    if (!process.env.SOFT) process.exit(1);
  } else log('all checks passed');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
