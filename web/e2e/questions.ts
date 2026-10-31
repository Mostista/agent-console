/**
 * Question cards (docs/interaction-spec.md, "Questions with options") against a MOCKED server: no agents, no model runs, no data touched.
 * Options (2 / 4 / 6, long ones), no options, long detail; answering by click, by "Other…", by number key, by Enter; Skip;
 * optimistic answered state, History, a failed send, delivery-failed retry; the inbox at 280px docked and floating; the Requests tab at 360px.
 *
 *   CONSOLE_WEB_PORT=5944 CONSOLE_PORT=4944 npx vite --config web/vite.config.ts web      (vite only; nothing listens on 4944)
 *   CONSOLE_WEB_PORT=5944 npx tsx web/e2e/questions.ts
 *
 * Every /api call is answered by this script, the websocket stays silent. Never run it against 4318 / 5173.
 * Screenshots: docs/screens/question-*.png (new files only).
 */
import type { AgentSummary, InboxItem } from '@console/shared';
import type { BrowserContext, Page } from 'playwright-core';
import { check, log, openBrowser, shot } from './lib';

const WEB_PORT = Number(process.env.CONSOLE_WEB_PORT ?? 5944);
if (WEB_PORT === 5173 || WEB_PORT === 4318) throw new Error('questions e2e must not run on the dev ports');
const WEB = `http://127.0.0.1:${WEB_PORT}`;

const T0 = Date.parse('2026-10-30T10:00:00.000Z');
const ts = (min: number) => new Date(T0 + min * 60_000).toISOString();

const agent = (id: string, name: string, sprite: string): AgentSummary => ({
  config: { id, name, role: 'worker', customRole: null, model: 'claude-haiku-5-5', effort: 'medium', fallbackModel: null, fastMode: false, mode: 'normal', handoffThreshold: 150000, reportsTo: null, sprite, cwd: null, systemPrompt: '' } as unknown as AgentSummary['config'],
  status: { agentId: id, state: 'waiting', generation: 1, sessionId: null, contextTokens: 0, contextWindow: null, handoffThreshold: 150000, tokensUsedTotal: 0, tokensThisGen: 0, costUsd: 0, fastMode: null, queued: 0, paused: false, milestones: null, error: null, updatedAt: ts(0) },
});

const item = (id: string, agentId: string, over: Partial<InboxItem>): InboxItem => ({
  id, agentId, kind: 'question', title: id, detail: null, tool: null, status: 'pending', comment: null, createdAt: ts(0), resolvedAt: null, blocking: false, agentSays: null, longInput: false, deliveryFailed: false, ...over,
});

const LONG_DETAIL = [
  'The landing page needs one **accent colour** that the whole site leans on. A few things to weigh:',
  '',
  '- Warm reads as friendly and fits a bakery',
  '- Cool looks clean but can feel clinical next to food photos',
  '- Monochrome is the safest for text contrast',
  '',
  'The hero photo is a golden-brown loaf, so a warm accent would blend into it instead of standing out. I can still make any of them work.',
  '',
  'This only affects the buttons, links and the header strip. Body text stays dark on cream whatever you pick. I will keep building the menu section and the opening hours while I wait for your answer.',
].join('\n');

const LONG_OPTION_A = 'Keep the existing sign-up flow exactly as it is, including the email confirmation step, and only restyle the buttons so they match the new palette';
const LONG_OPTION_B = 'Replace the email confirmation with a one-time code typed into the same screen, which removes a page load but changes the copy on three screens';

function fixtures(): InboxItem[] {
  return [
    item('q2', 'a1', { title: 'Which colour scheme should the bakery site use?', options: ['Warm (terracotta and cream)', 'Cool (slate and mint)'], createdAt: ts(9) }),
    item('q4', 'a2', { title: 'What should the shop be called on the page?', detail: 'The brief says "my bakery" but gives no name.', options: ['Hearth & Crumb', 'The Rising Loaf', 'Morning Batch', 'Flour Street'], createdAt: ts(8) }),
    item('q6', 'a1', { title: 'Which pages go in the first release?', options: ['Home', 'Menu', 'Opening hours', 'About us', 'Order online', 'Contact form'], createdAt: ts(7) }),
    item('qlong', 'a2', { title: 'How far should I go with the sign-up change?', options: [LONG_OPTION_A, LONG_OPTION_B, 'SupercalifragilisticexpialidociousSupercalifragilisticexpialidocious'], createdAt: ts(6) }),
    item('qfree', 'a1', { title: 'What tone should the copy have? Playful, formal, something else?', detail: LONG_DETAIL, createdAt: ts(5) }),
    item('qfree2', 'a2', { title: 'Any words the copy must avoid?', createdAt: ts(4) }),
    item('qfail', 'a1', { title: 'Is a dark theme in scope?', options: ['Yes', 'No'], createdAt: ts(3) }),
    item('qdel', 'a2', { title: 'Which font pairing?', kind: 'question', status: 'accepted', answer: 'Serif headings', deliveryFailed: true, options: ['Serif headings', 'All sans'], createdAt: ts(2), resolvedAt: ts(3) }),
    item('ap', 'a1', { kind: 'approval', title: 'Delete the old assets folder?', detail: 'It holds 14 unused PNGs.', createdAt: ts(1) }),
    item('sg', 'a2', { kind: 'suggestion', title: 'Add a favicon', detail: 'Small, but it makes the tab look finished.', createdAt: ts(0.5) }),
    item('pm', 'a1', { kind: 'approval', title: 'Bash', tool: 'Bash', detail: 'mkdir -p data/bats', agentSays: 'Create the folder', blocking: true, createdAt: ts(0.2) }),
  ];
}

interface Mock {
  items: InboxItem[];
  posts: Array<{ id: string; body: Record<string, unknown> }>;
  retries: string[];
  failOnce: Set<string>;
  delayMs: number;
}

async function mock(page: Page, delayMs = 350): Promise<Mock> {
  const m: Mock = { items: fixtures(), posts: [], retries: [], failOnce: new Set(['qfail']), delayMs };
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    if (p === '/api/session') return route.fulfill(json({ secret: 'test' }));
    if (p === '/api/agents') return route.fulfill(json([agent('a1', 'Ada', 'wizard'), agent('a2', 'Bo-the-very-long-named-builder', 'knight')]));
    if (p === '/api/settings') return route.fulfill(json({ permissionMode: 'manual', workspaceDir: 'C:/tmp', maxConcurrentAgents: 4 }));
    if (p === '/api/usage') return route.fulfill(json({ pastHourTokens: 0, windows: { fiveHour: null, sevenDay: null, updatedAt: null }, perAgent: [] }));
    if (p === '/api/inbox') return route.fulfill(json(m.items));
    if (/\/transcript$/.test(p)) return route.fulfill(json({ items: [], lastSeq: 0 }));
    const resolve = /^\/api\/inbox\/([^/]+)\/resolve$/.exec(p);
    if (resolve && req.method() === 'POST') {
      const id = resolve[1]!;
      const body = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>;
      m.posts.push({ id, body });
      await new Promise((r) => setTimeout(r, m.delayMs));
      if (m.failOnce.delete(id)) return route.fulfill(json({ error: { code: 'boom', message: 'The server could not take the answer' } }, 500));
      const it = m.items.find((i) => i.id === id)!;
      const accept = body.decision === 'accept';
      it.status = accept ? 'accepted' : 'vetoed';
      it.answer = typeof body.answer === 'string' ? body.answer : null;
      it.resolvedAt = ts(30);
      return route.fulfill(json({ item: it }));
    }
    const retry = /^\/api\/inbox\/([^/]+)\/retry-delivery$/.exec(p);
    if (retry && req.method() === 'POST') {
      m.retries.push(retry[1]!);
      const it = m.items.find((i) => i.id === retry[1])!;
      it.deliveryFailed = false;
      return route.fulfill(json({ item: it }));
    }
    return route.fulfill({ status: 404, body: '{}' });
  });
  await page.routeWebSocket(/\/ws/, () => undefined);
  return m;
}

async function open(ctx: BrowserContext, opts: { inboxW?: number; panelW?: number; float?: boolean; delayMs?: number; width?: number; height?: number } = {}): Promise<{ page: Page; m: Mock }> {
  const page = await ctx.newPage();
  await page.setViewportSize({ width: opts.width ?? 1440, height: opts.height ?? 900 });
  const m = await mock(page, opts.delayMs);
  await page.addInitScript((o) => {
    try {
      localStorage.setItem('console.layout.v1', JSON.stringify({ panelW: o.panelW, topH: 80, inboxW: o.inboxW, inboxH: null }));
      if (o.float) localStorage.setItem('console.inbox.pos', JSON.stringify({ side: 'right', top: 80 }));
    } catch {
      /* ignore */
    }
  }, { inboxW: opts.inboxW ?? 340, panelW: opts.panelW ?? 520, float: opts.float === true });
  await page.goto(WEB);
  await page.waitForSelector('.node', { timeout: 20_000 });
  await page.waitForSelector('.inbox article.card');
  return { page, m };
}

/** Anything inside the cards that sticks out of its card, or an option whose text is cut. */
async function clipped(page: Page, scope: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const bad: string[] = [];
    for (const card of document.querySelectorAll<HTMLElement>(`${sel} article.card`)) {
      const c = card.getBoundingClientRect();
      for (const el of card.querySelectorAll<HTMLElement>('*')) {
        if (el.closest('.cmd')) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right > c.right + 0.5 || r.left < c.left - 0.5) bad.push(`${card.dataset.item}: <${el.tagName.toLowerCase()} class="${el.className}"> ${Math.round(r.left)}..${Math.round(r.right)} outside ${Math.round(c.left)}..${Math.round(c.right)}`);
        if (el.matches('.q-opt, .q-t, .q-skip, .btn, .c-title') && el.scrollWidth > el.clientWidth + 1) bad.push(`${card.dataset.item}: <${el.className}> text cut (${el.scrollWidth} > ${el.clientWidth})`);
      }
    }
    return bad;
  }, scope);
}

/** Cards that overlap each other vertically. */
async function overlapping(page: Page, scope: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const cards = [...document.querySelectorAll<HTMLElement>(`${sel} article.card`)].map((c) => ({ id: c.dataset.item, r: c.getBoundingClientRect() }));
    const bad: string[] = [];
    for (let i = 1; i < cards.length; i++) if (cards[i]!.r.top < cards[i - 1]!.r.bottom - 0.5) bad.push(`${cards[i - 1]!.id} / ${cards[i]!.id}`);
    return bad;
  }, scope);
}

const card = (page: Page, id: string) => page.locator(`.inbox article.card[data-item="${id}"]`);

async function main(): Promise<void> {
  const { browser, ctx, errors } = await openBrowser();
  try {
    // ================= 1. the inbox, docked, 280px wide =================
    {
      const { page, m } = await open(ctx, { inboxW: 280, panelW: 360 });
      const w = (await page.locator('.inbox').boundingBox())!.width;
      check(Math.abs(w - 280) < 2, `inbox is 280px wide (${Math.round(w)})`);

      // structure of each question card
      const q2 = card(page, 'q2');
      check((await q2.locator('.q-opt:not(.q-other)').count()) === 2, 'q2: two option buttons');
      check((await q2.locator('.q-other').count()) === 1, 'q2: an "Other…" row after the options');
      check((await q2.locator('.q-skip').textContent()) === 'Skip — let the agent decide', 'q2: quiet Skip link');
      check((await q2.locator('.c-title').textContent()) === 'Which colour scheme should the bakery site use?', 'q2: the title is the question');
      check(/asks/.test((await q2.locator('.c-head').textContent()) ?? ''), 'q2: head reads "<name> asks"');
      check((await q2.locator('.c-actions').count()) === 0, 'q2: no Accept / Veto row');
      check((await q2.locator('.add-c').count()) === 0, 'q2: no comment button');
      check((await q2.locator('textarea').count()) === 0, 'q2: no text field until "Other…"');
      check((await card(page, 'q4').locator('.q-opt:not(.q-other)').count()) === 4, 'q4: four options');
      check((await card(page, 'q6').locator('.q-opt:not(.q-other)').count()) === 6, 'q6: six options');
      check((await card(page, 'q4').locator('.q-n').allTextContents()).join('') === '1234', 'q4: options are numbered 1 to 4');
      check((await card(page, 'q4').locator('.q-detail').count()) === 1, 'q4: detail under the title');
      check((await card(page, 'qfree').locator('textarea').count()) === 1, 'qfree: the text field is shown at once');
      check((await card(page, 'qfree').locator('.q-opt').count()) === 0, 'qfree: no option buttons');
      check(await card(page, 'qfree').getByRole('button', { name: 'Send' }).isDisabled(), 'qfree: Send is off while the field is empty');
      // unchanged kinds
      for (const id of ['ap', 'sg', 'pm']) {
        const c = card(page, id);
        check((await c.locator('.q-ans').count()) === 0, `${id}: no question controls`);
        check((await c.locator('.c-actions .btn').count()) === 2, `${id}: two buttons as before`);
        check((await c.locator('.add-c').count()) === 1, `${id}: comment button as before`);
      }
      check((await card(page, 'ap').locator('.c-actions .btn').allTextContents()).join('/') === 'Accept/Veto', 'approval: Accept / Veto');
      check((await card(page, 'pm').locator('.c-actions .btn').allTextContents()).join('/') === 'Approve/Deny', 'permission: Approve / Deny');

      // long detail clamps with Expand
      const longCard = card(page, 'qfree');
      const more = longCard.getByRole('button', { name: 'Expand' });
      check(await more.isVisible(), 'qfree: long detail has an Expand button');
      const folded = (await longCard.locator('.q-detail').boundingBox())!.height;
      check(folded < 5 * 12 * 1.45 + 8, `qfree: detail is clamped to about five lines (${Math.round(folded)}px)`);
      check((await card(page, 'q4').getByRole('button', { name: 'Expand' }).count()) === 0, 'q4: short detail has no Expand');
      await more.click();
      const expandedH = (await longCard.locator('.q-detail').boundingBox())!.height;
      check(expandedH > folded + 40, `qfree: Expand shows all of it (${Math.round(expandedH)}px)`);
      check((await longCard.getByRole('button', { name: 'Collapse' }).getAttribute('aria-expanded')) === 'true', 'qfree: button reports expanded');
      await longCard.getByRole('button', { name: 'Collapse' }).click();

      // long options wrap, nothing sticks out
      check((await clipped(page, '.inbox')).length === 0, `no clipped or overflowing content in the 280px inbox: ${(await clipped(page, '.inbox')).slice(0, 4).join(' | ')}`);
      check((await overlapping(page, '.inbox')).length === 0, 'cards do not overlap');
      await page.locator('.in-list').evaluate((el) => (el.scrollTop = 0));
      await shot(page, 'question-inbox-docked-280.png');
      await card(page, 'qlong').scrollIntoViewIfNeeded();
      await shot(page, 'question-long-options-280.png');
      await card(page, 'qfree').scrollIntoViewIfNeeded();
      await shot(page, 'question-free-text-280.png');

      // ---- answer by click: the card turns into "Answered" at once (server takes 350ms), never blinks out ----
      await card(page, 'q2').scrollIntoViewIfNeeded();
      await card(page, 'q2').locator('.q-opt', { hasText: 'Warm' }).click();
      const seen: string[] = [];
      for (let i = 0; i < 6; i++) {
        seen.push((await card(page, 'q2').count()) === 1 ? ((await card(page, 'q2').locator('.cd-l').textContent().catch(() => null)) ?? 'pending') : 'GONE');
        await page.waitForTimeout(80);
      }
      check(seen.every((s) => s !== 'GONE' && s !== 'pending'), `answered state shows at once and stays (${seen[0]})`);
      check(/Answered/.test(seen[0]!), 'the compact card says Answered');
      check((await card(page, 'q2').locator('.cd-s').textContent()) === 'Warm (terracotta and cream)', 'and shows the option that was picked');
      check(m.posts.length === 1 && m.posts[0]!.id === 'q2' && JSON.stringify(m.posts[0]!.body) === JSON.stringify({ decision: 'accept', answer: 'Warm (terracotta and cream)' }), `sent decision accept + the option as the answer: ${JSON.stringify(m.posts[0]?.body)}`);
      await shot(page, 'question-answered.png');

      // ---- answer by number key (focus on the card) ----
      await card(page, 'q4').locator('.c-title').click();
      check(await card(page, 'q4').evaluate((el) => el === document.activeElement), 'clicking the card focuses it');
      await page.keyboard.press('3');
      await page.waitForTimeout(50);
      check(m.posts.length === 2 && m.posts[1]!.id === 'q4' && m.posts[1]!.body.answer === 'Morning Batch', `key 3 answers with the third option: ${JSON.stringify(m.posts[1]?.body)}`);
      // a key past the last option does nothing
      await card(page, 'q6').locator('.c-title').click();
      await page.keyboard.press('7');
      await page.keyboard.press('a');
      await page.waitForTimeout(50);
      check(m.posts.length === 2, 'keys that are not an option do nothing');
      // key from a focused option button also works (focus is inside the card)
      await card(page, 'q6').locator('.q-opt').first().focus();
      await page.keyboard.press('6');
      await page.waitForTimeout(50);
      check(m.posts.length === 3 && m.posts[2]!.body.answer === 'Contact form', 'key 6 from a focused option answers with the sixth option');

      // ---- Other…: reveal, type, Enter sends ----
      await card(page, 'qlong').scrollIntoViewIfNeeded();
      await card(page, 'qlong').locator('.q-other').click();
      check((await card(page, 'qlong').locator('textarea').count()) === 1, 'Other… reveals a text field');
      check(await card(page, 'qlong').locator('textarea').evaluate((el) => el === document.activeElement), 'the field has focus');
      check((await card(page, 'qlong').locator('.q-other').count()) === 0, 'the Other… row is replaced by the field');
      await page.keyboard.press('2');
      check((await card(page, 'qlong').locator('textarea').inputValue()) === '2' && m.posts.length === 3, 'number keys type into the field instead of picking');
      await page.keyboard.press('Backspace');
      await shot(page, 'question-other-open.png');
      check(await card(page, 'qlong').getByRole('button', { name: 'Send' }).isDisabled(), 'Send is off while the field is empty');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(60);
      check((await card(page, 'qlong').locator('textarea').count()) === 0, 'Escape closes the field again');
      check(await card(page, 'qlong').locator('.q-other').evaluate((el) => el === document.activeElement), 'and puts focus back on Other…');
      await card(page, 'qlong').locator('.q-other').click();
      await page.keyboard.type('Keep it, but');
      await page.keyboard.press('Shift+Enter');
      await page.keyboard.type('restyle only');
      check((await card(page, 'qlong').locator('textarea').inputValue()) === 'Keep it, but\nrestyle only', 'Shift+Enter is a new line');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(50);
      check(m.posts.length === 4 && m.posts[3]!.id === 'qlong' && m.posts[3]!.body.decision === 'accept' && m.posts[3]!.body.answer === 'Keep it, but\nrestyle only', `Enter sends the typed text: ${JSON.stringify(m.posts[3]?.body)}`);

      // ---- no options: type + Send button ----
      await card(page, 'qfree').scrollIntoViewIfNeeded();
      await card(page, 'qfree').locator('textarea').fill('   ');
      check(await card(page, 'qfree').getByRole('button', { name: 'Send' }).isDisabled(), 'white space alone cannot be sent');
      await card(page, 'qfree').locator('textarea').fill('  Playful but not silly  ');
      await card(page, 'qfree').getByRole('button', { name: 'Send' }).click();
      await page.waitForTimeout(50);
      check(m.posts.length === 5 && m.posts[4]!.body.answer === 'Playful but not silly', `Send answers with the trimmed text: ${JSON.stringify(m.posts[4]?.body)}`);

      // ---- skip: veto, no answer ----
      await card(page, 'qfree2').scrollIntoViewIfNeeded();
      await card(page, 'qfree2').locator('.q-skip').click();
      await page.waitForTimeout(50);
      check(m.posts.length === 6 && m.posts[5]!.id === 'qfree2' && JSON.stringify(m.posts[5]!.body) === JSON.stringify({ decision: 'veto' }), `Skip sends a veto without an answer: ${JSON.stringify(m.posts[5]?.body)}`);
      check(/Skipped/.test((await card(page, 'qfree2').locator('.cd-l').textContent()) ?? ''), 'the compact card says Skipped');

      // ---- a failed send: the card comes back with the error and the typed text ----
      await card(page, 'qfail').scrollIntoViewIfNeeded();
      await card(page, 'qfail').locator('.q-other').click();
      await page.keyboard.type('Yes, later');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.inbox article[data-item="qfail"] .c-err', { timeout: 3000 });
      check(/could not take the answer/.test((await card(page, 'qfail').locator('.c-err').textContent()) ?? ''), 'a failed send shows the server message');
      check((await card(page, 'qfail').locator('textarea').inputValue()) === 'Yes, later', 'and keeps what was typed');
      check(!(await card(page, 'qfail').getByRole('button', { name: 'Send' }).isDisabled()), 'and can be sent again');
      await shot(page, 'question-send-failed.png');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(80);
      check(m.posts.length === 8 && m.posts[7]!.body.answer === 'Yes, later', `the retry goes through (${m.posts.length} posts, focus on ${await page.evaluate(() => document.activeElement?.tagName + '.' + document.activeElement?.className)})`);

      // ---- delivery failed ----
      const del = card(page, 'qdel');
      await del.scrollIntoViewIfNeeded();
      check(/You answered this, but Bo-the-very-long-named-builder did not get the answer/.test((await del.locator('.c-fail').textContent()) ?? ''), 'delivery-failed text says "answered"');
      await shot(page, 'question-delivery-failed.png');
      await del.getByRole('button', { name: /retry/ }).click();
      await page.waitForTimeout(300);
      check(m.retries.join() === 'qdel', 'retry posts retry-delivery for that item');

      // ---- History ----
      await page.waitForTimeout(2000); // the compact cards leave
      await page.locator('.inbox').locator('.in-list').evaluate((el) => (el.scrollTop = el.scrollHeight));
      await page.getByRole('button', { name: /History/ }).click();
      const rows = page.locator('.hrow');
      const answeredRow = rows.filter({ hasText: 'Which colour scheme' });
      check(/Answered/.test((await answeredRow.locator('.tag').textContent()) ?? ''), 'History: the tag says Answered');
      check((await answeredRow.locator('[data-quote="answer"]').textContent()) === 'Warm (terracotta and cream)', 'History: the answer is quoted under the title');
      const skippedRow = rows.filter({ hasText: 'Any words the copy must avoid' });
      check(/Skipped/.test((await skippedRow.locator('.tag').textContent()) ?? ''), 'History: a skipped question says Skipped');
      check((await skippedRow.locator('[data-quote]').count()) === 0, 'History: nothing quoted for a skip');
      const ownWords = rows.filter({ hasText: 'How far should I go' });
      const quote = ownWords.locator('[data-quote="answer"]');
      check(/restyle only/.test((await quote.textContent()) ?? ''), 'History: the typed answer is quoted');
      await quote.click();
      check((await quote.getAttribute('aria-expanded')) === 'true', 'History: a click shows the whole answer');
      await answeredRow.scrollIntoViewIfNeeded();
      await shot(page, 'question-history.png');
      await page.close();
    }

    // ================= 2. docked at the default width, and a wide one =================
    {
      const { page } = await open(ctx, { inboxW: 340 });
      check((await clipped(page, '.inbox')).length === 0, 'no clipping at 340px');
      await shot(page, 'question-inbox-docked-340.png');
      await page.close();
    }

    // ================= 3. floating, 280px =================
    {
      const { page } = await open(ctx, { inboxW: 280, float: true });
      check((await page.locator('.inbox').getAttribute('data-docked')) === null, 'the inbox floats');
      const box = (await page.locator('.inbox').boundingBox())!;
      check(Math.abs(box.width - 280) < 2, 'floating inbox is 280px wide');
      check(box.y >= 0 && box.y + box.height <= 900, 'it stays inside the window');
      check((await clipped(page, '.inbox')).length === 0, 'no clipping while floating');
      await card(page, 'q4').scrollIntoViewIfNeeded();
      await shot(page, 'question-inbox-floating-280.png');
      // the list scrolls inside the floating card; options stay clickable
      await card(page, 'q4').locator('.q-opt').nth(1).click();
      await page.waitForTimeout(60);
      check(/Answered/.test((await card(page, 'q4').locator('.cd-l').textContent()) ?? ''), 'answering works in the floating inbox');
      await page.close();
    }

    // ================= 4. the Requests tab at a 360px panel =================
    {
      const { page, m } = await open(ctx, { inboxW: 280, panelW: 360, delayMs: 600 });
      await page.evaluate(() => (location.hash = '#agent=a1'));
      await page.waitForSelector('.panel.open');
      await page.getByRole('tab', { name: /^Requests/ }).click();
      await page.waitForSelector('.rq article.card');
      const pw = (await page.locator('.panel.open').boundingBox())!.width;
      check(Math.abs(pw - 360) < 3, `the panel is 360px wide (${Math.round(pw)})`);
      const rq = page.locator('.rq article.card');
      check((await rq.count()) >= 5, 'Ada has her cards in the Requests tab');
      check((await page.locator('.rq [data-item="q2"] .q-opt:not(.q-other)').count()) === 2, 'the same question card (q2) with its options');
      check(/Question/.test((await page.locator('.rq [data-item="q2"] .c-head').textContent()) ?? ''), 'panel header says "Question" (the agent is known)');
      check((await clipped(page, '.rq')).length === 0, `no clipping in the Requests tab: ${(await clipped(page, '.rq')).slice(0, 4).join(' | ')}`);
      check((await overlapping(page, '.rq')).length === 0, 'no overlapping cards in the Requests tab');
      await shot(page, 'question-requests-360.png');

      // answer in the panel by key and by clicking; the same item in the inbox follows
      await page.locator('.rq [data-item="q6"] .c-title').click();
      await page.keyboard.press('2');
      await page.waitForTimeout(80);
      check(m.posts.length === 1 && m.posts[0]!.body.answer === 'Menu', 'key 2 answers in the Requests tab');
      check(/Answered/.test((await page.locator('.rq [data-item="q6"] .cd-l').textContent()) ?? ''), 'the Requests tab shows Answered at once');
      check(/Answered/.test((await card(page, 'q6').locator('.cd-l').textContent().catch(() => '')) ?? ''), 'the inbox card for the same question shows it too');
      await page.waitForTimeout(2300);
      await page.locator('.rq [data-item="qfree"] textarea').fill('Warm and short');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(1200);
      const past = page.locator('.rq .rp');
      const row = past.filter({ hasText: 'Which pages go in the first release' });
      check(/Answered/.test((await row.locator('.tag').textContent()) ?? ''), 'Past: tag says Answered');
      check(/Your answer:\s*Menu/.test((await row.locator('[data-quote="answer"]').textContent()) ?? ''), 'Past: "Your answer: Menu"');
      await shot(page, 'question-requests-past-360.png');
      await page.close();
    }
  } finally {
    if (errors.length > 0) log(`browser errors:\n  ${errors.join('\n  ')}`);
    await browser.close();
  }
  // Vite refuses the @fontsource files when node_modules sits outside a git worktree (403 on /@fs/...): not an app error.
  const real = errors.filter((e) => !/status of 403/.test(e) && !/status of 500/.test(e));
  check(real.length === 0, 'no console or page errors');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
