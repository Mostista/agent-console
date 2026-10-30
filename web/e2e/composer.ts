/**
 * Composer checks in a real browser, against your OWN instance (never 4318 / 5173):
 * paste / drop / attach, @ and / popups, stop-replaces-send, narrow (360px panel) and wide layouts.
 * Makes 3 live claude-haiku-5-5 runs (an image message, a long story that gets stopped, and a trivial reply).
 *
 *   CONSOLE_PORT=4721 CONSOLE_WEB_PORT=5721 CONSOLE_DATA_DIR=<tmp> npx tsx server/src/index.ts
 *   CONSOLE_PORT=4721 CONSOLE_WEB_PORT=5721 npx vite --config web/vite.config.ts web
 *   CONSOLE_PORT=4721 CONSOLE_WEB_PORT=5721 COMPOSER_WS=<an existing folder with a few files> npx tsx web/e2e/composer.ts
 *
 * Screenshots: docs/screens/composer-narrow.png, composer-wide.png, composer-working.png (+ composer-at-*.png)
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { SHOTS, WEB, agentState, api, check, findOrchestrator, log, openBrowser, shot, sleep, waitFor } from './lib';

if (WEB.endsWith(':5173')) throw new Error('composer e2e must not run on the dev web port 5173');
const WS: string = process.env.COMPOSER_WS ?? '';
if (!WS || !fs.existsSync(WS)) throw new Error('set COMPOSER_WS to an existing folder (with src/main.ts, notes.txt, red.png, a node_modules folder)');

const RED_PNG = fs.readFileSync(path.join(WS, 'red.png'));

/** The composer's controls must sit inside the box: no overlap, no sideways scroll. */
async function layoutOk(page: Page, what: string): Promise<void> {
  const r = await page.evaluate(() => {
    const box = document.querySelector('.panel .cbox')!.getBoundingClientRect();
    const composer = document.querySelector('.panel .composer') as HTMLElement;
    const kids = Array.from(document.querySelectorAll('.panel .cbar button')).map((e) => e.getBoundingClientRect());
    const outside = kids.filter((k) => k.right > box.right + 0.5 || k.left < box.left - 0.5).length;
    // overlap between any two visible direct controls
    let overlaps = 0;
    for (let i = 0; i < kids.length; i++)
      for (let j = i + 1; j < kids.length; j++) {
        const a = kids[i]!;
        const b = kids[j]!;
        if (a.width === 0 || b.width === 0) continue;
        if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) overlaps++;
      }
    return { outside, overlaps, scrolls: composer.scrollWidth > composer.clientWidth, boxW: Math.round(box.width) };
  });
  check(r.outside === 0 && r.overlaps === 0 && !r.scrolls, `${what}: nothing overlaps or overflows (box ${r.boxW}px, outside ${r.outside}, overlaps ${r.overlaps})`);
}

/** Screenshot of the open slide-over only (cropped), saved under docs/screens. */
async function panelShot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(450);
  const box = await page.locator('.panel.open').first().boundingBox();
  if (!box) throw new Error('no open panel to photograph');
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name), clip: { x: Math.max(0, box.x), y: Math.max(0, box.y), width: box.width, height: Math.min(box.height, page.viewportSize()!.height - box.y) } });
  log(`screenshot docs/screens/${name}`);
}

/** Paste a PNG the way a user does: put it on the system clipboard, focus the box, press Ctrl+V. */
async function pasteReal(page: Page, bytes: Buffer): Promise<void> {
  await page.evaluate(async (b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([bin], { type: 'image/png' }) })]);
  }, bytes.toString('base64'));
  await page.locator('.panel textarea[aria-label^="Message"]').focus();
  await page.keyboard.press('Control+V');
}

/** Drops files on the box as the browser would (a synthetic drop with a DataTransfer). `bytes` is the content, or a size for zero-filled data. */
async function dropFiles(page: Page, files: Array<{ name: string; type: string; bytes: Buffer | number }>): Promise<void> {
  const list = files.map((f) => ({ name: f.name, type: f.type, b64: typeof f.bytes === 'number' ? null : f.bytes.toString('base64'), size: typeof f.bytes === 'number' ? f.bytes : 0 }));
  await page.evaluate((items) => {
    const dt = new DataTransfer();
    for (const f of items) {
      const data = f.b64 === null ? new Uint8Array(f.size) : Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
      dt.items.add(new File([data], f.name, { type: f.type }));
    }
    const box = document.querySelector('.panel .cbox')!;
    for (const type of ['dragenter', 'dragover', 'drop']) box.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, list);
}

async function main(): Promise<void> {
  const orch = await findOrchestrator();
  const id = orch.config.id;
  await api('PATCH', `/api/agents/${id}`, { model: 'claude-haiku-5-5', effort: 'low' });
  await api('POST', `/api/agents/${id}/cwd`, { path: WS, create: false });

  const { browser, ctx, page, errors } = await openBrowser();
  try {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: WEB });
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(`http ${r.status()} ${r.request().method()} ${r.url().replace(WEB, '')}`);
    });
    await page.setViewportSize({ width: 1000, height: 820 });
    // The narrowest panel the app allows.
    await page.addInitScript(() => {
      if (!localStorage.getItem('console.layout.v1')) localStorage.setItem('console.layout.v1', JSON.stringify({ panelW: 360, topH: 80 }));
    });
    await page.goto(`${WEB}/#agent=${id}`);
    await page.locator('.panel.open').waitFor();
    const ta = page.locator('.panel textarea[aria-label^="Message"]');
    await ta.waitFor();
    const panelW = await page.locator('.panel').evaluate((e) => Math.round(e.getBoundingClientRect().width));
    check(panelW <= 362, `panel is at its narrowest (${panelW}px)`);

    // ---- no hint text, paperclip + send, stop is not in the bar while idle ----
    const barText = await page.locator('.panel .cbar').innerText();
    check(!/Enter to send|Shift\+Enter/i.test(barText), 'the "Enter to send" hint is gone');
    check((await page.locator('.panel .cbar button[aria-label="Attach files or images"]').count()) === 1, 'attach (paperclip) button present');
    check((await page.locator('.panel .cbar button[aria-label="Stop"]').count()) === 0, 'no Stop button while idle');
    check(await page.locator('.panel .cbar button[aria-label="Send"]').isDisabled(), 'Send is disabled while the box is empty');
    let sendBox = (await page.locator('.panel .cbar button[aria-label="Send"]').boundingBox())!;
    await layoutOk(page, 'narrow idle');

    // ---- paste a real image (clipboard + Ctrl+V) ----
    await pasteReal(page, RED_PNG);
    await page.locator('.panel .att.img img').waitFor({ timeout: 5000 });
    const nat = await page.locator('.panel .att.img img').evaluate((i: HTMLImageElement) => i.naturalWidth);
    check(nat === 16, 'a pasted image shows as a thumbnail (16x16 decoded)');
    check(await page.locator('.panel .cbar button[aria-label="Send"]').isEnabled(), 'Send is enabled with only an image');

    // ---- drop a file: it uploads into <cwd>/attachments ----
    await dropFiles(page, [{ name: 'notes.txt', type: 'text/plain', bytes: Buffer.from('hello from the drop') }]);
    await page.locator('.panel .att.file').waitFor();
    await waitFor(async () => !(await page.locator('.panel .att.file .att-meta').innerText()).includes('uploading'), 'upload to finish', 8000);
    const uploaded = fs.readdirSync(path.join(WS, 'attachments')).filter((f) => f.endsWith('-notes.txt'));
    check(uploaded.length >= 1, `the dropped file was saved in <cwd>/attachments (${uploaded[0]})`);
    check((await page.locator('.panel .att.file .att-name').innerText()) === 'notes.txt', 'the file chip shows its name');
    await layoutOk(page, 'narrow with an image and a file');

    // ---- errors are inline ----
    await dropFiles(page, [{ name: 'empty.txt', type: 'text/plain', bytes: 0 }]);
    const err1 = await page.locator('.panel .cerr').innerText();
    check(/empty/.test(err1), `an empty file is refused inline ("${err1.trim().slice(0, 40)}")`);
    await dropFiles(page, [{ name: 'huge.zip', type: 'application/zip', bytes: 26 * 1024 * 1024 }]);
    const err2 = await page.locator('.panel .cerr').innerText();
    check(/25 MB/.test(err2), `a 26 MB file is refused inline ("${err2.trim().slice(0, 50)}")`);
    await page.locator('.panel .cerr button').click();
    check((await page.locator('.panel .cerr').count()) === 0, 'the error can be dismissed');

    // remove buttons work
    await page.locator('.panel .att.img .att-x').click();
    check((await page.locator('.panel .att.img').count()) === 0, 'the image thumbnail can be removed with its x');
    await pasteReal(page, RED_PNG);
    await page.locator('.panel .att.img img').waitFor();

    // ---- @ picker ----
    await ta.fill('');
    await ta.pressSequentially('see @ma');
    const pop = page.locator('.panel .cpop');
    await pop.waitFor();
    await page.locator('.panel .cpop-item', { hasText: 'main.ts' }).waitFor();
    const geo = await page.evaluate(() => {
      const p = document.querySelector('.panel .cpop')!.getBoundingClientRect();
      const a = document.querySelector('.panel')!.getBoundingClientRect();
      return { top: p.top, left: p.left, right: p.right, aL: a.left, aR: a.right };
    });
    check(geo.top >= 0 && geo.left >= geo.aL - 0.5 && geo.right <= geo.aR + 0.5, `the @ popup is inside the panel and not clipped (top ${Math.round(geo.top)}, ${Math.round(geo.left)}..${Math.round(geo.right)})`);
    await shot(page, 'composer-at-narrow.png', false);
    await ta.press('Enter');
    check((await ta.inputValue()) === 'see @src/main.ts ', `Enter inserts the path (${JSON.stringify(await ta.inputValue())})`);
    check((await pop.count()) === 0, 'the popup closes after choosing');
    await ta.fill('');
    await ta.pressSequentially('@index');
    await sleep(500);
    check((await page.locator('.panel .cpop-item').count()) === 0, 'node_modules and .git are not listed');
    await ta.press('Escape');
    check((await pop.count()) === 0, 'Esc closes the popup');
    await ta.fill('');
    await ta.pressSequentially('@');
    await page.locator('.panel .cpop-item').first().waitFor();
    check((await page.locator('.panel .cpop-item').count()) > 1, 'a bare @ lists the working folder');
    await ta.press('ArrowDown');
    await ta.press('ArrowDown');
    check((await page.locator('.panel .cpop-item.on').count()) === 1, 'arrow keys move the highlight');

    // ---- / commands ----
    await ta.fill('');
    await ta.pressSequentially('/');
    await page.locator('.panel .cpop-item', { hasText: '/compact' }).waitFor();
    await shot(page, 'composer-at-slash.png', false);
    await ta.press('Tab');
    check((await ta.inputValue()) === '/compact ', 'Tab completes /compact');
    await ta.fill('');

    // ---- send image + file + text (live run 1) ----
    await ta.fill('One word only: what color is the image? Do not use any tools.');
    await panelShot(page, 'composer-narrow.png');
    if (process.env.SKIP_LIVE_IMAGE === '1') {
      // Re-runs while tuning the layout: do not spend a model run on the image message again.
      while ((await page.locator('.panel .att-x').count()) > 0) await page.locator('.panel .att-x').first().click();
      await ta.fill('');
    } else await liveImageMessage();
    async function liveImageMessage(): Promise<void> {
    await ta.press('Enter');
    await waitFor(async () => (await agentState(id)).state === 'working', 'the agent to start working', 20_000);
    check(true, 'the message was sent (image + file + text)');
    await waitFor(async () => (await agentState(id)).state === 'waiting', 'the image reply', 120_000);
    const tr = await api<{ items: Array<{ kind: string; text?: string; images?: Array<{ source: { type: string; media_type: string } }> }> }>('GET', `/api/agents/${id}/transcript?limit=50`);
    const users = tr.items.filter((i) => i.kind === 'user_message');
    const mine = users[users.length - 1]!;
    check(mine.images?.length === 1 && mine.images[0]!.source.media_type === 'image/png', 'the transcript item carries the image block');
    check(/\[attached: .*notes\.txt\]/.test(mine.text ?? ''), 'the text names the attached file: [attached: ...]');
    const reply = tr.items.filter((i) => i.kind === 'assistant_text').map((i) => i.text).join(' ');
    check(/red/i.test(reply), `the agent saw the image (reply: ${JSON.stringify(reply.slice(0, 60))})`);
    check((await page.locator('.panel .att').count()) === 0, 'attachments are cleared after sending');
    }

    // ---- stop replaces send while working (live run 2) ----
    await ta.fill('Write a 400 word story about a lighthouse keeper. Do not use any tools.');
    sendBox = (await page.locator('.panel .cbar button[aria-label="Send"]').boundingBox())!;
    await ta.press('Enter');
    await page.locator('.panel .cbar button[aria-label="Stop"]').waitFor({ timeout: 20_000 });
    const stopBox = (await page.locator('.panel .cbar button[aria-label="Stop"]').boundingBox())!;
    check(Math.abs(stopBox.x - sendBox.x) < 1.5 && Math.abs(stopBox.y - sendBox.y) < 1.5 && stopBox.width === sendBox.width, `Stop sits exactly where Send was (stop ${Math.round(stopBox.x)},${Math.round(stopBox.y)} ${stopBox.width}w; send ${Math.round(sendBox.x)},${Math.round(sendBox.y)} ${sendBox.width}w)`);
    check((await page.locator('.panel .cbar button[aria-label="Send"]').count()) === 0, 'Send is not shown beside Stop while the box is empty');
    check(!/■|Stop$/m.test(await page.locator('.panel .cbar').innerText()), 'there is no separate text "Stop" button');
    await layoutOk(page, 'narrow, working');
    await panelShot(page, 'composer-working.png');
    // typing while it works: Send comes back, Stop stays next to it
    await ta.pressSequentially('and then a short title');
    check((await page.locator('.panel .cbar button[aria-label="Send"]').isEnabled()) && (await page.locator('.panel .cbar button[aria-label="Stop"]').count()) === 1, 'typing while working: Send is back and Stop stays reachable');
    await layoutOk(page, 'narrow, working with text');
    await shot(page, 'composer-working-typing.png', false);
    await page.locator('.panel .cbar button[aria-label="Stop"]').click();
    await waitFor(async () => {
      const s = (await agentState(id)).state;
      return s !== 'working' && s !== 'starting';
    }, 'the agent to stop', 20_000);
    check(true, 'clicking Stop ends the work');
    check((await page.locator('.panel .cbar button[aria-label="Stop"]').count()) === 0, 'Stop turns back into Send once the agent has stopped');
    await ta.fill('');

    // ---- paused: the Resume button joins the bar; it must still fit at the narrowest ----
    await api('POST', `/api/agents/${id}/pause`);
    await page.locator('.panel .cbar button', { hasText: 'Resume' }).waitFor();
    await ta.fill('queued while paused');
    await layoutOk(page, 'narrow, paused (Resume + attach + send)');
    await panelShot(page, 'composer-paused.png');
    await api('POST', `/api/agents/${id}/resume`);
    await ta.fill('');

    // ---- wide ----
    await page.evaluate(() => localStorage.setItem('console.layout.v1', JSON.stringify({ panelW: 900, topH: 80 })));
    await page.setViewportSize({ width: 1500, height: 820 });
    await page.reload();
    await page.locator('.panel.open').waitFor();
    await pasteReal(page, RED_PNG);
    await page.locator('.panel .att.img img').waitFor();
    await dropFiles(page, [{ name: 'a-long-file-name-for-the-chip-report-final-v2.pdf', type: 'application/pdf', bytes: Buffer.from('%PDF-1.4') }]);
    await page.locator('.panel .att.file').waitFor();
    await page.locator('.panel textarea[aria-label^="Message"]').fill('Here is the screenshot and the report.');
    await layoutOk(page, 'wide with attachments');
    await panelShot(page, 'composer-wide.png');

    // Fonts are served from the repo's node_modules through /@fs/. In a git worktree that folder is outside Vite's root, so those
    // 403 (and the browser's matching console line); in the real checkout they load. Not a composer problem.
    const real = errors.filter((e) => !e.includes('/@fs/') && !e.includes('status of 403'));
    check(real.length === 0, `no console errors${real.length ? `: ${real.join(' | ')}` : ''}`);
    log('composer e2e passed');
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
