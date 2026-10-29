/**
 * Visual check of every transcript item kind against a mocked transcript endpoint (no model runs):
 * thinking, tool cards (ok / error / running / long output), error items, failed turns, markdown.
 * Writes a screenshot to the path given as the first argument (default: ./gallery.png) and prints checks.
 *
 *   npx tsx web/e2e/gallery.ts <out.png>
 */
import { WEB, check, findOrchestrator, log, openBrowser } from './lib';

const ts = (s: number) => new Date(Date.parse('2026-10-30T10:00:00.000Z') + s * 1000).toISOString();
const long = Array.from({ length: 60 }, (_, i) => `src/module-${i}/index.ts:${i + 10}: export const value${i} = ${i};`).join('\n');

const items: Array<Record<string, unknown>> = [
  { kind: 'status', seq: 1, ts: ts(0), status: 'started', detail: 'claude-opus-5-5' },
  { kind: 'user_message', seq: 2, ts: ts(1), text: 'Find every export in src and summarise the result.\nKeep it short.' },
  { kind: 'thinking', seq: 3, ts: ts(2), messageId: 'm1', blockIndex: 0, text: 'The user wants a listing. I should grep for exports, then summarise instead of dumping everything.', durationMs: 6400 },
  { kind: 'assistant_text', seq: 4, ts: ts(3), messageId: 'm1', blockIndex: 1, text: "I'll search for exports first.\n\n- grep for `export const`\n- then count them" },
  { kind: 'tool_call', seq: 5, ts: ts(4), toolUseId: 't1', name: 'Grep', input: { pattern: 'export const', path: 'src/', output_mode: 'content' }, startedAt: ts(4) },
  { kind: 'tool_result', seq: 6, ts: ts(5), toolUseId: 't1', ok: true, preview: long.slice(0, 4000) + '…', fullLength: 9000, durationMs: 420 },
  { kind: 'tool_call', seq: 7, ts: ts(6), toolUseId: 't2', name: 'Bash', input: { command: 'npm test -- --run' }, startedAt: ts(6) },
  { kind: 'tool_result', seq: 8, ts: ts(7), toolUseId: 't2', ok: false, preview: 'FAIL src/a.test.ts\n  expected 3, got 4', fullLength: 'FAIL src/a.test.ts\n  expected 3, got 4'.length, durationMs: 12500 },
  { kind: 'tool_call', seq: 9, ts: ts(8), toolUseId: 't3', name: 'Read', input: { file_path: 'src/a.ts' }, startedAt: ts(8) },
  { kind: 'assistant_text', seq: 10, ts: ts(9), messageId: 'm2', blockIndex: 0, text: '## Summary\n\nThere are **60** exports.\n\n```ts\nexport const value0 = 0;\n```\n\n| name | count |\n| --- | --- |\n| const | 60 |\n\n> quoted note with a [link](https://example.com).' },
  { kind: 'error', seq: 11, ts: ts(10), message: 'claude exited unexpectedly (code 1)\nstderr: boom' },
  { kind: 'turn_end', seq: 12, ts: ts(11), usage: { input: 1, cacheCreation: 0, cacheRead: 0, output: 1 }, durationMs: 11000, isError: true, subtype: 'error_max_turns', resultText: '', costUsd: 0 },
];

async function main(): Promise<void> {
  const out = process.argv[2] ?? 'gallery.png';
  const orch = await findOrchestrator();
  const { browser, page, errors } = await openBrowser();
  try {
    await page.route(/\/api\/agents\/[^/]+\/transcript/, (route) => route.fulfill({ json: { items, lastSeq: items.length } }));
    await page.goto(`${WEB}/#agent=${orch.config.id}`);
    await page.locator('.panel .transcript .msg').first().waitFor();
    // widen to the tab layout for a roomier look, and open the first two tool cards
    await page.locator('.panel button', { hasText: 'Open in tab' }).click();
    await page.locator('.agent-panel.is-tab .tool-head').first().waitFor();
    await page.locator('.agent-panel.is-tab .think').click();
    await page.locator('.agent-panel.is-tab .tool-head').nth(0).click();
    await page.locator('.agent-panel.is-tab .tool-head').nth(1).click();
    check((await page.locator('.t-ok.running').count()) === 1, 'a call without a result shows "running"');
    check((await page.locator('.t-ok.error').count()) === 1, 'a failed call shows an error pill');
    check((await page.locator('.err-block').count()) === 1, 'error items render inline');
    check((await page.locator('.fin-note.bad').count()) === 1, 'a failed turn is marked in danger colour');
    check((await page.locator('.link-btn.more').count()) === 1, 'long tool output offers "Show all"');
    await page.locator('.link-btn.more').click();
    check((await page.locator('.tool pre.full').count()) === 1, '"Show all" reveals the full output');
    check((await page.locator('.md a[target="_blank"]').count()) === 1, 'links open in a new tab');
    await page.locator('.jump').click().catch(() => undefined);
    await page.waitForTimeout(800);
    await page.screenshot({ path: out });
    log(`screenshot ${out}`);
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
