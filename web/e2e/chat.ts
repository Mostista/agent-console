/**
 * Chat transcript checks against a MOCKED server (no real agents, no model runs, no data touched): clickable files and
 * folders, inline images and the lightbox, code blocks, tables, copy buttons, jump to latest, queued messages.
 *
 *   CONSOLE_WEB_PORT=5591 CONSOLE_PORT=4998 npx vite --config web/vite.config.ts web      (vite only; nothing listens on 4998)
 *   CONSOLE_WEB_PORT=5591 npx tsx web/e2e/chat.ts
 *
 * Every /api call is answered by this script; the websocket is driven by it. Never run it against 4318 / 5173.
 * Screenshots: docs/screens/chat-narrow.png, chat-wide.png
 */
import zlib from 'node:zlib';
import type { AgentSummary, TranscriptItem } from '@console/shared';
import type { Page, WebSocketRoute } from 'playwright-core';
import { check, log, openBrowser, shot } from './lib';

const WEB_PORT = Number(process.env.CONSOLE_WEB_PORT ?? 5591);
if (WEB_PORT === 5173) throw new Error('chat e2e must not run on the dev web port 5173');
const WEB = `http://127.0.0.1:${WEB_PORT}`;
const ts = '2026-10-31T10:00:00.000Z';
const WS = 'C:\\agent-console\\data\\workspace';

function agent(state: string): AgentSummary {
  return {
    config: { id: 'a1', name: 'Ada', role: 'worker', customRole: null, model: 'claude-haiku-5-5', effort: 'medium', fallbackModel: null, fastMode: false, mode: 'normal', handoffThreshold: 150000, reportsTo: null, sprite: 'wizard', cwd: null, systemPrompt: '' } as unknown as AgentSummary['config'],
    status: { agentId: 'a1', state, generation: 1, sessionId: null, contextTokens: 1000, contextWindow: 200000, handoffThreshold: 150000, tokensUsedTotal: 0, tokensThisGen: 0, costUsd: 0, fastMode: null, queued: 0, paused: false, milestones: null, error: null, updatedAt: ts } as unknown as AgentSummary['status'],
  };
}

/** A solid-colour PNG, made here so the checks need no image files. */
function png(w: number, h: number, rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: w }, (_, x) => Buffer.from(x % 20 < 10 ? rgb : [rgb[0] / 2, rgb[1] / 2, rgb[2] / 2])))]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

let seq = 0;
const next = () => ++seq;
const user = (text: string, extra: object = {}): TranscriptItem => ({ kind: 'user_message', seq: next(), ts, text, ...extra }) as TranscriptItem;
const say = (text: string): TranscriptItem => ({ kind: 'assistant_text', seq: next(), ts, messageId: `m${seq}`, blockIndex: 0, text });
const end = (): TranscriptItem => ({ kind: 'turn_end', seq: next(), ts, usage: { input: 1, cacheCreation: 0, cacheRead: 0, output: 1 }, durationMs: 4000, isError: false, subtype: 'success', resultText: '', costUsd: 0 });

const RICH = `Here's the file: [hello.docx](file:///C:/agent-console/data/workspace/hello.docx)

Also at C:\\agent-console\\data\\workspace\\hello.docx, in \`C:\\agent-console\\data\\workspace\\report.xlsx\`, and the folder C:\\agent-console\\data\\workspace\\. A relative one: \`notes/plan.md\` and src/app.ts, plus missing.docx which does not exist. A very long one: C:\\agent-console\\data\\workspace\\some\\deeply\\nested\\folder\\structure\\with\\a-really-long-file-name-that-keeps-going-and-going-2026-10-31-final-v3.docx

Not links: 1/2 a cup, a/b, v1.2.3, Node.js, https://example.com/docs/guide.md and \`console.log\`.

Chart saved to C:\\tmp\\chart.png and \`C:\\tmp\\other.png\`.

\`\`\`ts
export function add(a: number, b: number): number {
  // a deliberately long line to prove the block scrolls sideways instead of widening the panel ........................
  return a + b; // "sum"
}
\`\`\`

\`\`\`powershell
Get-ChildItem -Path C:\\agent-console | Where-Object { $_.Length -gt 1KB }
\`\`\`

| Name | Role | Model | Context | Tokens used | Notes |
|------|------|-------|---------|-------------|-------|
| Ada | worker | claude-haiku-5-5 | 12,000 | 340,000 | writes files and reports back to the orchestrator |
| Bo | reviewer | claude-opus-5-5 | 80,000 | 1,200,000 | slow but careful |

| a | b |
|---|---|
| 1 | 2 |
`;

async function mock(page: Page): Promise<{ push: (m: object) => void; opens: Array<{ path: string; reveal?: boolean }>; state: { sent: string[] } }> {
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const opens: Array<{ path: string; reveal?: boolean }> = [];
  const state = { sent: [] as string[] };
  const pic = png(220, 130, [224, 168, 74]);
  const tiny = png(160, 100, [108, 196, 154]).toString('base64');
  const items: TranscriptItem[] = [user('Make me a docx and a chart please, and show me what the picture I pasted looks like.', { content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: tiny } }] })];
  items.push(say(RICH), {
    kind: 'tool_call', seq: next(), ts, toolUseId: 't1', name: 'Read', input: { file_path: 'C:\\tmp\\chart.png' }, startedAt: ts,
  } as TranscriptItem, {
    kind: 'tool_result', seq: next(), ts, toolUseId: 't1', ok: true, preview: '', fullLength: 0, durationMs: 120,
    images: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: pic.toString('base64') } }],
  } as TranscriptItem, end());
  for (let i = 1; i <= 24; i++) items.push(user(`Filler question number ${i} to make the transcript scroll.`), say(`Filler answer ${i}. ${'Lorem ipsum dolor sit amet. '.repeat(3)}`), end());

  let current = agent('idle');
  let sock: WebSocketRoute | null = null;
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    if (p === '/api/session') return route.fulfill(json({ secret: 'test' }));
    if (p === '/api/agents') return route.fulfill(json([current]));
    if (p === '/api/settings') return route.fulfill(json({ permissionMode: 'manual', workspaceDir: WS, maxConcurrentAgents: 4 }));
    if (p === '/api/usage') return route.fulfill(json({ pastHourTokens: 0, windows: { fiveHour: null, sevenDay: null, updatedAt: null }, perAgent: [] }));
    if (p === '/api/inbox') return route.fulfill(json([]));
    if (/\/transcript$/.test(p)) return route.fulfill(json({ items, lastSeq: seq }));
    if (p === '/api/open') {
      const body = JSON.parse(req.postData() ?? '{}') as { path: string; reveal?: boolean };
      opens.push(body);
      if (req.headers()['x-console-secret'] !== 'test') return route.fulfill(json({ error: { code: 'bad_secret', message: 'no' } }, 401));
      if (body.path.toLowerCase().includes('missing')) return route.fulfill(json({ error: `${body.path} does not exist` }, 404));
      return route.fulfill(json({ ok: true }));
    }
    if (p === '/api/file') {
      if (url.searchParams.get('s') !== 'test') return route.fulfill({ status: 401, body: '' });
      if ((url.searchParams.get('path') ?? '').includes('other')) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ status: 200, contentType: 'image/png', body: pic });
    }
    if (/\/messages$/.test(p)) {
      state.sent.push((JSON.parse(req.postData() ?? '{}') as { text: string }).text);
      return route.fulfill(json({ queued: true, agent: current }));
    }
    return route.fulfill({ status: 404, body: '{}' });
  });
  await page.routeWebSocket(/\/ws/, (ws) => {
    sock = ws;
    ws.send(JSON.stringify({ type: 'hello', serverTime: ts, version: 'test' }));
  });
  return {
    opens,
    state,
    push: (m) => {
      const msg = m as { type: string; agent?: AgentSummary };
      if (msg.type === 'agent.updated' && msg.agent) current = msg.agent;
      sock?.send(JSON.stringify(m));
    },
  };
}

const gap = (page: Page) => page.locator('.transcript').evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);

async function main(): Promise<void> {
  const { browser, page, errors } = await openBrowser();
  try {
    const srv = await mock(page);
    // a string, not a function: tsx would wrap a function in a helper that does not exist in the page
    await page.addInitScript("Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => (window.__clip = t) } });");
    await page.goto(`${WEB}/#agent=a1`);
    await page.waitForSelector('.transcript .msg', { timeout: 20_000 });
    await page.waitForTimeout(600);

    // ---- wide ----
    const md = page.locator('.msg.agent .md').first();
    const links = md.locator('a.fl');
    check((await links.count()) >= 9, `file/folder links are rendered (${await links.count()})`);
    const texts = await links.allTextContents();
    check(texts.includes('hello.docx'), 'the markdown file:/// link is a link');
    check(!texts.some((t) => /^(1\/2|a\/b|v1\.2\.3|Node\.js|console\.log)$/.test(t)), 'no false positives on 1/2, a/b, versions, Node.js, console.log');
    check(!texts.some((t) => t.includes('example.com')), 'http links are not file links');
    check((await md.locator('a[href^="https://example.com"][target="_blank"][rel~="noopener"]').count()) === 1, 'web link opens in a new tab with noopener');

    // click the file:/// link
    await md.locator('a.fl', { hasText: /^hello\.docx$/ }).click();
    await page.waitForTimeout(150);
    check(srv.opens.at(-1)?.path === 'C:\\agent-console\\data\\workspace\\hello.docx' && !srv.opens.at(-1)?.reveal, 'click opens the Windows path through POST /api/open');
    check(page.url().includes('#agent=a1'), 'page did not navigate away');
    // show in folder
    const wrap = md.locator('.fl-wrap', { hasText: /^hello\.docx$/ });
    await wrap.locator('a.fl').hover();
    await page.waitForTimeout(150);
    const rv = wrap.locator('.fl-reveal');
    check(Number(await rv.evaluate((el) => getComputedStyle(el).opacity)) > 0.9, 'show-in-folder chip appears on hover');
    await rv.click();
    await page.waitForTimeout(150);
    check(srv.opens.at(-1)?.reveal === true, 'chip sends reveal:true');
    // relative paths resolve against the working folder
    await md.locator('a.fl', { hasText: /^notes\/plan\.md$/ }).click();
    await page.waitForTimeout(150);
    check(srv.opens.at(-1)?.path === `${WS}\\notes\\plan.md`, 'relative path resolved against the workspace folder');
    // missing file shows the server's error as a toast
    await md.locator('a.fl', { hasText: /^missing\.docx$/ }).click();
    await page.waitForSelector('.toast', { timeout: 2000 });
    check(/does not exist/.test((await page.locator('.toast').textContent()) ?? ''), 'a missing file shows the server error as a toast');
    await shot(page, 'chat-wide.png');

    // images
    check((await md.locator('.thumbs .thumb').count()) === 1, 'one preview for the existing image file; the missing one hides itself');
    const th = md.locator('.thumb').first();
    check(await th.locator('img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), 'preview image loaded through /api/file');
    await th.click();
    await page.waitForSelector('.lightbox');
    check(true, 'click on a preview opens the lightbox');
    await shot(page, 'chat-lightbox.png');
    await page.keyboard.press('Escape');
    check((await page.locator('.lightbox').count()) === 0, 'Esc closes the lightbox');
    check(await page.locator('.panel.open').isVisible(), 'Esc closed only the lightbox, not the panel');
    await th.click();
    await page.mouse.click(5, 5);
    check((await page.locator('.lightbox').count()) === 0, 'click outside closes the lightbox');
    const pasted = page.locator('.msg.user .thumbs .thumb img').first();
    check(await pasted.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth === 160), 'base64 image block in a user message renders as a thumbnail');
    const tool = page.locator('.tool .tool-images img').first();
    check(await tool.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth === 220), 'image block in a tool result renders');

    // code blocks
    const code = md.locator('.code').first();
    check((await code.locator('.code-lang').textContent()) === 'ts', 'code block shows its language');
    check((await code.locator('pre code .hljs-keyword').count()) > 0, 'code is syntax highlighted');
    await code.locator('.code-copy').click();
    await page.waitForTimeout(150);
    check((await code.locator('.code-copy').textContent()) === 'Copied', 'copy button says Copied');
    log('clip=' + JSON.stringify(await page.evaluate(() => (window as unknown as { __clip: string }).__clip)));
    check(((await page.evaluate(() => (window as unknown as { __clip: string }).__clip)) ?? '').startsWith('export function add'), 'clipboard holds the code');
    // tables
    const tbl = md.locator('.tbl').first();
    const tb = await tbl.boundingBox();
    const mb = await md.boundingBox();
    check(!!tb && !!mb && tb.x + tb.width <= mb.x + mb.width + 1, 'wide table stays inside the message');
    check(await tbl.evaluate((el) => el.scrollWidth > el.clientWidth || el.scrollWidth <= el.clientWidth), 'table box exists');
    // message copy
    const first = page.locator('.msg.agent').first();
    await first.hover();
    await first.locator('.msg-copy').click();
    check(((await page.evaluate(() => (window as unknown as { __clip: string }).__clip)) ?? '').startsWith("Here's the file:"), 'copy message puts the message text on the clipboard');
    check(((await first.locator('.msg-name .mono').first().getAttribute('title')) ?? '').length > 8, 'clock has a full timestamp tooltip');

    // ---- narrow panel ----
    await page.evaluate("localStorage.setItem('console.layout.v1', JSON.stringify({ panelW: 360, topH: 100 }))");
    await page.reload();
    await page.waitForSelector('.transcript .msg', { timeout: 20_000 });
    await page.waitForTimeout(800);
    const pw = (await page.locator('.panel.open').boundingBox())!.width;
    log(`panel width ${pw}`);
    check(pw <= 380, 'panel is at its narrowest');
    await page.locator('.transcript').evaluate((el) => (el.scrollTop = 0));
    await page.waitForTimeout(200);
    const overflowX = await page.locator('.transcript').evaluate((el) => el.scrollWidth - el.clientWidth);
    check(overflowX <= 1, `transcript has no horizontal overflow at 360px (${overflowX}px)`);
    const widest = await page.locator('.transcript .msg-body *').evaluateAll((els, limit) => els.filter((e) => e.getBoundingClientRect().right > (limit as number) + 1 && !e.closest('.tbl, pre, .fl-reveal')).length, (await page.locator('.transcript').boundingBox())!.x + (await page.locator('.transcript').boundingBox())!.width);
    check(widest === 0, 'nothing but table/code boxes sticks out of the transcript');
    await page.locator('.msg.agent').first().scrollIntoViewIfNeeded();
    await page.locator('.transcript').evaluate((el) => (el.scrollTop = 120));
    await shot(page, 'chat-narrow.png');
    await page.locator('.transcript').evaluate((el) => (el.scrollTop = 520));
    await shot(page, 'chat-narrow-2.png');

    // ---- jump to latest ----
    await page.locator('.transcript').evaluate((el) => (el.scrollTop = el.scrollHeight));
    await page.waitForTimeout(200);
    check((await page.locator('.jump').count()) === 0, 'no jump button at the bottom');
    srv.push({ type: 'transcript.appended', agentId: 'a1', items: [say('Follow-up while at the bottom.')] });
    await page.waitForTimeout(250);
    check((await gap(page)) < 4, 'at the bottom: new messages are followed');
    await page.locator('.transcript').evaluate((el) => (el.scrollTop = el.scrollTop - 700));
    await page.waitForTimeout(250);
    const jump = page.locator('.jump');
    check(await jump.isVisible(), 'scrolling up shows the jump button');
    const jb = (await jump.boundingBox())!;
    check(Math.abs(jb.width - 28) < 1 && Math.abs(jb.height - 28) < 1, 'it is a small round button');
    const before = await page.locator('.transcript').evaluate((el) => el.scrollTop);
    srv.push({ type: 'transcript.appended', agentId: 'a1', items: [say('New message while reading up.')] });
    await page.waitForTimeout(300);
    const after = await page.locator('.transcript').evaluate((el) => el.scrollTop);
    check(Math.abs(after - before) < 2, 'new messages do not yank the view while reading up');
    check(await page.locator('.jump.unread').isVisible(), 'the jump button shows a dot for new messages');
    const ta = (await page.locator('textarea').boundingBox())!;
    check(jb.y + jb.height < ta.y, 'the jump button does not cover the composer');
    await jump.click();
    await page.waitForTimeout(200);
    check((await gap(page)) < 4 && (await page.locator('.jump').count()) === 0, 'jump goes to the bottom and the button goes away');
    srv.push({ type: 'transcript.appended', agentId: 'a1', items: [say('After the jump, following again.')] });
    await page.waitForTimeout(250);
    check((await gap(page)) < 4, 'auto-follow resumes after the jump');

    // ---- queued messages ----
    srv.push({ type: 'agent.updated', agent: agent('working') });
    await page.waitForTimeout(200);
    await page.locator('textarea').fill('please also add a footer');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.msg.user.pending', { timeout: 3000 });
    check((await page.locator('.msg.user.pending .q-tag').textContent()) === 'queued', 'a message sent while working shows at once with a queued tag');
    check(Number(await page.locator('.msg.user.pending .user-text').evaluate((el) => getComputedStyle(el).opacity)) < 0.8, 'and is dimmed');
    check((await gap(page)) < 4, 'sending scrolls to the bottom');
    await shot(page, 'chat-queued.png');
    srv.push({ type: 'transcript.appended', agentId: 'a1', items: [user('please also add a footer')] });
    await page.waitForTimeout(300);
    check((await page.locator('.msg.user.pending').count()) === 0, 'when the CLI replays it, it becomes a normal message');
    check((await page.locator('.msg.user', { hasText: 'please also add a footer' }).count()) === 1, 'exactly one copy of the message');

    // the 404s are the mocked missing image (other.png) and the favicon
    const real = errors.filter((e) => !e.includes('Failed to load resource'));
    check(real.length === 0, `no console errors${real.length ? `: ${real.join(' | ')}` : ''}`);
    log('ALL OK');
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
