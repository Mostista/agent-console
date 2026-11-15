/**
 * Global Settings tab, desktop notifications and the Timeline tab, against a MOCKED server (no real agents, nothing on 4318 is touched):
 *
 *   CONSOLE_WEB_PORT=5914 CONSOLE_PORT=4914 npx vite --config web/vite.config.ts web      (vite only; nothing listens on 4914)
 *   CONSOLE_WEB_PORT=5914 npx tsx web/e2e/settings.ts
 *
 * Every /api call is answered here and the websocket is driven from here, so the script can push inbox items, usage, timeline events.
 * The browser's Notification, AudioContext, document.hidden and document.hasFocus are replaced by recorders (see INIT).
 * Screenshots: docs/screens/p4-settings-*.png and p4-timeline-*.png
 */
import type { AgentSummary, InboxItem, NotificationSettings, ServerMessage, Settings, TimelineEvent, UsageSummary } from '@console/shared';
import { DEFAULT_NOTIFICATIONS } from '@console/shared';
import type { BrowserContext, Page, WebSocketRoute } from 'playwright-core';
import { check, log, openBrowser, shot, sleep } from './lib';

const WEB_PORT = Number(process.env.CONSOLE_WEB_PORT ?? 5914);
if (WEB_PORT === 5173) throw new Error('settings e2e must not run on the dev web port 5173');
const WEB = `http://127.0.0.1:${WEB_PORT}`;
const now = () => new Date().toISOString();

const agent = (id: string, name: string, sprite: string, over: Partial<AgentSummary['status']> = {}, reportsTo: string | null = null): AgentSummary => ({
  config: { id, name, role: 'worker', customRole: null, model: 'claude-haiku-5-5', effort: 'medium', fallbackModel: null, fastMode: false, mode: 'lean', handoffThreshold: 150000, reportsTo, sprite, cwd: null, systemPrompt: '' },
  status: { agentId: id, state: 'waiting', generation: 1, sessionId: null, contextTokens: 1200, contextWindow: 200000, handoffThreshold: 150000, tokensUsedTotal: 5000, tokensThisGen: 5000, costUsd: 0, fastMode: null, queued: 0, paused: false, board: null, error: null, updatedAt: now(), ...over },
});

const usage = (five: number, seven = 0.2): UsageSummary => ({
  pastHourTokens: 0,
  windows: { fiveHour: { utilization: five, resetsAt: new Date(Date.now() + 3 * 3600_000).toISOString() }, sevenDay: { utilization: seven, resetsAt: new Date(Date.now() + 3 * 86400_000).toISOString() }, updatedAt: now() },
  perAgent: [],
  cutoff: null,
});

interface Mock {
  settings: Settings;
  agents: AgentSummary[];
  inbox: InboxItem[];
  timeline: Record<string, TimelineEvent[]>;
  usage: UsageSummary;
  patches: unknown[];
  failPatch: boolean;
  timelineFail: boolean;
  sockets: WebSocketRoute[];
}

function newMock(): Mock {
  return {
    settings: { permissionMode: 'manual', messagePolicy: 'anyone', workspaceDir: 'C:\\Users\\me\\agent-workspace\\a-rather-long-folder-name\\for-the-team', maxConcurrentAgents: 4, weeklyCutoff: 0.96, teamActions: true, autoRevive: true, rosterReminders: true, orchestratorTools: 'coordinator', workerCacheTtl: '5m', workerMaxTurns: 0, tokenTools: { caveman: false, rtk: false }, tokenToolsStatus: { rtk: 'missing' }, orchestratorCacheTtl: '1h', orchestratorEffort: 'low', orchestratorAdvisor: 'off', boardAuto: true, textFirstChecks: true, briefLimit: 0, briefSchema: true, gate: 'report', gateCommand: '', ownership: 'block', reviewWorkers: false, testWriter: false, stallRule: true, claimGuard: true, teamShapes: false, orchestratorModel: 'claude-sonnet-5-5', finishWaits: true, reviewerRuns: true, evaluator: 'off', advisorPrompt: false, workerEffort: 'default', scalingRules: false, workerCap: 0, redFirstCheck: false, doneEvidence: false, finishNudge: true, workerWriteHint: false, workerCheckHint: false, briefReports: false, verifyOnce: false, lateRetire: false, reportBatch: false, briefAttach: false, leanTeam: false, longBashFix: false, workerLeanCode: false, repoDigest: 'off', workerModel: 'auto', },
    agents: [agent('a1', 'Ada', 'wizard'), agent('a2', 'Bo', 'knight', {}, 'a1'), agent('a3', 'Cy', 'sage', {}, 'a1')],
    inbox: [],
    timeline: {},
    usage: usage(0.3),
    patches: [],
    failPatch: false,
    timelineFail: false,
    sockets: [],
  };
}

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function wire(page: Page, m: Mock): Promise<void> {
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    if (p === '/api/session') return route.fulfill(json({ secret: 'test' }));
    if (p === '/api/agents') return route.fulfill(json(m.agents));
    if (p === '/api/settings') {
      if (req.method() === 'PATCH') {
        const patch = JSON.parse(req.postData() ?? '{}') as Partial<Settings>;
        m.patches.push(patch);
        if (req.headers()['x-console-secret'] !== 'test') return route.fulfill(json({ error: { code: 'bad_secret', message: 'bad secret' } }, 401));
        if (m.failPatch) return route.fulfill(json({ error: { code: 'x', message: 'disk full' } }, 500));
        m.settings = { ...m.settings, ...patch };
      }
      return route.fulfill(json(m.settings));
    }
    if (p === '/api/usage') return route.fulfill(json(m.usage));
    if (p === '/api/inbox') return route.fulfill(json(m.inbox));
    const tl = /^\/api\/agents\/([^/]+)\/timeline$/.exec(p);
    if (tl) {
      if (m.timelineFail) return route.fulfill(json({ error: { code: 'x', message: 'nope' } }, 500));
      const limit = Number(url.searchParams.get('limit') ?? 200);
      return route.fulfill(json({ events: (m.timeline[tl[1]!] ?? []).slice(0, limit) }));
    }
    if (/\/transcript$/.test(p)) return route.fulfill(json({ items: [], lastSeq: 0 }));
    return route.fulfill({ status: 404, body: '{}' });
  });
  await page.routeWebSocket(/\/ws/, (ws) => {
    m.sockets.push(ws);
    ws.send(JSON.stringify({ type: 'hello', serverTime: now(), version: 'test' }));
  });
}

const send = (m: Mock, msg: ServerMessage) => {
  for (const s of m.sockets) s.send(JSON.stringify(msg));
};

/** Replaces the browser pieces notifications depend on with recorders the script can read and steer. */
const INIT = `
(() => {
  window.__notes = [];
  window.__vis = { hidden: false, focused: true };
  class FakeNotification {
    constructor(title, opts) { this.title = title; this.body = opts && opts.body; this.tag = opts && opts.tag; this.silent = opts && opts.silent; window.__notes.push(this); }
    close() { this.closed = true; }
  }
  Object.defineProperty(FakeNotification, 'permission', { value: sessionStorage.getItem('__perm') || 'default', writable: true, configurable: true });
  FakeNotification.requestPermission = async () => { const a = sessionStorage.getItem('__permAnswer') || 'granted'; FakeNotification.permission = a; sessionStorage.setItem('__perm', a); return a; };
  window.Notification = FakeNotification;
  Object.defineProperty(document, 'hidden', { get: () => window.__vis.hidden, configurable: true });
  document.hasFocus = () => window.__vis.focused;
  window.__osc = 0;
  const AC = window.AudioContext;
  window.AudioContext = class extends AC { createOscillator() { window.__osc++; return super.createOscillator(); } };
})();
`;

const notes = (page: Page) => page.evaluate(() => (window as unknown as { __notes: { title: string; body: string; tag: string; silent: boolean }[] }).__notes.map((n) => ({ title: n.title, body: n.body, tag: n.tag, silent: n.silent })));
const chimes = async (page: Page) => (await page.evaluate(() => (window as unknown as { __osc: number }).__osc)) / 2;
const setVis = (page: Page, hidden: boolean, focused: boolean) => page.evaluate(([h, f]) => ((window as unknown as { __vis: object }).__vis = { hidden: h, focused: f }), [hidden, focused] as const);
const clearNotes = (page: Page) => page.evaluate(() => ((window as unknown as { __notes: unknown[] }).__notes.length = 0));
const setPerm = (page: Page, perm: 'default' | 'granted' | 'denied') => page.evaluate((p) => ((Notification as unknown as { permission: string }).permission = p), perm);

const item = (id: string, agentId: string, over: Partial<InboxItem> = {}): InboxItem => ({
  id, agentId, kind: 'approval', title: 'Bash', detail: 'mkdir -p data', tool: 'Bash', status: 'pending', comment: null, createdAt: now(), resolvedAt: null, blocking: true, agentSays: 'Create the data folder', longInput: false, deliveryFailed: false, ...over,
} as InboxItem);

let evSeq = 0;
const tlEvent = (agentId: string, kind: TimelineEvent['kind'], text: string, ago = 0, extra: Partial<TimelineEvent> = {}): TimelineEvent => ({ id: `e${++evSeq}`, agentId, at: new Date(Date.now() - ago * 1000).toISOString(), kind, text, ...extra });

async function open(ctx: BrowserContext, page: Page, m: Mock, opts: { width?: number; height?: number } = {}): Promise<void> {
  await page.setViewportSize({ width: opts.width ?? 1440, height: opts.height ?? 900 });
  await page.goto(WEB);
  await page.waitForSelector('.node', { timeout: 20_000 });
  void ctx;
  void m;
}

async function until(fn: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 30; i++) {
    if (fn()) break;
    await sleep(100);
  }
  check(fn(), what);
}

const notesCount = async (page: Page) => (await notes(page)).length;

async function main(): Promise<void> {
  const { browser, ctx, page, errors } = await openBrowser();
  const m = newMock();
  try {
    await ctx.addInitScript(INIT);
    await wire(page, m);
    await open(ctx, page, m);

    // =====================================================================
    // 1. Settings tab: open, close, reload
    // =====================================================================
    const sliders = page.getByRole('button', { name: 'Settings', exact: true });
    check((await sliders.getAttribute('aria-pressed')) === 'false', 'sliders icon is not pressed at first');
    await sliders.click();
    await page.waitForSelector('.gs');
    check((await page.locator('[data-page=settings][aria-selected=true]').count()) === 1, 'a Settings tab opens in the tab strip and is active');
    check((await sliders.getAttribute('aria-pressed')) === 'true', 'sliders icon shows pressed while the tab is open');
    const sections = await page.locator('.gs-sec-h h2').allTextContents();
    check(sections.join('|') === 'Notifications|Agents|Permissions', `sections: ${sections.join(', ')}`);
    await sliders.click();
    check((await page.locator('[data-page=settings]').count()) === 1, 'clicking the icon again does not open a second tab');
    await shot(page, 'p4-settings-desktop.png');

    await page.reload();
    await page.waitForSelector('.gs');
    check((await page.locator('[data-page=settings][aria-selected=true]').count()) === 1, 'the Settings tab is remembered across a reload (and active)');
    await page.getByRole('button', { name: 'Close Settings' }).click();
    check((await page.locator('[data-page=settings]').count()) === 0 && (await page.locator('.node').count()) > 0, 'closing it returns to the Graph');
    await page.reload();
    await page.waitForSelector('.node');
    check((await page.locator('[data-page=settings]').count()) === 0, 'closed stays closed after a reload');
    // middle click closes, Ctrl+2 switches
    await sliders.click();
    await page.waitForSelector('.gs');
    await page.keyboard.press('Control+1');
    await page.waitForSelector('.node');
    await page.keyboard.press('Control+2');
    await page.waitForSelector('.gs');
    check(true, 'Ctrl+1 / Ctrl+2 switch between Graph and Settings');
    await page.locator('[data-page=settings]').click({ button: 'middle' });
    check((await page.locator('[data-page=settings]').count()) === 0, 'middle click closes the tab');
    await sliders.click();
    await page.waitForSelector('.gs');

    // =====================================================================
    // 2. Agents + Permissions sections
    // =====================================================================
    const policy = page.locator('[role=radiogroup][aria-label="Agents can message"]');
    check((await policy.locator('[aria-checked=true]').textContent()) === 'Anyone', 'messaging rule shows Anyone');
    await policy.getByRole('radio', { name: 'Their team' }).click();
    await page.waitForFunction(() => document.querySelector('[role=radiogroup][aria-label="Agents can message"] [aria-checked=true]')?.textContent === 'Their team');
    await until(() => m.settings.messagePolicy === 'team', 'messaging rule is saved to the server');
    check(/orchestrator and the others/.test((await page.locator('.gs-row', { has: policy }).locator('.gs-hint').textContent()) ?? ''), 'hint follows the choice');
    await policy.getByRole('radio', { name: 'Anyone' }).click();

    const max = page.locator('#gs-max');
    check((await max.inputValue()) === '4', 'max concurrent shows 4');
    await max.fill('99');
    await max.blur();
    await page.waitForFunction(() => (document.querySelector('#gs-max') as HTMLInputElement).value === '32');
    await until(() => m.settings.maxConcurrentAgents === 32, 'max concurrent clamps to 32 and saves');
    await max.fill('0');
    await max.press('Enter');
    await until(() => m.settings.maxConcurrentAgents === 1, 'max concurrent clamps to 1 on Enter');
    await max.fill('');
    await max.blur();
    check((await max.inputValue()) === '1', 'an empty field goes back to the saved value');
    await max.fill('4');
    await max.blur();

    const path = page.locator('.gs-path');
    check((await path.textContent())!.includes('for-the-team'), 'workspace folder is shown');
    await page.getByRole('button', { name: 'Change…' }).click();
    await page.waitForSelector('text=Working folder for all agents');
    check(true, 'Change… opens the existing folder dialog');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    const perm = page.locator('[role=radiogroup][aria-label="Permissions"]');
    check((await perm.locator('[aria-checked=true] .gs-label').textContent()) === 'Default', 'permission mode shows Default');
    check((await perm.locator('.gs-hint').count()) === 4, 'every mode has its one-line explanation');
    await perm.getByRole('radio', { name: /Accept edits/ }).click();
    await page.waitForTimeout(200);
    await until(() => m.settings.permissionMode === 'acceptEdits', 'permission mode saved');
    check((await page.locator('.tabbar-right [role=radio][aria-checked=true]').textContent()) === 'Accept edits', 'the top-bar switch follows');
    await page.locator('.tabbar-right').getByRole('radio', { name: 'Plan' }).click();
    await page.waitForTimeout(200);
    check((await perm.locator('[aria-checked=true] .gs-label').textContent()) === 'Plan', 'and the page follows the top-bar switch');
    await perm.getByRole('radio', { name: /Default/ }).click();
    await page.waitForTimeout(200);

    // per-agent Settings no longer has the app-wide control
    await page.evaluate(() => (location.hash = '#agent=a1'));
    await page.getByRole('button', { name: 'Close Settings' }).click();
    await page.waitForSelector('.panel.open');
    await page.getByRole('tab', { name: 'Settings', exact: true }).last().click();
    await page.waitForSelector('.settings');
    check((await page.locator('[role=radiogroup][aria-label="Agents can message"]').count()) === 0, 'the agent Settings tab no longer has "Agents can message"');
    await page.keyboard.press('Escape');
    await sliders.click();
    await page.waitForSelector('.gs');

    // =====================================================================
    // 3. Notification settings: defaults, toggles, save, failure rollback
    // =====================================================================
    const sw = (label: string) => page.getByRole('switch', { name: label });
    check((await sw('An agent is waiting on you: notify').getAttribute('aria-checked')) === 'true', 'defaults: waiting on');
    check((await sw('An agent is waiting on you: sound').getAttribute('aria-checked')) === 'true', 'defaults: waiting sound on');
    check((await sw('An agent finished: notify').getAttribute('aria-checked')) === 'true', 'defaults: finished on');
    check((await sw('An agent finished: sound').getAttribute('aria-checked')) === 'false', 'defaults: finished sound off');
    check((await sw('Any new request: notify').getAttribute('aria-checked')) === 'false', 'defaults: any request off');
    check((await sw('Errors and limits: notify').getAttribute('aria-checked')) === 'false', 'defaults: errors off');
    check((await sw('Milestones: notify').getAttribute('aria-checked')) === 'false', 'defaults: milestones off');
    check(await sw('Any new request: sound').isDisabled(), 'sound toggle is disabled while its event is off');
    check((await page.locator('input[aria-label^="Notify after every"]').inputValue()) === '5', 'milestones default to every 5');
    check((await page.locator('input[aria-label^="Notify after every"]').isDisabled()), 'the every field is disabled while milestones are off');
    check((await page.locator('[role=radiogroup][aria-label="When to notify"] [aria-checked=true]').textContent()) === "Only when I'm away", 'default When = away');
    await shot(page, 'p4-settings-notifications-default.png');

    await sw('Any new request: notify').click();
    await page.waitForFunction(() => document.querySelector('.save-state')?.textContent === 'saved');
    let saved = m.settings.notifications as NotificationSettings;
    check(saved.anyRequest.enabled === true && saved.waiting.enabled === true, 'toggling saves the whole block via PATCH /api/settings {notifications}');
    check(!(await sw('Any new request: sound').isDisabled()), 'sound toggle enables once the event is on');
    const oscBefore = await chimes(page);
    await sw('Any new request: sound').click();
    check((await chimes(page)) === oscBefore + 1, 'turning a sound on plays a preview chime');
    const oscMid = await chimes(page);
    await sw('Any new request: sound').click();
    check((await chimes(page)) === oscMid, 'turning it off is silent');
    await sw('Milestones: notify').click();
    const every = page.locator('input[aria-label^="Notify after every"]');
    await every.fill('250');
    await every.blur();
    await page.waitForFunction(() => (document.querySelector('input[aria-label^="Notify after every"]') as HTMLInputElement).value === '100');
    await page.waitForTimeout(300);
    await until(() => (m.settings.notifications as NotificationSettings).milestones.every === 100, 'every clamps to 100');
    await every.fill('0');
    await every.press('Enter');
    await page.waitForTimeout(300);
    await until(() => (m.settings.notifications as NotificationSettings).milestones.every === 1, 'every clamps to 1');
    check((await page.locator('.gs-every').textContent())!.trim().endsWith('milestone'), 'singular "milestone" at 1');
    await every.fill('3');
    await every.blur();
    await page.getByRole('radio', { name: 'Per agent' }).click();
    await page.getByRole('radio', { name: 'Always' }).click();
    await page.waitForTimeout(300);
    saved = m.settings.notifications as NotificationSettings;
    check(saved.milestones.every === 3 && saved.milestones.scope === 'agent' && saved.when === 'always', 'every, scope and When save');
    await shot(page, 'p4-settings-notifications-set.png');

    // failure rolls back and tells the user
    m.failPatch = true;
    await sw('An agent finished: sound').click();
    await page.waitForFunction(() => document.querySelector('.save-state')?.textContent === 'not saved');
    check((await sw('An agent finished: sound').getAttribute('aria-checked')) === 'false', 'a failed save rolls the toggle back');
    check(/Could not save notification settings: disk full/.test((await page.locator('.toast').textContent()) ?? ''), 'and a toast says why');
    m.failPatch = false;

    // reload: saved values come back
    await page.reload();
    await page.waitForSelector('.gs');
    check((await sw('Any new request: notify').getAttribute('aria-checked')) === 'true' && (await page.locator('input[aria-label^="Notify after every"]').inputValue()) === '3', 'saved notification settings come back after a reload');

    // =====================================================================
    // 4. Permission states
    // =====================================================================
    const banner = page.locator('.gs-perm');
    check(/Allow desktop notifications/.test((await banner.textContent()) ?? ''), 'default: "Allow desktop notifications" button is shown');
    check((await notesCount(page)) === 0, 'nothing prompted on page load');
    await shot(page, 'p4-settings-permission-default.png');
    await banner.getByRole('button', { name: 'Allow desktop notifications' }).click();
    await page.waitForSelector('.gs-perm.ok');
    check(/allowed in this browser/.test((await banner.textContent()) ?? ''), 'after Allow: banner says allowed');
    await banner.getByRole('button', { name: 'Send a test' }).click();
    check((await notes(page)).some((n) => n.body === 'Notifications are working.'), 'Send a test shows a notification');
    await shot(page, 'p4-settings-permission-granted.png');
    await clearNotes(page);
    await setPerm(page, 'denied');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForSelector('.gs-perm.warn');
    check(/blocked/.test((await banner.textContent()) ?? '') && /Allow/.test((await banner.textContent()) ?? ''), 'denied: explains how to re-enable');
    check((await banner.getByRole('button').count()) === 0, 'denied: no dead button');
    await shot(page, 'p4-settings-permission-denied.png');
    await setPerm(page, 'granted');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForSelector('.gs-perm.ok');
    await clearNotes(page);

    // =====================================================================
    // 5. Triggers
    // =====================================================================
    await page.getByRole('button', { name: 'Close Settings' }).click();
    await page.waitForSelector('.node');
    // reset to the documented defaults, When = away
    m.settings.notifications = { ...DEFAULT_NOTIFICATIONS, errors: { enabled: true, sound: false }, anyRequest: { enabled: true, sound: false }, milestones: { enabled: true, sound: false, every: 2, scope: 'team' } };
    await page.reload();
    await page.waitForSelector('.node');
    await clearNotes(page);

    // while looking at the console + When = away: silent (and no chime)
    send(m, { type: 'inbox.updated', item: item('w1', 'a1') });
    await sleep(300);
    check((await notesCount(page)) === 0 && (await chimes(page)) === 0, 'in view + away-only: no notification and no sound');

    // away (hidden)
    await setVis(page, true, true);
    send(m, { type: 'inbox.updated', item: item('w2', 'a2', { agentSays: 'Run the build' }) });
    await sleep(300);
    let got = await notes(page);
    check(got.length === 1 && got[0]!.title === 'Bo is waiting on you' && got[0]!.body === 'Run the build', `hidden tab: "waiting" notification (${JSON.stringify(got)})`);
    check(got[0]!.silent === true, 'system sound is silenced (the console plays its own chime)');
    check((await chimes(page)) === 1, 'waiting has sound on: one chime');
    // a replay of the same item (reconnect) does not notify again
    send(m, { type: 'inbox.updated', item: item('w2', 'a2', { agentSays: 'Run the build' }) });
    await sleep(200);
    check((await notesCount(page)) === 1, 'the same item replayed does not notify twice');
    // away via focus loss
    await setVis(page, false, false);
    send(m, { type: 'inbox.updated', item: item('r1', 'a3', { kind: 'question', blocking: false, title: 'Tabs or spaces?', agentSays: null }) });
    await sleep(300);
    got = await notes(page);
    check(got.length === 2 && got[1]!.title === 'Cy asks' && got[1]!.body === 'Tabs or spaces?', 'unfocused window: "any request" notification');
    check((await chimes(page)) === 1, 'any request has sound off: no extra chime');

    // finished
    send(m, { type: 'agent.updated', agent: { ...m.agents[1]!, status: { ...m.agents[1]!.status, updatedAt: now() }, finished: { at: now(), durationMs: 60000, tokens: 1000, report: { outcome: 'Wrote the migration and ran it against staging. All 14 tests pass and the rollback script is in place for the morning.', workedWith: [], decisions: [], source: 'agent' } } } });
    await sleep(300);
    got = await notes(page);
    check(got.length === 3 && got[2]!.title === 'Bo finished' && got[2]!.body.length <= 121 && got[2]!.body.startsWith('Wrote the migration'), `finished: outcome in the body, clipped (${got[2]?.body})`);

    // error
    send(m, { type: 'agent.updated', agent: { ...m.agents[2]!, status: { ...m.agents[2]!.status, state: 'error', error: 'claude exited with code 1\nat spawn', updatedAt: now() } } });
    await sleep(300);
    got = await notes(page);
    check(got.length === 4 && got[3]!.title === 'Cy hit an error' && got[3]!.body === 'claude exited with code 1', 'error: agent crashed');
    send(m, { type: 'agent.updated', agent: { ...m.agents[2]!, status: { ...m.agents[2]!.status, state: 'error', error: 'claude exited with code 1\nat spawn', updatedAt: now() } } });
    await sleep(200);
    check((await notesCount(page)) === 4, 'a repeated update while still in error does not notify again');

    // limits
    send(m, { type: 'usage.updated', usage: usage(0.5, 0.5) });
    send(m, { type: 'usage.updated', usage: usage(0.93, 0.5) });
    await sleep(300);
    got = await notes(page);
    check(got.length === 5 && got[4]!.title === 'Close to your Max plan limit' && /93% of the 5-hour limit/.test(got[4]!.body), 'limit: 5-hour window crossed 90%');
    send(m, { type: 'usage.updated', usage: usage(0.95, 0.5) });
    await sleep(200);
    check((await notesCount(page)) === 5, 'only once per window');

    // milestones (every 2, team-wide)
    send(m, { type: 'timeline.appended', event: tlEvent('a1', 'milestone', 'Reached milestone 1 of 4: Draft') });
    await sleep(150);
    check((await notesCount(page)) === 5, 'milestone 1 of 2: nothing yet');
    send(m, { type: 'timeline.appended', event: tlEvent('a2', 'milestone', 'Reached milestone 1 of 3: Scrape') });
    await sleep(300);
    got = await notes(page);
    check(got.length === 6 && got[5]!.title === '2 more milestones reached' && got[5]!.body.startsWith('Bo:'), `milestones: every 2 team-wide (${got[5]?.title})`);

    // When = always while in view
    await setVis(page, false, true);
    await clearNotes(page);
    m.settings.notifications = { ...(m.settings.notifications as NotificationSettings), when: 'always' };
    await page.reload();
    await page.waitForSelector('.node');
    await clearNotes(page);
    send(m, { type: 'inbox.updated', item: item('w3', 'a1', { agentSays: 'Delete the tmp dir' }) });
    await sleep(300);
    check((await notesCount(page)) === 1, 'When = always: notifies even while the console is in view');

    // sounds off: no chime
    m.settings.notifications = { ...(m.settings.notifications as NotificationSettings), waiting: { enabled: true, sound: false } };
    await page.reload();
    await page.waitForSelector('.node');
    const c0 = await chimes(page);
    send(m, { type: 'inbox.updated', item: item('w4', 'a1') });
    await sleep(300);
    check((await chimes(page)) === c0, 'sound off: no chime');

    // events that were already there at page load stay quiet
    m.inbox = [item('old1', 'a1', { createdAt: new Date(Date.now() - 600_000).toISOString() })];
    m.agents = [agent('a1', 'Ada', 'wizard', { state: 'error', error: 'boom' }), agent('a2', 'Bo', 'knight'), agent('a3', 'Cy', 'sage')];
    m.agents[1] = { ...m.agents[1]!, finished: { at: new Date(Date.now() - 600_000).toISOString(), durationMs: 1, tokens: 1, report: { outcome: 'x', workedWith: [], decisions: [], source: 'agent' } } };
    await page.reload();
    await page.waitForSelector('.node');
    await sleep(500);
    check((await notesCount(page)) === 0, 'page load: old pending items, finished agents and errors do not notify');
    send(m, { type: 'inbox.updated', item: item('old1', 'a1', { createdAt: new Date(Date.now() - 600_000).toISOString() }) });
    await sleep(200);
    check((await notesCount(page)) === 0, 'and replaying them over the websocket stays quiet too');

    // click opens the relevant place
    m.agents = [agent('a1', 'Ada', 'wizard'), agent('a2', 'Bo', 'knight', {}, 'a1'), agent('a3', 'Cy', 'sage', {}, 'a1')];
    await page.reload();
    await page.waitForSelector('.node');
    await setVis(page, true, true);
    send(m, { type: 'agent.updated', agent: { ...m.agents[2]!, status: { ...m.agents[2]!.status, updatedAt: now() }, finished: { at: now(), durationMs: 1, tokens: 1, report: { outcome: 'Done.', workedWith: [], decisions: [], source: 'agent' } } } });
    await sleep(300);
    await page.evaluate(() => (window as unknown as { __notes: { onclick: () => void }[] }).__notes[0]!.onclick());
    await page.waitForSelector('.panel.open');
    check((await page.locator('.panel.open .p-name').textContent()) === 'Cy', 'clicking a "finished" notification opens that agent\'s panel');
    await page.evaluate(() => (location.hash = ''));
    await page.waitForTimeout(300);
    send(m, { type: 'inbox.updated', item: item('w9', 'a2') });
    await sleep(300);
    await page.evaluate(() => (window as unknown as { __notes: { onclick: () => void }[] }).__notes.at(-1)!.onclick());
    await page.waitForSelector('.inbox.hl', { timeout: 2000 });
    check(true, 'clicking a request notification brings the inbox forward');
    await setVis(page, false, true);

    // =====================================================================
    // 6. Timeline
    // =====================================================================
    const openTimeline = async (id: string, width = 520) => {
      await page.evaluate((w) => localStorage.setItem('console.layout.v1', JSON.stringify({ panelW: w, topH: 80 })), width);
      await page.goto(`${WEB}/#agent=${id}`);
      await page.reload();
      await page.waitForSelector('.panel.open');
      await page.getByRole('tab', { name: 'Timeline' }).click();
      await page.waitForSelector('.tl-chips');
      await page.waitForFunction(() => !document.querySelector('.tl-empty')?.textContent?.startsWith('Loading'));
    };
    const tabs = await (async () => {
      await page.goto(`${WEB}/#agent=a1`);
      await page.waitForSelector('.panel.open');
      return page.locator('.p-tabs [role=tab]').allTextContents();
    })();
    check(tabs.join('|').replace(/\d+/g, '') === 'Chat|Requests|Milestones|Timeline|Settings', `panel tabs: ${tabs.join(', ')}`);

    // 0 events
    m.timeline = {};
    await openTimeline('a1');
    check((await page.locator('.tl-empty').textContent()) === 'No events yet.', 'empty timeline: one line');
    check((await page.locator('.tl-ev').count()) === 0, 'no rows when empty');
    await shot(page, 'p4-timeline-empty.png');

    // 5 events
    m.timeline.a1 = [
      tlEvent('a1', 'milestone', 'Reached milestone 2 of 5: Draft intro', 30),
      tlEvent('a1', 'message_sent', 'Messaged Bo', 90, { otherAgentId: 'a2' }),
      tlEvent('a1', 'request', 'Asked you: Tabs or spaces?', 400),
      tlEvent('a1', 'error', 'Crashed: claude exited with code 1', 3000),
      tlEvent('a1', 'started', 'Started', 7200),
    ];
    await openTimeline('a1');
    check((await page.locator('.tl-ev').count()) === 5, 'five events listed');
    const firstRow = (await page.locator('.tl-ev .tl-text').allTextContents())[0];
    check(firstRow === 'Reached milestone 2 of 5: Draft intro', 'newest first');
    check((await page.locator('.tl-ev time').first().textContent()) === 'just now', 'relative time on the right');
    check(((await page.locator('.tl-ev time').first().getAttribute('title')) ?? '').length > 5, 'absolute time on hover');
    await shot(page, 'p4-timeline-5.png');

    // live append
    const live = tlEvent('a1', 'message_received', 'Bo messaged you', 0, { otherAgentId: 'a2' });
    m.timeline.a1!.unshift(live);
    send(m, { type: 'timeline.appended', event: live });
    await page.waitForFunction(() => document.querySelectorAll('.tl-ev').length === 6);
    check((await page.locator('.tl-ev .tl-text').first().textContent()) === 'Bo messaged you', 'live event is added at the top');
    send(m, { type: 'timeline.appended', event: tlEvent('a2', 'milestone', 'not for this agent') });
    await sleep(200);
    check((await page.locator('.tl-ev').count()) === 6, 'another agent\'s event is not shown');

    // message link opens the other agent's chat
    check((await page.locator('.tl-ev .tl-link').count()) === 2, 'both message events link the other agent');
    await page.locator('.tl-ev .tl-link').first().click();
    await page.waitForSelector('[data-agent="a2"].active');
    check(true, 'clicking the agent name opens its chat tab');
    await page.getByRole('button', { name: 'Close Bo' }).click();

    // filters
    await openTimeline('a1');
    const chipsList = await page.locator('.tl-chip').allTextContents();
    check(chipsList.join('|') === 'All|Milestones|Messages|Requests|Lifecycle|Errors', 'filter chips');
    const counts: Record<string, number> = { Milestones: 1, Messages: 2, Requests: 1, Lifecycle: 1, Errors: 1, All: 6 };
    for (const [label, n] of Object.entries(counts)) {
      await page.getByRole('button', { name: label, exact: true }).click();
      check((await page.locator('.tl-ev').count()) === n, `filter ${label}: ${n}`);
    }
    await page.getByRole('button', { name: 'Errors', exact: true }).click();
    await shot(page, 'p4-timeline-filter-errors.png');
    m.timeline.a2 = [tlEvent('a2', 'started', 'Started', 100)];
    await openTimeline('a2');
    await page.getByRole('button', { name: 'Errors', exact: true }).click();
    check((await page.locator('.tl-empty').textContent()) === 'Nothing under Errors.', 'a filter with no matches says so in one line');

    // 200 events + scroll
    m.timeline.a3 = Array.from({ length: 200 }, (_, i) => tlEvent('a3', (['milestone', 'message_sent', 'request', 'started', 'message_received'] as const)[i % 5]!, `Event number ${200 - i} with a moderately long description to wrap the line when the panel is narrow`, i * 60, i % 5 === 1 || i % 5 === 4 ? { otherAgentId: 'a2' } : {}));
    await openTimeline('a3', 360);
    check((await page.locator('.tl-ev').count()) === 200, '200 events render');
    await shot(page, 'p4-timeline-200-narrow.png');
    const overflow = await page.locator('.pane').last().evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    check(!overflow, 'no horizontal overflow at 360px');
    // live event while scrolled down keeps the reading position
    await page.locator('.pane').last().evaluate((el) => (el.scrollTop = 1500));
    await sleep(100);
    const before = await page.locator('.pane').last().evaluate((el) => el.scrollTop);
    const anchor = await page.locator('.tl-ev').nth(30).boundingBox();
    send(m, { type: 'timeline.appended', event: tlEvent('a3', 'finished', 'Finished: all done') });
    await page.waitForFunction(() => document.querySelectorAll('.tl-ev').length === 201);
    await sleep(100);
    const anchor2 = await page.locator('.tl-ev', { hasText: 'Event number 170' }).first().boundingBox();
    void before;
    log(`anchor row moved ${(anchor2 && anchor ? anchor2.y - anchor.y : NaN).toFixed(1)}px after a live append while scrolled`);
    await openTimeline('a3', 900);
    await shot(page, 'p4-timeline-200-wide.png');

    // server errors
    m.timelineFail = true;
    await openTimeline('a1');
    check(/Could not load the timeline/.test((await page.locator('.tl-empty').textContent()) ?? ''), 'a failed load says so, with a retry');
    m.timelineFail = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.waitForSelector('.tl-ev');
    check(true, 'Try again loads it');

    // the app has a 1280px minimum width (app.css), so that is the narrowest window; the column must fit there and in a short window
    await page.setViewportSize({ width: 1280, height: 640 });
    await page.goto(`${WEB}/#`);
    await page.waitForSelector('.tabbar');
    await sliders.click();
    await page.waitForSelector('.gs');
    await page.waitForTimeout(300);
    const poking = await page.evaluate(() => {
      const bad: string[] = [];
      document.querySelectorAll('.gs-card *').forEach((el) => {
        const card = el.closest('.gs-card')!.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.right > card.right + 1 || r.left < card.left - 1)) bad.push(`${el.className || el.tagName}`);
      });
      return [...new Set(bad)].slice(0, 6);
    });
    check(poking.length === 0, `nothing pokes out of its card at 1280x640 ${poking.join(',')}`);
    await shot(page, 'p4-settings-short.png');
    await page.locator('.gs-scroll').evaluate((el) => (el.scrollTop = el.scrollHeight));
    check((await page.locator('.gs-radio').last().isVisible()), 'the page scrolls to its last row in a short window');
    await shot(page, 'p4-settings-short-bottom.png');

    const real = errors.filter((e) => !e.includes('403') && !e.includes('Failed to load resource'));
    check(real.length === 0, `no console errors ${real.join(' | ')}`);
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
