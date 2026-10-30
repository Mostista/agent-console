/**
 * Phase 2 feedback verification against a real dev stack, driven with headless Chrome.
 *
 *   CONSOLE_PORT=4418 CONSOLE_WEB_PORT=5273 npx tsx web/e2e/phase2b.ts          static checks + screenshots, no model runs
 *   CONSOLE_PORT=4418 CONSOLE_WEB_PORT=5273 npx tsx web/e2e/phase2b.ts --live   also 3 haiku runs (config restart, pause all, usage text)
 *
 * Run it against a throwaway instance (CONSOLE_DATA_DIR on a temp dir): it creates agents and edits their config.
 * Screenshots go to docs/screens/phase2b-*.png.
 */
import type { Page } from 'playwright-core';
import { WEB, api, check, log, openBrowser, shot, sleep, waitFor } from './lib';

const LIVE = process.argv.includes('--live');

interface Agent {
  config: { id: string; name: string; role: string; customRole: string | null; model: string; effort: string; mode: string; fastMode: boolean; fallbackModel: string | null };
  status: { state: string; queued: number; sessionId: string | null };
}
interface TItem {
  kind: string;
  status?: string;
  detail?: string;
  text?: string;
}

const agentOf = (id: string) => api<Agent>('GET', `/api/agents/${id}`);
const transcript = async (id: string) => (await api<{ items: TItem[] }>('GET', `/api/agents/${id}/transcript?limit=500`)).items;

async function main(): Promise<void> {
  const agents = await api<Agent[]>('GET', '/api/agents');
  const orch = agents[0];
  if (!orch) throw new Error('no agent: is the stack running?');
  const id = orch.config.id;
  // cheap model for every live run; this is a throwaway instance
  await api('PATCH', `/api/agents/${id}`, { model: 'claude-haiku-5-5', effort: 'low', fastMode: false, fallbackModel: null });

  const { browser, page, errors } = await openBrowser();
  try {
    await page.goto(WEB);
    await page.locator('.rf-wrap .node').first().waitFor();

    // ---------- usage bar (no data yet) ----------
    const usageText0 = await page.locator('.usage').innerText();
    check(/5h (--|\d+% · resets \d\d:\d\d)/.test(usageText0), `usage bar shows "5h --" before any run, else "5h N% · resets HH:MM" (${usageText0.replace(/\n/g, ' ')})`);
    check(!/resets (Mon|Tue|Wed|Thu|Fri|Sat|Sun)/.test(usageText0), 'no weekday reset text next to the week percent');

    // ---------- pause all with nothing running ----------
    await page.getByRole('button', { name: 'Pause all' }).click();
    await page.locator('.pause-result', { hasText: 'Nothing to pause' }).waitFor({ timeout: 4000 });
    check(true, 'Pause all with nothing running says "Nothing to pause"');
    await page.locator('.pause-result', { hasText: 'Nothing to pause' }).waitFor({ state: 'detached' }).catch(() => undefined);
    await waitFor(async () => (await page.locator('.pause-result').innerText()) === '', 'result to clear (about 4s)', 6000);
    check(true, 'the result clears after about 4 seconds');

    await graphChecks(page, id);
    await newAgentChecks(page);

    // ---------- composer chips ----------
    await page.goto(`${WEB}/#agent=${id}`);
    await page.locator('.panel.open').waitFor();
    const chips = page.locator('.panel .chips .chip');
    check((await chips.count()) === 3, 'composer footer has three separate chips');
    check(/haiku-5\.5/.test(await chips.nth(0).innerText()) && (await chips.nth(1).innerText()) === 'low' && (await chips.nth(2).innerText()) === 'lean', 'chips read haiku-5.5, low, lean');

    // model menu
    await chips.nth(0).click();
    const menu = page.locator('.panel .menu');
    await menu.waitFor();
    const headings = await menu.locator('h3').allInnerTexts();
    check(headings.join(',').toLowerCase() === 'current,older', `model menu groups: ${headings.join(', ')}`);
    const rows = await menu.locator('.opt .o-id').allInnerTexts();
    check(rows.length === 14, `model menu lists 14 models (${rows.length})`);
    check(rows.slice(0, 4).join(',') === 'claude-fable-5-1,claude-opus-5-5,claude-sonnet-5-5,claude-haiku-5-5', 'Current group is the four 5.x models');
    await shot(page, 'phase2b-composer-model.png');

    // custom id: validation, warning, trim
    await menu.getByRole('menuitem', { name: /Custom model id/ }).click();
    const custom = menu.getByLabel('Custom model id');
    await custom.fill('   ');
    await menu.getByRole('button', { name: 'Use' }).click();
    check(await menu.locator('.cm-note.bad', { hasText: 'Enter a model id' }).isVisible(), 'empty custom id is rejected with a message');
    await custom.fill('opus');
    check(await menu.locator('.cm-note.bad', { hasText: 'claude-' }).isVisible(), 'an alias is rejected');
    await custom.fill('  claude-opus-9-9  ');
    check(await menu.locator('.cm-note.warn', { hasText: 'Not in the list' }).isVisible(), 'unknown id shows a warning');
    await shot(page, 'phase2b-composer-custom.png');
    await menu.getByRole('button', { name: 'Use' }).click();
    await waitFor(async () => (await agentOf(id)).config.model === 'claude-opus-9-9', 'custom model PATCH (trimmed)', 5000);
    check(true, 'custom id is trimmed and saved');
    await chips.nth(0).click();
    await menu.getByText('Haiku 5.5', { exact: true }).click();
    await waitFor(async () => (await agentOf(id)).config.model === 'claude-haiku-5-5', 'model PATCH back', 5000);
    check(true, 'choosing a model in the menu PATCHes the agent');

    // effort menu
    await chips.nth(1).click();
    const eff = await menu.locator('.opt .o-name').allInnerTexts();
    check(eff.join(',') === 'low,medium,high,extra high,max', `effort menu levels: ${eff.join(', ')}`);
    const hints = await menu.locator('.o-hint').allInnerTexts();
    check(hints.length === 2 && hints.every((h) => h === 'much more thinking; for hard problems'), 'xhigh and max carry the muted hint');
    await shot(page, 'phase2b-composer-effort.png');
    await menu.getByText('extra high', { exact: true }).click();
    await waitFor(async () => (await agentOf(id)).config.effort === 'xhigh', 'effort xhigh PATCH', 5000);
    await waitFor(async () => (await chips.nth(1).innerText()) === 'extra high', 'effort chip to read "extra high"', 4000);
    check(true, 'effort chip shows "extra high"');
    await chips.nth(1).click();
    await menu.getByText('low', { exact: true }).click();
    await waitFor(async () => (await agentOf(id)).config.effort === 'low', 'effort low PATCH', 5000);

    // mode menu
    await chips.nth(2).click();
    const modes = await menu.locator('.opt .o-name').allInnerTexts();
    check(modes.length === 3 && modes[0] === 'Off' && !!modes[1]?.startsWith('Lean') && !!modes[2]?.startsWith('Ultra-lean'), `mode menu: ${modes.join(' | ').replace(/\n/g, ' ')}`);
    check((await menu.locator('.o-hint').count()) === 3, 'each mode has a one-line explanation');
    await shot(page, 'phase2b-composer-mode.png');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    check(await page.locator('.panel.open').isVisible(), 'Esc closes the menu but not the panel');

    // ---------- settings tab ----------
    await page.locator('.p-tab', { hasText: 'Settings' }).click();
    check((await page.locator('.set-note').innerText()).includes('Applies from your next message'), 'settings note reads "Applies from your next message"');
    const seg = await page.locator('.settings .seg[aria-label="Effort"] button').allInnerTexts();
    check(seg.join(',') === 'low,medium,high,extra high,max', `settings effort control: ${seg.join(', ')}`);
    await page.locator('.settings .seg[aria-label="Effort"]').getByRole('radio', { name: 'max' }).click();
    await page.locator('.settings .set-hint', { hasText: 'much more thinking' }).waitFor({ timeout: 4000 });
    check(true, 'max shows the hint in Settings');
    await waitFor(async () => (await agentOf(id)).config.effort === 'max', 'effort max PATCH', 5000);
    await page.locator('.settings .seg[aria-label="Effort"]').getByRole('radio', { name: 'low', exact: true }).click();
    await waitFor(async () => (await agentOf(id)).config.effort === 'low', 'effort low restored', 5000);
    check((await page.locator('.settings select').first().locator('optgroup').count()) === 2, 'settings model select has Current and Older groups');
    check((await page.getByText('Fast mode').count()) === 0, 'fast mode toggle is hidden for Haiku');
    check(await page.getByLabel('Fallback model').isVisible(), 'settings has a Fallback model select');
    await page.getByLabel('Fallback model').selectOption('claude-sonnet-5-5');
    await waitFor(async () => (await agentOf(id)).config.fallbackModel === 'claude-sonnet-5-5', 'fallback PATCH', 5000);
    check(true, 'fallback model select PATCHes the agent');
    await page.getByLabel('Fallback model').selectOption('');
    await waitFor(async () => (await agentOf(id)).config.fallbackModel === null, 'fallback cleared', 5000);

    // fast mode on an Opus model
    await api('PATCH', `/api/agents/${id}`, { model: 'claude-opus-5-5' });
    await page.getByText('Fast mode', { exact: true }).waitFor();
    const toggle = page.getByRole('switch', { name: 'Fast mode' });
    check(await toggle.isVisible(), 'fast mode toggle shows for Opus 5.5');
    await toggle.click();
    await waitFor(async () => (await agentOf(id)).config.fastMode === true, 'fastMode PATCH', 5000);
    await waitFor(async () => (await toggle.getAttribute('aria-checked')) === 'true', 'fast mode toggle to turn on', 4000);
    check(true, 'fast mode toggle is on');
    await page.locator('.settings').evaluate((el) => (el.parentElement ? (el.parentElement.scrollTop = 0) : undefined));
    await shot(page, 'phase2b-settings.png');
    await toggle.click();
    await waitFor(async () => (await agentOf(id)).config.fastMode === false, 'fastMode off', 5000);
    await api('PATCH', `/api/agents/${id}`, { model: 'claude-haiku-5-5' });
    await page.getByText('Fast mode', { exact: true }).waitFor({ state: 'detached' });
    check(true, 'fast mode toggle disappears again for Haiku');

    if (LIVE) await liveChecks(page, id);
    else log('skipping live checks (pass --live)');
  } catch (e) {
    const conn = await page.locator('.conn').getAttribute('data-state').catch(() => '?');
    log(`failure context: conn=${conn} url=${page.url()}`);
    await page.screenshot({ path: 'C:/Users/moham/AppData/Local/Temp/cc-verify/fail.png' }).catch(() => undefined);
    throw e;
  } finally {
    await api('PATCH', `/api/agents/${id}`, { model: orch.config.model, effort: orch.config.effort, fastMode: orch.config.fastMode, fallbackModel: orch.config.fallbackModel }).catch(() => undefined);
    if (errors.length > 0) log(`browser errors:\n  ${errors.join('\n  ')}`);
    await browser.close();
  }
  check(errors.length === 0, 'no console or page errors');
}

async function graphChecks(page: Page, id: string): Promise<void> {
  const node = page.locator('.rf-wrap .node').first();
  const pct = page.locator('.zgroup .pct');
  const viewport = () => page.locator('.react-flow__viewport').evaluate((el) => (el as HTMLElement).style.transform);
  const parse = (t: string) => {
    const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)\s*scale\(([\d.]+)\)/.exec(t);
    return m ? { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) } : { x: 0, y: 0, z: 1 };
  };
  check(await page.locator('.zgroup').isVisible(), 'zoom controls are shown bottom-left');
  const zbox = await page.locator('.zoom').boundingBox();
  check(!!zbox && zbox.x < 40, 'zoom controls sit at the left edge');

  const v0 = parse(await viewport());
  // wheel without ctrl = two-finger swipe = pan
  await page.mouse.move(900, 500);
  await page.mouse.wheel(0, 120);
  await sleep(250);
  const v1 = parse(await viewport());
  check(Math.abs(v1.y - v0.y) > 20 && Math.abs(v1.z - v0.z) < 0.001, `wheel without ctrl pans (y ${v0.y.toFixed(0)} -> ${v1.y.toFixed(0)}, zoom unchanged)`);
  await page.mouse.wheel(80, 0);
  await sleep(250);
  const v1b = parse(await viewport());
  check(Math.abs(v1b.x - v1.x) > 20, `horizontal wheel pans sideways (x ${v1.x.toFixed(0)} -> ${v1b.x.toFixed(0)})`);

  // ctrl + wheel = pinch on a touchpad = zoom
  await page.evaluate(() => {
    const pane = document.querySelector('.react-flow__pane') as HTMLElement;
    const r = pane.getBoundingClientRect();
    for (let i = 0; i < 4; i++) pane.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, ctrlKey: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));
  });
  await sleep(300);
  const v2 = parse(await viewport());
  check(v2.z > v1b.z + 0.05, `ctrl+wheel (pinch) zooms in (${v1b.z.toFixed(2)} -> ${v2.z.toFixed(2)})`);
  check((await pct.innerText()) === `${Math.round(v2.z * 100)}%`, `percent button shows ${await pct.innerText()}`);
  await shot(page, 'phase2b-graph-zoomed.png');
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 200);
  await page.keyboard.up('Control');
  await sleep(300);
  const v3 = parse(await viewport());
  check(v3.z < v2.z - 0.05, `Ctrl held + scroll zooms out (${v2.z.toFixed(2)} -> ${v3.z.toFixed(2)})`);

  // drag on empty canvas pans
  await page.mouse.move(1000, 700);
  await page.mouse.down();
  await page.mouse.move(1100, 650, { steps: 8 });
  await page.mouse.up();
  await sleep(200);
  const v4 = parse(await viewport());
  check(Math.abs(v4.x - v3.x - 100) < 3 && Math.abs(v4.y - v3.y + 50) < 3, `dragging empty canvas pans by the drag distance (dx ${(v4.x - v3.x).toFixed(0)}, dy ${(v4.y - v3.y).toFixed(0)})`);

  // buttons
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await sleep(300);
  const v5 = parse(await viewport());
  check(v5.z > v4.z, 'zoom in button zooms in');
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await sleep(300);
  await pct.click();
  await sleep(300);
  check(Math.abs(parse(await viewport()).z - 1) < 0.01 && (await pct.innerText()) === '100%', 'percent button resets to 100%');
  await page.getByRole('button', { name: 'Fit to screen' }).click();
  await sleep(450);
  const box = await node.boundingBox();
  const cv = await page.locator('.rf-wrap').boundingBox();
  check(!!box && !!cv && box.x >= cv.x && box.x + box.width <= cv.x + cv.width && box.y >= cv.y && box.y + box.height <= cv.y + cv.height, 'fit brings every card fully into view');

  // click opens the panel; a drag does not
  const nb = (await node.boundingBox())!;
  await page.mouse.move(nb.x + 20, nb.y + 20);
  await page.mouse.down();
  await page.mouse.move(nb.x + 120, nb.y + 90, { steps: 8 });
  await page.mouse.up();
  await sleep(300);
  check((await page.locator('.panel.open').count()) === 0, 'dragging a card does not open the panel');
  const moved = (await node.boundingBox())!;
  check(Math.abs(moved.x - nb.x) > 50, `the card moved with the drag (${nb.x.toFixed(0)} -> ${moved.x.toFixed(0)})`);
  const saved = await page.evaluate(() => localStorage.getItem('console.graph.positions'));
  check(!!saved && saved.includes(id), 'the manual position is remembered in localStorage');
  await page.reload();
  await page.locator('.rf-wrap .node').first().waitFor();
  await page.getByRole('button', { name: 'Fit to screen' }).click();
  await sleep(450);
  await node.click();
  await page.locator('.panel.open').waitFor();
  check(true, 'clicking a card opens the agent panel');
  await page.keyboard.press('Escape');
  await page.locator('.panel.open').waitFor({ state: 'detached' });
  await page.evaluate(() => localStorage.removeItem('console.graph.positions'));
  await page.reload();
  await page.locator('.rf-wrap .node').first().waitFor();
  await sleep(500);
  await shot(page, 'phase2b-graph.png');
}

async function newAgentChecks(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'New agent' }).first().click();
  const modal = page.locator('.modal');
  await modal.waitFor();
  const roles = await modal.locator('[aria-label="Role"] .hint .n').allInnerTexts();
  check(roles.join(',') === 'Orchestrator,Worker,Reviewer,None', `roles offered: ${roles.join(', ')} (no governor)`);
  const descs = await modal.locator('[aria-label="Role"] .hint .d').allInnerTexts();
  check(
    descs.join('|') === "Creates and manages other agents|Reports to an orchestrator|Reviews everyone's work|No role",
    `role explanations: ${descs.join(' | ')}`,
  );
  check((await modal.locator('.seg[aria-label="Effort"] button').count()) === 5, 'New agent form has five effort levels');
  check((await modal.locator('select optgroup').count()) === 2, 'New agent model select has Current and Older groups');
  await modal.getByRole('radio', { name: /None/ }).click();
  const roleName = modal.getByLabel('Custom role name');
  await roleName.fill('Scribe');
  await modal.locator('#na-name').fill('scribe');
  await modal.locator('#na-model').selectOption('claude-haiku-5-5');
  await modal.locator('.seg[aria-label="Effort"]').getByRole('radio', { name: 'extra high' }).click();
  check(await modal.locator('.set-hint', { hasText: 'much more thinking' }).isVisible(), 'extra high shows the hint in the form');
  await shot(page, 'phase2b-new-agent.png');
  await modal.getByRole('button', { name: 'Create agent' }).click();
  await page.locator('.agent-panel.is-tab').waitFor();
  const header = await page.locator('.agent-panel .p-sub').innerText();
  check(header.includes('Scribe'), `agent header shows the custom role name ("${header.replace(/\n/g, ' ')}")`);
  const list = await api<Agent[]>('GET', '/api/agents');
  const scribe = list.find((a) => a.config.name === 'scribe');
  check(scribe?.config.role === 'none' && scribe.config.customRole === 'Scribe' && scribe.config.effort === 'xhigh', 'agent saved with role none, custom role Scribe, effort xhigh');
  await page.locator('.p-tab', { hasText: 'Settings' }).click();
  check((await page.getByLabel('Custom role name').inputValue()) === 'Scribe', 'Settings shows the custom role field for role none');
  await page.keyboard.press('Control+1');
  await page.locator('.rf-wrap .node').first().waitFor();
}

async function liveChecks(page: Page, id: string): Promise<void> {
  await page.goto(`${WEB}/#agent=${id}`);
  await page.locator('.panel.open').waitFor();
  await page.locator('.panel .p-tab', { hasText: 'Chat' }).click();
  const composer = page.locator('.panel textarea[aria-label^="Message"]');
  const chips = page.locator('.panel .chips .chip');
  const menu = page.locator('.panel .menu');

  // 1) first message on haiku-5-5, effort low
  await composer.fill('Reply with just OK.');
  await composer.press('Enter');
  await waitFor(async () => (await agentOf(id)).status.state === 'waiting', 'first turn', 90_000);
  const usageText = await page.locator('.usage').innerText();
  check(/5h \d+% · resets \d\d:\d\d/.test(usageText), `usage bar shows the 5h reset as a clock time (${usageText.replace(/\n/g, ' ')})`);
  const sessionBefore = (await agentOf(id)).status.sessionId;
  const resumedOf = async () => (await transcript(id)).filter((i) => i.kind === 'status' && i.status === 'resumed');
  const resumedBefore = (await resumedOf()).length;

  // 2) change model + effort through the chips while the process is idle
  await chips.nth(0).click();
  await menu.getByText('Haiku 4.5', { exact: true }).click();
  await waitFor(async () => (await agentOf(id)).config.model === 'claude-haiku-4-5-20251001', 'model PATCH', 5000);
  await chips.nth(1).click();
  await menu.getByText('medium', { exact: true }).click();
  await waitFor(async () => (await agentOf(id)).config.effort === 'medium', 'effort PATCH', 5000);
  await chips.nth(0).click();
  check(await menu.locator('.menu-note', { hasText: 'switching model re-reads the conversation once' }).isVisible(), 'model menu shows the re-read note once there is a conversation');
  await shot(page, 'phase2b-composer-model-note.png');
  await page.keyboard.press('Escape');
  check((await resumedOf()).length === resumedBefore, 'nothing restarted yet (config applies at the next message)');

  // 3) the next message restarts the process on the same session with the new flags
  await composer.fill('Reply with just OK again.');
  await composer.press('Enter');
  await waitFor(async () => (await resumedOf()).length === resumedBefore + 1, 'resumed status', 60_000);
  await waitFor(async () => (await agentOf(id)).status.state === 'waiting', 'second turn', 90_000);
  const items = await transcript(id);
  const resumed = items.filter((i) => i.kind === 'status' && i.status === 'resumed');
  const last = resumed[resumed.length - 1];
  check(resumed.length === resumedBefore + 1 && last?.detail === 'claude-haiku-4-5-20251001', `restart used the new model (resumed: ${last?.detail})`);
  check((await agentOf(id)).status.sessionId === sessionBefore, 'same session id: context kept');
  const modelsInTranscript = items.filter((i) => i.kind === 'assistant_text').length;
  check(modelsInTranscript >= 2, 'both replies are in one conversation');

  // 4) pause all while an agent is genuinely working: spinner + "Pausing…", then the result
  await api('PATCH', `/api/agents/${id}`, { model: 'claude-haiku-5-5' });
  await composer.fill('Use Bash to run `sleep 40` and then say done.');
  await composer.press('Enter');
  await waitFor(async () => (await agentOf(id)).status.state === 'working', 'agent working', 60_000);
  await waitFor(async () => (await transcript(id)).some((i) => i.kind === 'tool_call'), 'tool call started', 60_000);
  const pauseBtn = page.getByRole('button', { name: /Pause all|Pausing/ });
  await pauseBtn.click();
  const pausing = await page.locator('.usage .btn', { hasText: 'Pausing…' }).isVisible();
  check(pausing, 'clicking Pause all shows "Pausing…" at once');
  check(await page.locator('.usage .btn .spin').isVisible(), 'a spinner is shown while pausing');
  check(await page.locator('.usage .btn').isDisabled(), 'the button is disabled while the request runs');
  await shot(page, 'phase2b-pausing.png', false);
  await page.locator('.pause-result', { hasText: 'Stopped 1 agent' }).waitFor({ timeout: 15_000 });
  check(true, 'result reads "Stopped 1 agent"');
  check((await agentOf(id)).status.state === 'stopped', 'the agent is stopped');
  await shot(page, 'phase2b-pause-result.png', false);
  await waitFor(async () => (await page.locator('.pause-result').innerText()) === '', 'result to clear', 7000);
  check(!(await page.locator('.usage .btn').isDisabled()), 'the button is enabled again');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
