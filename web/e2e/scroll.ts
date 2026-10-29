/**
 * Transcript scrolling checks against a mocked transcript endpoint (no model runs):
 * newest page loads pinned to the bottom, scrolling up pages older items in without jumping,
 * and the "Jump to latest" pill appears when scrolled away and returns to the bottom.
 *
 *   npx tsx web/e2e/scroll.ts      (dev servers must be running)
 */
import { WEB, check, findOrchestrator, log, openBrowser, shot, sleep, waitFor } from './lib';

const TOTAL = 600;
const ts = '2026-10-30T10:00:00.000Z';

function item(seq: number): Record<string, unknown> {
  switch (seq % 3) {
    case 1:
      return { kind: 'user_message', seq, ts, text: `question number ${seq}` };
    case 2:
      return { kind: 'assistant_text', seq, ts, messageId: `m${seq}`, blockIndex: 0, text: `answer number ${seq}\n\nwith a second paragraph so rows have some height.` };
    default:
      return { kind: 'turn_end', seq, ts, usage: { input: 1, cacheCreation: 0, cacheRead: 0, output: 1 }, durationMs: 1200, isError: false, subtype: 'success', resultText: '', costUsd: 0 };
  }
}

async function main(): Promise<void> {
  const orch = await findOrchestrator();
  const { browser, page, errors } = await openBrowser();
  const requests: string[] = [];
  try {
    await page.route(/\/api\/agents\/[^/]+\/transcript/, async (route) => {
      const url = new URL(route.request().url());
      requests.push(url.search);
      const before = Number(url.searchParams.get('before') ?? TOTAL + 1);
      const limit = Number(url.searchParams.get('limit') ?? 1000);
      const hi = Math.min(before - 1, TOTAL);
      const lo = Math.max(1, hi - limit + 1);
      const items: Array<Record<string, unknown>> = [];
      for (let s = lo; s <= hi; s++) items.push(item(s));
      await route.fulfill({ json: { items, lastSeq: TOTAL } });
    });

    await page.goto(`${WEB}/#agent=${orch.config.id}`);
    const tr = page.locator('.panel .transcript');
    await tr.waitFor();
    await page.locator('.panel .msg', { hasText: `question number ${TOTAL - 2}` }).waitFor();
    const gap = () => tr.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
    check((await gap()) < 4, 'newest page loads pinned to the bottom');
    check(requests[0]?.includes('before=') === true, 'initial load asks for the newest page (?before=)');

    // scroll to the top: older page loads, and the view stays anchored on what was at the top
    const topText = (await page.locator('.panel .msg-text.user-text').first().innerText()).trim();
    await tr.evaluate((el) => (el.scrollTop = 0));
    await waitFor(async () => requests.length >= 2, 'older page request', 5000);
    await sleep(500);
    check(requests[1]?.includes('before=') === true && requests[1] !== requests[0], 'scrolling up requests an older page');
    const scrollTopAfter = await tr.evaluate((el) => el.scrollTop);
    check(scrollTopAfter > 100, `view stays anchored after older items are prepended (scrollTop ${Math.round(scrollTopAfter)})`);
    const stillThere = await page.locator('.panel .msg-text.user-text', { hasText: topText }).first().isVisible();
    check(stillThere, 'the previously first message is still on screen');

    // jump pill
    check(await page.locator('.panel .jump').isVisible(), '"Jump to latest" pill shows when scrolled away');
    await page.locator('.panel .jump').click();
    await waitFor(async () => (await gap()) < 6, 'back at the bottom', 5000);
    check(!(await page.locator('.panel .jump').isVisible()), 'pill hides at the bottom');
  } finally {
    if (errors.length > 0) log(`browser errors:\n  ${errors.join('\n  ')}`);
    await browser.close();
  }
  check(errors.length === 0, 'no console or page errors');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
