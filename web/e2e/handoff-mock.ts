/**
 * Gen pill + "Handoff chain" popover and the handoff status line in the chat, against a MOCKED server (no real agents, no model runs).
 *
 *   CONSOLE_WEB_PORT=5591 CONSOLE_PORT=4999 npx vite --config web/vite.config.ts web      (vite only; nothing listens on 4999)
 *   CONSOLE_WEB_PORT=5591 npx tsx web/e2e/handoff-mock.ts
 *
 * Never run it against 4318 / 5173. Screenshots: docs/screens/handoff-chain.png, handoff-chat.png.
 */
import type { AgentSummary, GenerationInfo, TranscriptItem } from '@console/shared';
import type { Page } from 'playwright-core';
import { check, log, openBrowser, shot } from './lib';

const WEB_PORT = Number(process.env.CONSOLE_WEB_PORT ?? 5591);
if (WEB_PORT === 5173) throw new Error('handoff-mock e2e must not run on the dev web port 5173');
const WEB = `http://127.0.0.1:${WEB_PORT}`;
const t = (h: number, m: number) => new Date(2026, 10, 4, h, m).toISOString();

const agent: AgentSummary = {
  config: { id: 'a1', name: 'orchestrator', role: 'orchestrator', customRole: null, model: 'claude-opus-5-5', effort: 'medium', fallbackModel: null, fastMode: false, mode: 'lean', handoffThreshold: 200_000, reportsTo: null, sprite: 'wizard', cwd: null, systemPrompt: '' },
  status: { agentId: 'a1', state: 'waiting', generation: 3, sessionId: 's3', contextTokens: 42_100, contextWindow: 1_000_000, handoffThreshold: 200_000, tokensUsedTotal: 1_260_000, tokensThisGen: 318_000, costUsd: 0, fastMode: null, queued: 0, paused: false, milestones: null, error: null, updatedAt: t(14, 30) },
  finished: null,
};

const chain: GenerationInfo[] = [
  { gen: 1, sessionId: 's1', startedAt: t(11, 40), endedAt: t(12, 55), reason: 'handoff', contextTokens: 201_000, tokensUsed: 500_000 },
  { gen: 2, sessionId: 's2', startedAt: t(12, 55), endedAt: t(14, 2), reason: 'handoff', contextTokens: 198_000, tokensUsed: 442_000 },
  { gen: 3, sessionId: 's3', startedAt: t(14, 2), endedAt: null, reason: null, contextTokens: 42_100, tokensUsed: 318_000 },
];

const items: TranscriptItem[] = [
  { seq: 1, ts: t(13, 58), kind: 'user_message', text: '[console] Your context is 198k tokens, past the handoff point (200k). Call handoff_note now with one note covering: goal, done, in progress, next steps, decisions, key files, how to verify. Do nothing else this turn. Then end your turn: the console starts you again on a fresh session with that note as your first message, your milestones kept.' },
  { seq: 2, ts: t(13, 59), kind: 'tool_call', toolUseId: 'tu1', name: 'mcp__console__handoff_note', input: { text: 'Goal: migrate the billing service…' }, startedAt: t(13, 59) },
  { seq: 3, ts: t(13, 59), kind: 'tool_result', toolUseId: 'tu1', ok: true, preview: 'ok', fullLength: 2, durationMs: 40 },
  { seq: 4, ts: t(14, 0), kind: 'assistant_text', messageId: 'm1', blockIndex: 0, text: 'Note saved.' },
  { seq: 5, ts: t(14, 0), kind: 'turn_end', usage: { input: 3, cacheCreation: 100, cacheRead: 198_000, output: 12 }, durationMs: 4000, isError: false, subtype: 'success', resultText: 'Note saved.', costUsd: 0.1 },
  { seq: 6, ts: t(14, 2), kind: 'status', status: 'handoff', detail: 'context 198k · gen 3 continues on a new session' },
  { seq: 7, ts: t(14, 2), kind: 'status', status: 'started', detail: 'claude-opus-5-5' },
  { seq: 8, ts: t(14, 2), kind: 'user_message', text: '[console] You are continuing your own work after a context handoff (gen 3). Your note:\n\nGoal: migrate the billing service to the new schema.\nDone: tables 1-8 migrated, fixtures regenerated.\nIn progress: the adapter for invoices.\nNext steps: finish the adapter, run the staging suite.\nDecisions: keep the old ids as aliases.\nKey files: server/billing/adapter.ts, db/migrations/0012.sql.\nHow to verify: npm test -w server.' },
  { seq: 9, ts: t(14, 3), kind: 'assistant_text', messageId: 'm2', blockIndex: 0, text: 'Continuing with the invoice adapter: the note says tables 1-8 are done, so I start from the adapter and run the staging suite after.' },
  { seq: 10, ts: t(14, 3), kind: 'turn_end', usage: { input: 3, cacheCreation: 100, cacheRead: 42_000, output: 40 }, durationMs: 3000, isError: false, subtype: 'success', resultText: '', costUsd: 0.05 },
];

async function mock(page: Page): Promise<void> {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/api/session') return route.fulfill(json({ secret: 'test' }));
    if (p === '/api/agents') return route.fulfill(json([agent]));
    if (p === '/api/agents/a1') return route.fulfill(json(agent));
    if (p === '/api/agents/a1/generations') return route.fulfill(json({ generations: chain }));
    if (p === '/api/agents/a1/timeline') return route.fulfill(json({ events: [] }));
    if (p === '/api/settings') return route.fulfill(json({ permissionMode: 'bypassPermissions', workspaceDir: '/tmp', maxConcurrentAgents: 4 }));
    if (p === '/api/usage') return route.fulfill(json({ pastHourTokens: 0, windows: { fiveHour: null, sevenDay: null, updatedAt: null }, perAgent: [] }));
    if (p === '/api/inbox') return route.fulfill(json([]));
    if (/\/transcript$/.test(p)) return route.fulfill(json({ items, lastSeq: 10 }));
    return route.fulfill({ status: 404, body: '{}' });
  });
  await page.routeWebSocket(/\/ws/, () => undefined);
}

async function main(): Promise<void> {
  const { browser, page, errors } = await openBrowser();
  try {
    await mock(page);
    await page.goto(WEB);
    await page.waitForSelector('.node', { timeout: 20_000 });
    await page.locator('.node').first().click();
    await page.waitForSelector('.panel.open');
    const pill = page.locator('.panel.open .gen-pill');
    check((await pill.textContent())?.trim() === 'gen 3', 'the pill reads "gen 3"');
    check((await pill.getAttribute('aria-expanded')) === 'false', 'closed at first');
    await pill.click();
    await page.waitForSelector('.genpop');
    check((await pill.getAttribute('aria-expanded')) === 'true', 'the pill shows it is expanded');
    const rows = await page.locator('.genpop .gp-row').allTextContents();
    check(rows.length === 3, 'three generations in the chain');
    check(/gen 1.*→.*handed off at 201k ctx/.test(rows[0] ?? ''), 'gen 1 handed off at 201k');
    check(/gen 3since .*current · 42\.1k ctx now/.test(rows[2] ?? ''), 'gen 3 is current with the live context');
    check((await page.locator('.genpop .gp-row.cur .gp-n').textContent()) === 'gen 3', 'the current row is marked');
    const pb = await page.locator('.genpop').boundingBox();
    const nb = await page.locator('.panel.open .p-name-row').boundingBox();
    check(pb !== null && nb !== null && pb.y > nb.y + nb.height && Math.abs(pb.x - nb.x) < 2 && pb.x + pb.width <= 1440, 'the popover sits under the name row, inside the window');
    await shot(page, 'handoff-chain.png');
    await page.keyboard.press('Escape');
    check((await page.locator('.genpop').count()) === 0, 'Escape closes it');
    check((await page.locator('.panel.open').count()) === 1, 'Escape closed only the popover, not the panel');
    await pill.click();
    await page.waitForSelector('.genpop');
    await page.mouse.click(400, 500);
    check((await page.locator('.genpop').count()) === 0, 'a click outside closes it');

    const dividers = await page.locator('.panel.open .fin-note').allTextContents();
    check(dividers.some((d) => d.includes('handoff · context 198k · gen 3 continues on a new session')), `the handoff status line is in the chat (${JSON.stringify(dividers)})`);
    await page.locator('.panel.open .p-open').click();
    await page.waitForTimeout(300);
    await shot(page, 'handoff-chat.png');
    check(errors.length === 0, `no page errors (${errors.join(' | ')})`);
    log('done');
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
