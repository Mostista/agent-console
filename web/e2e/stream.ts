/**
 * Live streaming checks with the seeded orchestrator on claude-haiku-5-5 (3 claude turns):
 * markdown while streaming, the queued state for a message sent mid-turn, and the Stop button.
 *
 *   npx tsx web/e2e/stream.ts      (dev servers must be running)
 */
import { WEB, agentState, api, check, findOrchestrator, log, openBrowser, shot, waitFor } from './lib';

async function main(): Promise<void> {
  const orch = await findOrchestrator();
  const id = orch.config.id;
  const originalModel = orch.config.model;
  await api('PATCH', `/api/agents/${id}`, { model: 'claude-haiku-5-5' });

  const { browser, page, errors } = await openBrowser();
  try {
    await page.goto(`${WEB}/#agent=${id}`);
    await page.locator('.panel.open').waitFor();
    const composer = page.locator('.panel textarea[aria-label^="Message"]');
    await page.locator('.panel .transcript').waitFor();

    // 1. markdown + live streaming
    await composer.fill('Give me eight tips for writing good unit tests as a markdown bullet list, two sentences each, then a short JavaScript code block with an assert.');
    await composer.press('Enter');
    await page.locator('.panel .md.streaming').first().waitFor({ timeout: 90_000 });
    check(true, 'a streaming block with a live caret appears');
    await shot(page, 'phase2-streaming.png', false);

    // 2. a message sent while the agent is working shows as queued, and is not duplicated once echoed
    const okBefore = await page.locator('.panel .msg', { hasText: 'reply with just OK' }).count();
    await composer.fill('Thanks. Now reply with just OK.');
    await composer.press('Enter');
    const pending = page.locator('.panel .msg.pending', { hasText: 'reply with just OK' });
    await pending.waitFor({ timeout: 3000 });
    check((await pending.innerText()).includes('queued'), 'a message sent mid-turn is shown as queued');
    await shot(page, 'phase2-queued.png', false);
    await waitFor(async () => {
      const s = await agentState(id);
      return s.state === 'waiting' && (await page.locator('.panel .msg.pending').count()) === 0;
    }, 'both turns finished and the queued message was echoed', 180_000);
    const echoed = await page.locator('.panel .msg', { hasText: 'reply with just OK' }).count();
    check(echoed === okBefore + 1, `queued message appears exactly once after the echo (found ${echoed})`);
    check((await page.locator('.panel .md ul li').count()) >= 8, 'markdown bullet list rendered');
    check((await page.locator('.panel .md pre code').count()) >= 1, 'markdown code block rendered');
    const font = await page.locator('.panel .md pre code').first().evaluate((el) => getComputedStyle(el).fontFamily);
    check(font.includes('JetBrains Mono'), `code blocks use JetBrains Mono (${font.split(',')[0]})`);
    await shot(page, 'phase2-markdown.png');

    // 3. Stop
    await composer.fill('Write a 300 word story about a lighthouse keeper.');
    await composer.press('Enter');
    await page.locator('.panel .md.streaming').last().waitFor({ timeout: 90_000 });
    await page.locator('.panel .cbar button[aria-label="Stop"]').click();
    await waitFor(async () => ['stopped', 'waiting', 'idle'].includes((await agentState(id)).state), 'agent stopped', 20_000);
    await page.locator('.panel .fin-note', { hasText: 'stopped' }).last().waitFor({ timeout: 5000 });
    check(true, 'Stop ends the turn and the transcript shows a "stopped" line');
    check((await page.locator('.panel .cbar button[aria-label="Stop"]').count()) === 0, 'Stop button disappears once the agent is not working');
  } finally {
    await api('PATCH', `/api/agents/${id}`, { model: originalModel }).catch(() => undefined);
    if (errors.length > 0) log(`browser errors:\n  ${errors.join('\n  ')}`);
    await browser.close();
  }
  check(errors.length === 0, 'no console or page errors');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
