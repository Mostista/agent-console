/**
 * Right-click menu end-to-end run (phase 3) against a TEST server, never the dev ports 4318 / 5173.
 *
 *   CONSOLE_PORT=4718 CONSOLE_WEB_PORT=5573 CONSOLE_DATA_DIR=<temp folder> npm run dev  (or the server and vite separately)
 *   CONSOLE_PORT=4718 CONSOLE_WEB_PORT=5573 npx tsx web/e2e/menu.ts
 *
 * Starts by deleting every agent on the test server (that exercises archiving), then builds a team of claude-haiku-5-5
 * agents: lead (orchestrator), coder and tester (report to lead), loner (no orchestrator). Scenarios, in order:
 *   a  agent menu: groups, submenu on hover, model panel, everything inside the viewport      -> menu-agent-submenu.png
 *   b  keyboard: arrows, ArrowRight opens, ArrowLeft / Esc close, Enter runs
 *   c  Open chat, Open in new tab, tab right-click menu
 *   d  Rename: the server's 409 on a clash, then a free name
 *   e  Configure: Model, Effort, Mode, Edit role & prompt, Change sprite
 *   f  Organise: Reports to, Change working folder (invalid / missing -> create)
 *   g  Session: pause -> two messages -> resume, delivered in order; Start fresh session
 *   h  Talk: forbidden pair shows why (dialog); coder talks to a paused tester; team message; status update toast
 *   i  Duplicate, Stop
 *   j  multi-select: shift-click, shift-drag box, batch menu, batch model change, Escape clears
 *   k  batch pause / resume / message all (held) / folder / reports to / delete (names listed)
 *   l  canvas menu: New agent, Select all, Fit view, folder for all agents (confirm), Pause all
 *   m  Delete: confirm dialog, archiving (agent, tab and reports-to cleaned up)
 * Screenshots: docs/screens/menu-*.png. Live claude runs: about 6 haiku turns.
 */
import type { AgentSummary, Settings, TranscriptItem, TranscriptResponse } from '@console/shared';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { check, log, openBrowser, shot, sleep, uiSecret, type Session } from './lib';

const API_PORT = Number(process.env.CONSOLE_PORT ?? 4718);
const WEB_PORT = Number(process.env.CONSOLE_WEB_PORT ?? 5573);
if ([API_PORT, WEB_PORT].some((p) => p === 4318 || p === 5173)) {
  throw new Error('menu e2e must not run on the dev ports 4318 / 5173: set CONSOLE_PORT and CONSOLE_WEB_PORT');
}
const API = `http://127.0.0.1:${API_PORT}`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;
const MODEL = 'claude-haiku-5-5';
const TURN_MS = 180_000;
const UI_MS = 15_000;
const VIEW = { width: 1440, height: 900 };
/**
 * E2E_LIVE=0 skips every step that starts a real claude turn (resume with held messages, the live team message, the live status reply);
 * E2E_LIVE=status runs only the status reply live (one turn); anything else runs everything live (about 4 turns).
 */
const LIVE = process.env.E2E_LIVE !== '0' && process.env.E2E_LIVE !== 'status';
const LIVE_STATUS = LIVE || process.env.E2E_LIVE === 'status';

// ---- REST ----
async function api<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<T> {
  // Every change carries the per-run UI secret, fetched through the web origin like the web app does.
  const headers: Record<string, string> = body === undefined ? {} : { 'content-type': 'application/json' };
  if (method !== 'GET') headers['x-console-secret'] = await uiSecret();
  const res = await fetch(`${API}${url}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}
const agents = () => api<AgentSummary[]>('GET', '/api/agents');
const get = (id: string) => api<AgentSummary>('GET', `/api/agents/${id}`);
const transcript = (id: string) => api<TranscriptResponse>('GET', `/api/agents/${id}/transcript?after=0&limit=2000`);
const userTexts = async (id: string) => (await transcript(id)).items.flatMap((i: TranscriptItem) => (i.kind === 'user_message' ? [i.text] : []));
const create = (body: Record<string, unknown>) => api<AgentSummary>('POST', '/api/agents', { model: MODEL, effort: 'low', ...body });

async function until(fn: () => Promise<boolean> | boolean, what: string, ms = UI_MS): Promise<void> {
  const start = Date.now();
  for (;;) {
    if (await fn()) return;
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await sleep(200);
  }
}

// ---- scenario plumbing ----
interface Result {
  letter: string;
  title: string;
  error: string | null;
}
const results: Result[] = [];
let session: Session;
let page: Page;
const ids: Record<string, string> = {};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'menu-e2e-'));

async function scenario(letter: string, title: string, fn: () => Promise<void>): Promise<void> {
  log(`--- ${letter}: ${title}`);
  try {
    await fn();
    results.push({ letter, title, error: null });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    results.push({ letter, title, error });
    log(`FAIL ${letter}: ${error}`);
    try {
      await shot(page, `menu-fail-${letter}.png`, false);
    } catch {
      /* best effort */
    }
    await page.keyboard.press('Escape').catch(() => undefined);
    await page.keyboard.press('Escape').catch(() => undefined);
  }
}

// ---- DOM helpers ----
const node = (name: string) => page.locator(`.node[data-agent="${ids[name]}"]`);
const tab = (name: string) => page.locator(`.tab[data-agent="${ids[name]}"]`);
const menuItem = (label: string) => page.locator(`.cmenu .copt:has(.copt-label:text-is("${label}"))`).first();
const panels = () => page.locator('.cmenu');
const dialog = () => page.locator('.modal[role="dialog"]');
const modelRow = (label: string) => page.locator(`.cmenu .opt:has(.o-name:text-is("${label}"))`).first();
const nodeStatus = (name: string) => node(name).locator('.n-status .st');

async function rightClickNode(name: string): Promise<void> {
  await node(name).click({ button: 'right' });
  await page.locator('.cmenu[data-level="0"]').waitFor({ timeout: UI_MS });
}
/** Hover an item that has a submenu and wait for the next level. */
async function openSub(label: string, level: number): Promise<void> {
  await menuItem(label).hover();
  await page.locator(`.cmenu[data-level="${level}"][aria-label="${label}"]`).waitFor({ timeout: UI_MS });
}
async function pick(...labels: string[]): Promise<void> {
  // every label but the last opens a submenu; the last one is clicked
  for (const [i, l] of labels.entries()) {
    if (i < labels.length - 1) await openSub(l, i + 1);
    else await menuItem(l).click();
  }
}
/** Esc closes one level at a time (like native menus): press it until the whole menu is gone. */
async function escapeAll(): Promise<void> {
  for (let i = 0; i < 5 && (await panels().count()) > 0; i++) {
    await page.keyboard.press('Escape');
    await sleep(80);
  }
  await menuClosed();
}
async function menuClosed(): Promise<void> {
  await until(async () => (await panels().count()) === 0, 'the menu to close');
}
async function insideViewport(): Promise<boolean> {
  for (const p of await panels().all()) {
    const b = await p.boundingBox();
    if (!b || b.x < 0 || b.y < 0 || b.x + b.width > VIEW.width || b.y + b.height > VIEW.height) {
      log(`panel outside viewport: ${JSON.stringify(b)}`);
      return false;
    }
  }
  return true;
}
async function openGraph(): Promise<void> {
  await page.locator('.tab.fixed').click();
  await page.locator('.rf-wrap').waitFor({ timeout: UI_MS });
}
const labels = async (): Promise<string[]> => (await page.locator('.cmenu[data-level="0"] .copt-label').allTextContents()).map((t) => t.trim());

// ---------------------------------------------------------------------------------------------------------------

async function setup(): Promise<void> {
  // Deleting every agent first exercises archiving on whatever the test server holds.
  for (const a of await agents()) await api('DELETE', `/api/agents/${a.config.id}`);
  check((await agents()).length === 0, 'test server starts empty (agents archived)');
  const lead = await create({ name: 'lead', role: 'orchestrator', sprite: 'wizard' });
  ids.lead = lead.config.id;
  ids.coder = (await create({ name: 'coder', reportsTo: ids.lead, sprite: 'knight' })).config.id;
  ids.tester = (await create({ name: 'tester', reportsTo: ids.lead, sprite: 'squire' })).config.id;
  ids.loner = (await create({ name: 'loner', sprite: 'ranger' })).config.id;
  await api('PATCH', '/api/settings', { permissionMode: 'bypassPermissions', workspaceDir: path.join(tmp, 'workspace') });

  session = await openBrowser();
  page = session.page;
  await page.setViewportSize(VIEW);
  await page.goto(WEB);
  await page.locator('.conn[data-state="open"]').waitFor({ timeout: UI_MS });
  await until(async () => (await page.locator('.node').count()) === 4, 'four nodes on the graph');
  await sleep(500);
  await shot(page, 'menu-graph.png');
}

async function a(): Promise<void> {
  await rightClickNode('coder');
  check((await labels()).join('|') === 'Open chat|Open in new tab|Talk|Organise|Configure|Session|Duplicate|Stop|Delete…', 'root menu lists the groups in order');
  check((await page.locator('.cmenu .copt.danger').count()) === 1, 'only Delete uses the danger colour');
  await openSub('Talk', 1);
  check((await page.locator('.cmenu[data-level="1"] .copt-label').allTextContents()).join('|') === 'Talk to another agent…|Ask for a status update', 'Talk submenu (a worker has no team message)');
  await openSub('Organise', 1);
  check((await menuItem('Reports to').count()) === 1 && (await menuItem('Change working folder…').count()) === 1, 'Organise submenu');
  await openSub('Configure', 1);
  await openSub('Model', 2);
  await modelRow('Sonnet 5.5').waitFor();
  check((await page.locator('.cmenu.custom .o-id').first().evaluate((el) => getComputedStyle(el).fontFamily.includes('JetBrains'))) === true, 'model ids are set in the mono font');
  check(await insideViewport(), 'all panels sit inside the viewport');
  await shot(page, 'menu-agent-submenu.png');
  // Reports to lists the orchestrator and "Nobody", the current one checked
  await openSub('Organise', 1);
  await openSub('Reports to', 2);
  check((await page.locator('.cmenu[data-level="2"] .copt-label').allTextContents()).join('|') === 'Nobody|lead', 'Reports to: Nobody and the orchestrators');
  check((await page.locator('.cmenu[data-level="2"] .copt[aria-checked="true"] .copt-label').textContent()) === 'lead', 'the current orchestrator is checked');
  await escapeAll();
  check(true, 'Esc closes the menu (one level per press)');

  // a right-click (here a synthetic contextmenu event) near the bottom-right corner: panels flip left and slide up to fit
  await node('tester').evaluate(
    (el, p) => el.dispatchEvent(new MouseEvent('contextmenu', { clientX: p.x, clientY: p.y, bubbles: true, cancelable: true, button: 2 })),
    { x: VIEW.width - 16, y: VIEW.height - 40 },
  );
  await page.locator('.cmenu[data-level="0"]').waitFor();
  check(await insideViewport(), 'a menu at the very corner sits inside the viewport');
  await openSub('Configure', 1);
  await openSub('Model', 2);
  check(await insideViewport(), 'its submenus (the tall model list too) still fit');
  const root = (await page.locator('.cmenu[data-level="0"]').boundingBox())!;
  const sub = (await page.locator('.cmenu[data-level="2"]').boundingBox())!;
  check(sub.x + sub.width <= root.x + 8, 'the model list opens to the left of the menu when the right side is full');
  await escapeAll();
}

async function b(): Promise<void> {
  await rightClickNode('coder');
  const first = page.locator('.cmenu[data-level="0"] [role^="menuitem"]').first();
  await page.keyboard.press('ArrowDown');
  check(await first.evaluate((el) => el === document.activeElement), 'ArrowDown focuses the first item');
  await page.keyboard.press('End');
  check(((await page.evaluate(() => document.activeElement?.textContent)) ?? '').startsWith('Delete'), 'End jumps to the last item');
  await page.keyboard.press('Home');
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowDown'); // Open in new tab, then Talk (the separator is skipped)
  check(((await page.evaluate(() => document.activeElement?.textContent)) ?? '').startsWith('Talk'), 'arrows move through the items, skipping separators');
  await page.keyboard.press('ArrowRight');
  await page.locator('.cmenu[data-level="1"]').waitFor();
  check(await page.evaluate(() => (document.activeElement?.closest('.cmenu') as HTMLElement | null)?.dataset.level === '1'), 'ArrowRight opens the submenu and focuses its first item');
  await page.keyboard.press('ArrowLeft');
  await until(async () => (await page.locator('.cmenu[data-level="1"]').count()) === 0, 'ArrowLeft closes the submenu');
  check(((await page.evaluate(() => document.activeElement?.textContent)) ?? '').startsWith('Talk'), 'focus returns to the parent item');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  check((await page.locator('.cmenu[data-level="1"]').count()) === 0 && (await panels().count()) === 1, 'Esc closes only the submenu first');
  await page.keyboard.press('Escape');
  await menuClosed();
  check((await page.locator('.panel.open').count()) === 0, 'Esc did not also close or open anything else');

  // Enter runs the focused item
  await rightClickNode('coder');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await menuClosed();
  await page.locator('.panel.open').waitFor({ timeout: UI_MS });
  check(((await page.locator('.panel.open .p-name').textContent()) ?? '') === 'coder', 'Enter on "Open chat" opens the coder panel');
  await page.keyboard.press('Escape');
  await page.locator('.panel.open').waitFor({ state: 'detached', timeout: UI_MS }).catch(() => undefined);
}

async function c(): Promise<void> {
  await rightClickNode('coder');
  await menuItem('Open chat').click();
  await page.locator('.panel.open .p-name:text-is("coder")').waitFor({ timeout: UI_MS });
  check(true, 'Open chat opens the slide-over');
  await rightClickNode('coder');
  await menuItem('Open in new tab').click();
  await tab('coder').waitFor({ timeout: UI_MS });
  check(true, 'Open in new tab adds a tab for the agent');
  await openGraph();
  // the tab has the same menu
  await tab('coder').click({ button: 'right' });
  await page.locator('.cmenu[data-level="0"]').waitFor();
  check((await labels()).join('|') === 'Open chat|Open in new tab|Talk|Organise|Configure|Session|Duplicate|Stop|Delete…', 'right-clicking the tab gives the same menu');
  await menuItem('Open chat').click();
  await until(async () => (await tab('coder').getAttribute('aria-selected')) === 'true', 'the coder tab to become active');
  check(true, 'Open chat from the tab activates it');
  await openGraph();
  await page.keyboard.press('Escape');
}

async function d(): Promise<void> {
  await rightClickNode('loner');
  await pick('Configure', 'Rename…');
  const input = node('loner').locator('input.rename-in');
  await input.waitFor({ timeout: UI_MS });
  await input.fill('Tester');
  await input.press('Enter');
  await node('loner').locator('.rename-err').waitFor({ timeout: UI_MS });
  const err = (await node('loner').locator('.rename-err').textContent()) ?? '';
  check(/already exists/.test(err), `the server's 409 shows under the field ("${err}")`);
  await shot(page, 'menu-rename-clash.png', false);
  await input.fill('loner-b');
  await input.press('Enter');
  await until(async () => (await get(ids.loner!)).config.name === 'loner-b', 'the rename to save');
  await until(async () => (await node('loner').locator('.n-name').textContent()) === 'loner-b', 'the node to show the new name');
  check(true, 'a free name saves');
  // Esc cancels
  await rightClickNode('loner');
  await pick('Configure', 'Rename…');
  await node('loner').locator('input.rename-in').fill('nope');
  await node('loner').locator('input.rename-in').press('Escape');
  check((await get(ids.loner!)).config.name === 'loner-b', 'Esc cancels a rename');
  // rename it back through the tab-less path used later in the run
  await api('PATCH', `/api/agents/${ids.loner}`, { name: 'loner' });
}

async function e(): Promise<void> {
  await rightClickNode('coder');
  await openSub('Configure', 1);
  await openSub('Model', 2);
  await modelRow('Sonnet 5.5').click();
  await until(async () => (await get(ids.coder!)).config.model === 'claude-sonnet-5-5', 'the model to change');
  check(true, 'Model > Sonnet 5.5');
  await rightClickNode('coder');
  await openSub('Configure', 1);
  await openSub('Model', 2);
  check((await modelRow('Sonnet 5.5').getAttribute('aria-checked')) === 'true', 'the current model is checked in the list');
  await modelRow('Haiku 5.5').click();
  await until(async () => (await get(ids.coder!)).config.model === MODEL, 'the model to change back');
  await rightClickNode('coder');
  await openSub('Configure', 1);
  await openSub('Effort', 2);
  await page.locator('.cmenu .opt:has(.o-name:text-is("high"))').click();
  await until(async () => (await get(ids.coder!)).config.effort === 'high', 'effort high');
  check(true, 'Effort > high');
  await rightClickNode('coder');
  await openSub('Configure', 1);
  await openSub('Mode', 2);
  await page.locator('.cmenu .opt:has(.o-name:has-text("Ultra-lean"))').click();
  await until(async () => (await get(ids.coder!)).config.mode === 'ultra', 'mode ultra');
  check(true, 'Mode > Ultra-lean');
  await api('PATCH', `/api/agents/${ids.coder}`, { effort: 'low', mode: 'lean' });

  await rightClickNode('coder');
  await pick('Configure', 'Edit role & prompt…');
  await page.locator(`#prompt-${ids.coder}`).waitFor({ timeout: UI_MS });
  await until(() => page.evaluate((id) => document.activeElement?.id === `prompt-${id}`, ids.coder!), 'the prompt field to be focused');
  check(true, 'Edit role & prompt… opens Settings with the prompt focused');
  await shot(page, 'menu-edit-prompt.png');
  await page.keyboard.press('Escape'); // closes the slide-over (the menu is gone, so Esc reaches the panel)
  await page.locator('.panel.open').waitFor({ state: 'detached', timeout: UI_MS });

  await rightClickNode('coder');
  await pick('Configure', 'Change sprite…');
  await dialog().waitFor();
  await dialog().locator('.sprite-opt[title="Viking"]').click();
  await until(async () => (await get(ids.coder!)).config.sprite === 'viking', 'the sprite to change');
  check(true, 'Change sprite… picks from the sprite grid');
  await api('PATCH', `/api/agents/${ids.coder}`, { sprite: 'knight' });
}

async function f(): Promise<void> {
  await rightClickNode('loner');
  await pick('Organise', 'Reports to', 'lead');
  await until(async () => (await get(ids.loner!)).config.reportsTo === ids.lead, 'reports-to lead');
  await rightClickNode('loner');
  await openSub('Organise', 1);
  await openSub('Reports to', 2);
  check((await page.locator('.cmenu[data-level="2"] .copt[aria-checked="true"] .copt-label').textContent()) === 'lead', 'Reports to shows lead as checked');
  await menuItem('Nobody').click();
  await until(async () => (await get(ids.loner!)).config.reportsTo === null, 'reports-to nobody');
  check(true, 'Reports to: lead, then Nobody');

  await rightClickNode('loner');
  await pick('Organise', 'Change working folder…');
  await dialog().waitFor();
  const input = dialog().locator('#cwd-input');
  await input.fill('relative/path');
  await dialog().locator('.d-status.invalid').waitFor({ timeout: UI_MS });
  check(((await dialog().locator('.d-status').textContent()) ?? '').includes('full path'), 'a relative path is rejected with the reason');
  const target = path.join(tmp, 'project-x');
  await input.fill(target);
  await dialog().locator('.d-status.missing').waitFor({ timeout: UI_MS });
  check(!fs.existsSync(target), 'a missing folder is not created yet');
  await shot(page, 'menu-folder-missing.png', false);
  await dialog().locator('button:has-text("Create folder and use")').click();
  await until(async () => (await get(ids.loner!)).config.cwd === path.normalize(target), 'the folder to be saved');
  check(fs.existsSync(target), 'Create folder and use creates it and saves it on the agent');
  await rightClickNode('loner');
  await pick('Organise', 'Change working folder…');
  await dialog().locator('button:has-text("Use shared folder")').click();
  await until(async () => (await get(ids.loner!)).config.cwd === null, 'the folder override to clear');
  check(true, 'Use shared folder clears the override');
}

async function g(): Promise<void> {
  const MSG1 = 'Reply with exactly the word ONE and nothing else.';
  const MSG2 = 'Reply with exactly the word TWO and nothing else.';
  await rightClickNode('coder');
  check((await menuItem('Session').count()) === 1, 'Session group present');
  await pick('Session', 'Pause');
  await until(async () => (await get(ids.coder!)).status.paused, 'coder to pause');
  await until(async () => ((await nodeStatus('coder').textContent()) ?? '') === 'Paused', 'the node to show Paused');
  check((await node('coder').locator('.pause-glyph').count()) === 1, 'the node shows the pause glyph');
  // Resume with nothing held starts no turn; pause again for the real test.
  await rightClickNode('coder');
  await pick('Session', 'Resume');
  await until(async () => !(await get(ids.coder!)).status.paused, 'coder to resume');
  await until(async () => (await nodeStatus('coder').textContent()) !== 'Paused', 'the node to stop showing Paused');
  check(true, 'Resume clears the Paused status');
  await rightClickNode('coder');
  await pick('Session', 'Pause');
  await until(async () => (await get(ids.coder!)).status.paused, 'coder to pause again');
  await api('POST', `/api/agents/${ids.coder}/messages`, { text: MSG1 });
  await api('POST', `/api/agents/${ids.coder}/messages`, { text: MSG2 });
  await sleep(1500);
  const held = await get(ids.coder!);
  check(held.status.queued === 2 && held.status.state !== 'working', 'both messages are held while paused (nothing ran)');
  check((await userTexts(ids.coder!)).length === 0, 'the held messages are not in the chat yet');
  await until(async () => ((await node('coder').locator('.n-detail').textContent()) ?? '').includes('2 held'), 'the node to show "2 held"');
  await shot(page, 'menu-paused-node.png');
  if (!LIVE) {
    log('E2E_LIVE=0|status: not resuming (the held messages would start a live turn); coder stays paused with 2 held');
    return;
  }
  await rightClickNode('coder');
  await pick('Session', 'Resume');
  await until(async () => !(await get(ids.coder!)).status.paused, 'coder to resume');
  await until(async () => (await userTexts(ids.coder!)).length >= 2, 'both held messages to be delivered', TURN_MS);
  const texts = await userTexts(ids.coder!);
  check(texts.indexOf(MSG1) === 0 && texts.indexOf(MSG2) === 1, 'Resume delivers the held messages in order');
  await until(async () => (await get(ids.coder!)).status.state === 'waiting', 'coder to finish', TURN_MS);

  const before = await get(ids.coder!);
  await rightClickNode('coder');
  await pick('Session', 'Start fresh session…');
  await dialog().waitFor();
  check(((await dialog().textContent()) ?? '').includes('Clears') && ((await dialog().textContent()) ?? '').includes('Settings stay'), 'the confirm explains memory is cleared and settings stay');
  await shot(page, 'menu-fresh-confirm.png', false);
  await dialog().locator('button:has-text("Start fresh")').click();
  await until(async () => (await get(ids.coder!)).status.generation === before.status.generation + 1, 'a new session');
  const fresh = await get(ids.coder!);
  check(fresh.status.contextTokens === 0 && fresh.status.sessionId !== before.status.sessionId && fresh.config.model === before.config.model, 'fresh session: new id, empty context, settings kept');
  check((await userTexts(ids.coder!)).length === 2, 'the old chat stays readable');
}

async function h(): Promise<void> {
  // a forbidden pair: loner has no orchestrator, so it cannot message coder
  await rightClickNode('loner');
  await pick('Talk', 'Talk to another agent…');
  await dialog().waitFor();
  await dialog().locator('.pick', { hasText: 'coder' }).click();
  await dialog().locator('.d-block').waitFor({ timeout: UI_MS });
  const why = (await dialog().locator('.d-block').textContent()) ?? '';
  check(/loner has no orchestrator/.test(why), `the dialog explains why it is not allowed ("${why}")`);
  await dialog().locator('#talk-topic').fill('the plan');
  check(await dialog().locator('button:has-text("Send")').isDisabled(), 'Send is disabled for a forbidden target');
  await shot(page, 'menu-talk-dialog.png', false);
  await dialog().locator('button:has-text("Cancel")').click();

  // coder talks to tester. Both are paused, so the instruction is held in coder's queue and no turn runs
  // (the instruction text itself is checked by the server tests; a live run showed the message tool reaching tester).
  await api('POST', `/api/agents/${ids.tester}/pause`, {});
  await api('POST', `/api/agents/${ids.coder}/pause`, {});
  const coderQueued = (await get(ids.coder!)).status.queued;
  await rightClickNode('coder');
  await pick('Talk', 'Talk to another agent…');
  await dialog().waitFor();
  await dialog().locator('.pick', { hasText: 'tester' }).click();
  check((await dialog().locator('.d-block').count()) === 0, 'a worker may talk to a worker under the same orchestrator');
  await dialog().locator('#talk-topic').fill('the shape of the login API');
  await dialog().locator('button:has-text("Send")').click();
  await until(async () => (await get(ids.coder!)).status.queued === coderQueued + 1, 'the instruction to reach coder (held, paused)');
  check(true, 'Talk to another agent… sent coder the instruction');

  // the team message: lead (orchestrator) tells coder and tester. Live: lead runs and uses the message tool; both are paused, so only their queues grow.
  if (!LIVE) await api('POST', `/api/agents/${ids.lead}/pause`, {});
  await rightClickNode('lead');
  await openSub('Talk', 1);
  await menuItem('Message its team…').click();
  await dialog().waitFor();
  check(((await dialog().textContent()) ?? '').includes('coder, tester') || ((await dialog().textContent()) ?? '').includes('tester, coder'), 'the dialog names the team');
  await dialog().locator('textarea').fill('Stand-up at noon: reply with one line when you read this.');
  await dialog().locator('button:has-text("Send")').click();
  if (LIVE) {
    await until(async () => (await userTexts(ids.lead!)).some((t) => t.startsWith('Use the message tool to send this to')), 'the team instruction to reach lead');
    check(true, 'lead received the team instruction');
    await until(async () => (await get(ids.coder!)).status.queued >= coderQueued + 2, "lead's message to reach coder's hold queue", TURN_MS);
    check(true, 'lead messaged its team through the message tool');
  } else {
    await until(async () => (await get(ids.lead!)).status.queued === 1, 'the team instruction to be held by the paused lead');
    check(true, 'lead received the team instruction (held, paused)');
  }

  // status update toast. Without live runs the reply is a canned response from a stubbed route.
  if (!LIVE_STATUS) await page.route('**/api/agents/*/status-request', (route) => void sleep(1200).then(() => route.fulfill({ json: { text: 'Wiring the login form; 3 of 5 steps done.' } })));
  await rightClickNode('loner');
  await pick('Talk', 'Ask for a status update');
  await page.locator(`.spop[data-pop="${ids.loner}"]`).waitFor({ timeout: UI_MS });
  check((await page.locator(`.spop[data-pop="${ids.loner}"]`).textContent())?.includes('Asking') === true, 'a pending bubble shows while it waits');
  await shot(page, 'menu-status-pending.png', false);
  await until(async () => !((await page.locator(`.spop[data-pop="${ids.loner}"] .spop-t`).textContent()) ?? 'Asking').startsWith('Asking'), 'the status reply', TURN_MS);
  const reply = (await page.locator(`.spop[data-pop="${ids.loner}"] .spop-t`).textContent()) ?? '';
  check(reply.trim().length > 0 && !reply.includes('\n'), `the reply shows in a bubble on the node ("${reply}")`);
  const popBox = (await page.locator(`.spop[data-pop="${ids.loner}"]`).boundingBox())!;
  const nodeBox = (await node('loner').boundingBox())!;
  check(popBox.y + popBox.height <= nodeBox.y + 2 && Math.abs(popBox.x - nodeBox.x) < 20, 'the bubble is anchored above the node');
  await shot(page, 'menu-status-toast.png', false);
  await page.locator(`.spop[data-pop="${ids.loner}"] button[aria-label="Dismiss"]`).click();
  await page.locator(`.spop[data-pop="${ids.loner}"]`).waitFor({ state: 'detached' });
  await page.unroute('**/api/agents/*/status-request');
  // a paused agent is refused with the reason
  const res = await fetch(`${API}/api/agents/${ids.tester}/status-request`, { method: 'POST', headers: { 'x-console-secret': await uiSecret() } });
  check(res.status === 409, 'status request to a paused agent is refused (409)');
}

async function i(): Promise<void> {
  const before = await agents();
  await rightClickNode('coder');
  await menuItem('Duplicate').click();
  await until(async () => (await agents()).length === before.length + 1, 'the copy to appear');
  const copy = (await agents()).find((x) => x.config.name === 'coder 2')!;
  check(copy !== undefined && copy.config.reportsTo === ids.lead && copy.status.state === 'idle', 'Duplicate: "coder 2", same config, empty');
  ids['coder 2'] = copy.config.id;
  check((await transcript(copy.config.id)).items.length === 0, 'the copy has an empty chat');
  await until(async () => (await node('coder 2').count()) === 1, 'the copy on the graph');
  await sleep(600);
  const a0 = (await node('coder').boundingBox())!;
  const b0 = (await node('coder 2').boundingBox())!;
  check(b0.x > a0.x + a0.width - 1 && Math.abs(b0.y - a0.y) < 5, 'the copy is placed right next to the original');
  await shot(page, 'menu-duplicate.png');

  // Stop: live, loner ran for the status update so its process is alive
  if (LIVE_STATUS) {
    check((await get(ids.loner!)).status.state === 'waiting', 'loner has a live process');
    await rightClickNode('loner');
    await menuItem('Stop').click();
    await until(async () => (await get(ids.loner!)).status.state === 'stopped', 'loner to stop');
  }
  await rightClickNode('loner');
  check((await menuItem('Stop').getAttribute('aria-disabled')) === 'true', 'Stop is disabled once it is stopped');
  await page.keyboard.press('Escape');
  await menuClosed();
}

async function j(): Promise<void> {
  await node('coder').click({ modifiers: ['Shift'] });
  await node('tester').click({ modifiers: ['Shift'] });
  await until(async () => (await page.locator('.node.picked').count()) === 2, 'two nodes to be selected');
  check(((await page.locator('.c-stats .sel').textContent()) ?? '').includes('2 selected'), 'the top bar counts the selection');
  check((await page.locator('.panel.open').count()) === 0, 'shift-click selects without opening the panel');
  await node('tester').click({ modifiers: ['Shift'] });
  await until(async () => (await page.locator('.node.picked').count()) === 1, 'shift-click toggles a node off');
  await node('tester').click({ modifiers: ['Shift'] });

  await node('coder').click({ button: 'right' });
  await page.locator('.cmenu[data-level="0"]').waitFor();
  check((await page.locator('.cmenu .cmenu-head').textContent()) === '2 agents selected', 'right-click on a selected node opens the batch menu');
  check((await labels()).join('|') === 'Pause all|Resume all|Stop all|Model|Effort|Mode|Reports to|Change working folder…|Message all…|Delete…', 'batch menu items');
  await openSub('Model', 1);
  await shot(page, 'menu-batch.png', false);
  await modelRow('Sonnet 5.5').click();
  await until(async () => (await get(ids.coder!)).config.model === 'claude-sonnet-5-5' && (await get(ids.tester!)).config.model === 'claude-sonnet-5-5', 'both agents to switch model');
  check(true, 'batch model change applies to every selected agent');
  check((await get(ids.lead!)).config.model === MODEL, 'unselected agents are untouched');
  await node('coder').click({ button: 'right' });
  await openSub('Model', 1);
  check((await modelRow('Sonnet 5.5').getAttribute('aria-checked')) === 'true', 'a shared value is checked in the batch submenu');
  await modelRow('Haiku 5.5').click();
  await until(async () => (await get(ids.coder!)).config.model === MODEL && (await get(ids.tester!)).config.model === MODEL, 'both back to haiku');

  await page.keyboard.press('Escape');
  await until(async () => (await page.locator('.node.picked').count()) === 0, 'Escape to clear the selection');
  check(true, 'Escape clears the selection');

  // shift-drag box over everything
  const boxes = await Promise.all((await page.locator('.node').all()).map((n) => n.boundingBox()));
  const xs = boxes.map((b) => b!.x);
  const ys = boxes.map((b) => b!.y);
  const x1 = Math.min(...xs) - 24;
  const y1 = Math.min(...ys) - 24;
  const x2 = Math.max(...boxes.map((b) => b!.x + b!.width)) + 24;
  const y2 = Math.max(...boxes.map((b) => b!.y + b!.height)) + 24;
  await page.keyboard.down('Shift');
  await page.mouse.move(x1, y1);
  await page.mouse.down();
  await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 6 });
  await page.mouse.move(x2, y2, { steps: 6 });
  await shot(page, 'menu-box-select.png', false);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const total = (await agents()).length;
  await until(async () => (await page.locator('.node.picked').count()) === total, `the box to select all ${total} nodes`);
  check(true, `a shift-drag box selects all ${total} nodes`);
  await page.keyboard.press('Escape');
  await until(async () => (await page.locator('.node.picked').count()) === 0, 'selection cleared');
}

async function k(): Promise<void> {
  // batch on "coder 2" and "loner": neither has held messages
  await page.locator('button[aria-label="Fit to screen"]').click();
  await sleep(500);
  await node('coder 2').click({ modifiers: ['Shift'] });
  await sleep(150);
  await node('loner').click({ modifiers: ['Shift'] });
  await until(async () => (await page.locator('.node.picked').count()) === 2, 'two nodes selected');
  const both = [ids['coder 2']!, ids.loner!];
  const rc = async () => {
    await node('loner').click({ button: 'right' });
    await page.locator('.cmenu[data-level="0"]').waitFor();
  };
  await rc();
  await menuItem('Pause all').click();
  await until(async () => (await Promise.all(both.map(get))).every((x) => x.status.paused), 'both to pause');
  await until(async () => (await nodeStatus('loner').textContent()) === 'Paused' && (await nodeStatus('coder 2').textContent()) === 'Paused', 'both nodes to show Paused');
  check(true, 'Pause all: both nodes show Paused');
  await rc();
  await menuItem('Resume all').click();
  await until(async () => (await Promise.all(both.map(get))).every((x) => !x.status.paused), 'both to resume');
  check(true, 'Resume all');

  await rc();
  await openSub('Effort', 1);
  await page.locator('.cmenu .opt:has(.o-name:text-is("high"))').click();
  await until(async () => (await Promise.all(both.map(get))).every((x) => x.config.effort === 'high'), 'effort on both');
  await rc();
  await openSub('Mode', 1);
  await page.locator('.cmenu .opt:has(.o-name:has-text("Ultra-lean"))').click();
  await until(async () => (await Promise.all(both.map(get))).every((x) => x.config.mode === 'ultra'), 'mode on both');
  check(true, 'batch Effort and Mode');

  await rc();
  await pick('Reports to', 'lead');
  await until(async () => (await Promise.all(both.map(get))).every((x) => x.config.reportsTo === ids.lead), 'reports-to on both');
  check(true, 'batch Reports to');

  await rc();
  await menuItem('Change working folder…').click();
  await dialog().waitFor();
  check(((await dialog().locator('h2').textContent()) ?? '').includes('2 agents'), 'the folder dialog is about both agents');
  const target = path.join(tmp, 'shared-batch');
  await dialog().locator('#cwd-input').fill(target);
  await dialog().locator('.d-status.missing').waitFor({ timeout: UI_MS });
  await dialog().locator('button:has-text("Create folder and use")').click();
  await until(async () => (await Promise.all(both.map(get))).every((x) => x.config.cwd === path.normalize(target)), 'folder on both');
  check(fs.existsSync(target), 'batch Change working folder');

  // Message all: both paused first, so the message is held and nothing runs
  await rc();
  await menuItem('Pause all').click();
  await until(async () => (await Promise.all(both.map(get))).every((x) => x.status.paused), 'both paused again');
  await rc();
  await menuItem('Message all…').click();
  await dialog().waitFor();
  await dialog().locator('textarea').fill('Please wrap up and report.');
  await dialog().locator('button:has-text("Send")').click();
  await until(async () => (await Promise.all(both.map(get))).every((x) => x.status.queued === 1), 'the message to be held by both');
  check(true, 'Message all sends to every selected agent (held while paused)');

  await rc();
  await menuItem('Delete…').click();
  await dialog().waitFor();
  const body = (await dialog().textContent()) ?? '';
  check(body.includes('coder 2') && body.includes('loner') && body.includes('archived'), 'the delete confirm lists the names');
  await shot(page, 'menu-delete-batch-confirm.png', false);
  await dialog().locator('button.danger').click();
  await until(async () => (await agents()).every((x) => !both.includes(x.config.id)), 'both agents to be archived');
  await until(async () => (await page.locator('.node').count()) === (await agents()).length, 'both nodes to leave the graph');
  check(true, 'batch Delete archives every selected agent');
  delete ids['coder 2'];
  delete ids.loner;
}

async function l(): Promise<void> {
  // one agent that is not paused (and holds nothing), so Pause all has something to do
  ids.extra = (await create({ name: 'extra', sprite: 'slime' })).config.id;
  await until(async () => (await page.locator('.node').count()) === (await agents()).length, 'the new node');
  await page.locator('button[aria-label="Fit to screen"]').click();
  await sleep(400);
  const emptySpot = { x: 40, y: VIEW.height - 160 };
  await page.mouse.click(emptySpot.x, emptySpot.y, { button: 'right' });
  await page.locator('.cmenu[data-level="0"]').waitFor();
  check((await labels()).join('|') === 'New agent|Select all|Change working folder for all agents…|Pause all|Resume all|Fit view', 'canvas menu items (Resume all shows because some agents are paused)');
  await shot(page, 'menu-canvas.png', false);
  await menuItem('New agent').click();
  await page.locator('.modal[aria-label="New agent"]').waitFor({ timeout: UI_MS });
  check(true, 'New agent opens the form');
  await page.keyboard.press('Escape');
  await page.locator('.modal[aria-label="New agent"]').waitFor({ state: 'detached', timeout: UI_MS });

  await page.mouse.click(emptySpot.x, emptySpot.y, { button: 'right' });
  await menuItem('Select all').click();
  const total = (await agents()).length;
  await until(async () => (await page.locator('.node.picked').count()) === total, 'every node selected');
  check(true, 'Select all');
  await page.keyboard.press('Escape');

  await page.mouse.click(emptySpot.x, emptySpot.y, { button: 'right' });
  await menuItem('Fit view').click();
  check(true, 'Fit view');

  // per-agent folders are cleared when the shared folder changes
  await api('POST', `/api/agents/${ids.coder}/cwd`, { path: tmp });
  check((await get(ids.coder!)).config.cwd === path.normalize(tmp), 'coder has its own folder');
  const shared = path.join(tmp, 'everyone');
  await page.mouse.click(emptySpot.x, emptySpot.y, { button: 'right' });
  await menuItem('Change working folder for all agents…').click();
  await dialog().waitFor();
  await dialog().locator('#cwd-input').fill(shared);
  await dialog().locator('.d-status.missing').waitFor({ timeout: UI_MS });
  await dialog().locator('button:has-text("Continue")').click();
  await dialog().locator('button:has-text("Change for all agents")').waitFor();
  const text = (await dialog().textContent()) ?? '';
  check(text.includes('clears the folder set on') && text.includes(shared), 'the confirm explains the shared folder replaces per-agent folders');
  await shot(page, 'menu-folder-all-confirm.png', false);
  await dialog().locator('button:has-text("Change for all agents")').click();
  await until(async () => ((await api<Settings>('GET', '/api/settings')).workspaceDir === path.normalize(shared)), 'the workspace folder to change');
  check(fs.existsSync(shared), 'the shared folder was created');
  await until(async () => (await agents()).every((x) => x.config.cwd === null), 'every per-agent folder to clear');
  check(true, 'canvas folder-for-all sets workspaceDir and clears every per-agent override');

  await page.mouse.click(emptySpot.x, emptySpot.y, { button: 'right' });
  await menuItem('Pause all').click();
  await until(async () => (await agents()).every((x) => x.status.paused), 'everyone to pause');
  check(true, 'canvas Pause all');
}

async function m(): Promise<void> {
  const boss = await create({ name: 'boss2', role: 'orchestrator' });
  const w = await create({ name: 'w9', reportsTo: boss.config.id });
  ids.boss2 = boss.config.id;
  ids.w9 = w.config.id;
  await until(async () => (await page.locator('.node').count()) === (await agents()).length, 'new nodes on the graph');
  await rightClickNode('boss2');
  await menuItem('Open in new tab').click();
  await tab('boss2').waitFor();
  await openGraph();
  await rightClickNode('boss2');
  await menuItem('Delete…').click();
  await dialog().waitFor();
  const body = (await dialog().textContent()) ?? '';
  check(body.includes('Delete boss2?') && body.includes('chat history is archived'), 'the confirm reads "Delete boss2? Its chat history is archived."');
  await shot(page, 'menu-delete-confirm.png', false);
  await dialog().locator('button:has-text("Cancel")').click();
  check((await agents()).some((x) => x.config.id === ids.boss2), 'Cancel keeps the agent');
  await rightClickNode('boss2');
  await menuItem('Delete…').click();
  await dialog().locator('button.danger').click();
  await until(async () => (await page.locator(`.node[data-agent="${ids.boss2}"]`).count()) === 0, 'the node to leave the graph');
  check((await tab('boss2').count()) === 0, 'its tab is gone');
  check((await agents()).every((x) => x.config.id !== ids.boss2), 'it is gone from the agent list');
  const gone = await fetch(`${API}/api/agents/${ids.boss2}`);
  check(gone.status === 404, 'a deleted agent is archived (404), not served');
  check((await get(ids.w9!)).config.reportsTo === null, 'agents that reported to it now report to nobody');
  // pickers no longer offer it
  await rightClickNode('w9');
  await openSub('Organise', 1);
  await openSub('Reports to', 2);
  check(!(await page.locator('.cmenu[data-level="2"] .copt-label').allTextContents()).includes('boss2'), 'the deleted agent is gone from the Reports to picker');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await shot(page, 'menu-after-delete.png');
}

async function main(): Promise<void> {
  await setup();
  await scenario('a', 'agent menu, submenus, viewport', a);
  await scenario('b', 'keyboard', b);
  await scenario('c', 'open chat / tab, tab menu', c);
  await scenario('d', 'rename', d);
  await scenario('e', 'configure', e);
  await scenario('f', 'organise', f);
  await scenario('g', 'pause, resume, fresh session', g);
  await scenario('h', 'talk, team message, status toast', h);
  await scenario('i', 'duplicate, stop', i);
  await scenario('j', 'multi-select, batch menu', j);
  await scenario('k', 'batch actions', k);
  await scenario('l', 'canvas menu', l);
  await scenario('m', 'delete and archiving', m);

  await session.browser.close();
  console.log('\n=== menu e2e ===');
  for (const r of results) console.log(`${r.error ? 'FAIL' : 'ok  '} ${r.letter}  ${r.title}${r.error ? `\n       ${r.error}` : ''}`);
  // The 409 is the rename clash scenario d provokes on purpose.
  const errors = session.errors.filter((e) => !e.includes('409'));
  if (errors.length > 0) console.log(`\nbrowser errors:\n${errors.join('\n')}`);
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* agent processes may still hold their working folder open on Windows */
  }
  process.exit(results.some((r) => r.error) ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
