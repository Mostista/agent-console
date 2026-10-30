/**
 * Phase 2 end-to-end run against the real dev servers (web :5173, server :4318), driven with headless Chrome.
 *
 *   npm run dev                       (in another terminal)
 *   npx tsx web/e2e/phase2.ts          static checks + screenshots, no model runs
 *   npx tsx web/e2e/phase2.ts --live   also chats with the seeded orchestrator on claude-haiku-5-5 (3 claude runs)
 *
 * Uses playwright-core with the locally installed Chrome (no browser download). Screenshots go to docs/screens/.
 */
import type { Page } from 'playwright-core';
import { WEB, agentState, api, check, findOrchestrator, log, openBrowser, shot, waitFor, type AgentSummary } from './lib';

const LIVE = process.argv.includes('--live');

async function main(): Promise<void> {
  const orch = await findOrchestrator();
  const id = orch.config.id;
  const originalModel = orch.config.model;

  const { browser, page, errors } = await openBrowser();

  try {
    // ---- graph ----
    await page.goto(WEB);
    await page.getByRole('tab', { name: 'Graph' }).waitFor();
    const card = page.locator('.node', { hasText: 'orchestrator' });
    await card.waitFor();
    check((await page.locator('.c-stats').innerText()).includes('1 agent'), 'graph summary says "1 agent"');
    await waitFor(async () => (await page.locator('.conn').getAttribute('data-state')) === 'open', 'websocket open', 10_000);
    check(await page.locator('.rf-wrap .node').first().isVisible(), 'graph cards render');
    await shot(page, 'phase2-graph.png');

    // ---- slide-over + hash ----
    await card.click();
    await page.locator('.panel.open').waitFor();
    check(page.url().endsWith(`#agent=${id}`), 'opening the slide-over sets #agent=<id>');
    await page.keyboard.press('Escape');
    await page.locator('.panel.open').waitFor({ state: 'detached' });
    check(!page.url().includes('#agent='), 'Esc closes the slide-over and clears the hash');
    await page.goto(`${WEB}/#agent=${id}`);
    await page.locator('.panel.open').waitFor();
    check(true, '#agent=<id> deep link opens the slide-over');

    // ---- settings: switch to haiku for the live run ----
    await page.locator('.p-tab', { hasText: 'Settings' }).click();
    const select = page.locator('.panel select').first();
    await select.selectOption('claude-haiku-5-5');
    await waitFor(async () => (await api<AgentSummary>('GET', `/api/agents/${id}`)).config.model === 'claude-haiku-5-5', 'model PATCH applied', 5000);
    check(true, 'Settings model select PATCHes the agent');
    await page.locator('.hint', { hasText: 'Off' }).waitFor();
    // effort and token mode segmented controls PATCH too (restored right after)
    await page.locator('.settings .seg', { hasText: 'Ultra-lean' }).getByRole('radio', { name: 'Ultra-lean' }).click();
    await waitFor(async () => (await api<{ config: { mode: string } }>('GET', `/api/agents/${id}`)).config.mode === 'ultra', 'token mode PATCH applied', 5000);
    await page.locator('.settings .seg', { hasText: 'Ultra-lean' }).getByRole('radio', { name: 'Lean', exact: true }).click();
    await waitFor(async () => (await api<{ config: { mode: string } }>('GET', `/api/agents/${id}`)).config.mode === 'lean', 'token mode restored', 5000);
    check(true, 'Settings token-mode control PATCHes the agent');
    await page.locator('.p-tab', { hasText: 'Chat' }).click();

    if (LIVE) await liveChat(page, id);
    else log('skipping live chat (pass --live)');

    // ---- settings screenshot, after the conversation so the meter shows real numbers ----
    await page.goto(`${WEB}/#agent=${id}`);
    await page.locator('.panel.open').waitFor();
    await page.locator('.p-tab', { hasText: 'Settings' }).click();
    await page.locator('.hint', { hasText: 'Off' }).waitFor();
    await shot(page, 'phase2-settings.png');
    await page.locator('.p-tab', { hasText: 'Chat' }).click();

    // ---- slide-over screenshot (chat), with a tool card expanded when there is one ----
    await page.goto(`${WEB}/#agent=${id}`);
    await page.locator('.panel.open').waitFor();
    await page.locator('.transcript').waitFor();
    const firstTool = page.locator('.panel .tool-head').first();
    if (await firstTool.count()) {
      await firstTool.click();
      check(await page.locator('.panel .tool.open .tool-body').first().isVisible(), 'tool card expands');
      // the conversation is long by now: show it from the start so the expanded card is on screen
      await page.locator('.panel .transcript').evaluate((el) => (el.scrollTop = 0));
    }
    await shot(page, 'phase2-chat.png');

    // ---- own tab ----
    await page.locator('.panel button', { hasText: 'Open in tab' }).click();
    await page.locator('.main.tab-view .agent-panel.is-tab').waitFor();
    check((await page.locator('.tabbar .tab.active').innerText()).includes('orchestrator'), 'Open in tab activates the agent tab');
    await page.keyboard.press('Control+1');
    await page.locator('.rf-wrap .node').first().waitFor();
    await page.keyboard.press('Control+2');
    await page.locator('.agent-panel.is-tab').waitFor();
    check(true, 'Ctrl+1 / Ctrl+2 switch tabs');
    await shot(page, 'phase2-tab.png');

    // ---- new agent form ----
    await page.getByRole('button', { name: 'New agent' }).first().click();
    await page.locator('.modal').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.modal').waitFor({ state: 'detached' });
    check(true, 'New agent modal opens and Esc closes it');

    // ---- middle-click closes the tab ----
    await page.getByRole('tab', { name: /orchestrator/ }).click({ button: 'middle' });
    await page.getByRole('tab', { name: /orchestrator/ }).waitFor({ state: 'detached' });
    check(true, 'middle-click closes a tab');
  } finally {
    // put the seeded agent back on its original model, leaving the conversation in place
    await api('PATCH', `/api/agents/${id}`, { model: originalModel }).catch(() => undefined);
    if (errors.length > 0) log(`browser errors:\n  ${errors.join('\n  ')}`);
    await browser.close();
  }
  check(errors.length === 0, 'no console or page errors');
}

async function liveChat(page: Page, id: string): Promise<void> {
  await page.goto(`${WEB}/#agent=${id}`);
  await page.locator('.panel.open').waitFor();
  const composer = page.locator('.panel textarea[aria-label^="Message"]');
  const prompt = 'Use Bash to run `node -v` and tell me the version.';

  await composer.fill(prompt);
  await composer.press('Enter');
  // optimistic message appears at once, exactly once, even after the CLI echoes it
  await page.locator('.panel .msg', { hasText: 'Use Bash to run' }).first().waitFor({ timeout: 3000 });
  check(true, 'user message shows optimistically');

  await waitFor(async () => (await agentState(id)).state === 'working', 'agent working', 30_000);
  check(await page.locator('.panel .cbar button[aria-label="Stop"]').isVisible(), 'Stop button visible while working');

  await waitFor(async () => (await page.locator('.panel .tool').count()) > 0, 'tool card to appear', 120_000);
  check(true, 'Bash tool card appears');
  await waitFor(async () => (await agentState(id)).state === 'waiting', 'turn completion', 180_000);
  await page.waitForTimeout(600);

  const dupes = await page.locator('.panel .msg', { hasText: 'Use Bash to run' }).count();
  check(dupes === 1, `user message appears exactly once after the echo (found ${dupes})`);
  const text = await page.locator('.panel .md').last().innerText();
  check(/v?\d+\.\d+\.\d+/.test(text), `assistant text mentions the node version ("${text.slice(0, 80).replace(/\n/g, ' ')}")`);
  const toolText = await page.locator('.panel .tool').first().innerText();
  check(toolText.includes('Bash') && toolText.includes('node -v'), 'tool card shows Bash and its argument');
  const ctxText = await page.locator('.panel .ctx-row').innerText();
  check(!/context 0 /.test(ctxText), `context meter updated (${ctxText.replace(/\n/g, ' ')})`);
  const used = await page.locator('.panel .ctx-used').innerText();
  check(!/used so far 0 tok/.test(used), `used-so-far updated (${used})`);
  check((await page.locator('.usage').innerText()).includes('%'), 'usage bar shows a percentage');
  await shot(page, 'phase2-live-1.png');

  // second message
  await composer.fill('Thanks. Now say "second message received" in five words or fewer.');
  await composer.press('Enter');
  await waitFor(async () => (await agentState(id)).state === 'working', 'agent working again', 30_000).catch(() => undefined);
  await waitFor(async () => {
    const s = (await agentState(id)).state;
    return s === 'waiting' && (await page.locator('.panel .msg', { hasText: 'second message received' }).count()) >= 2;
  }, 'second turn completion', 180_000);
  check(true, 'second message round-trips');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
