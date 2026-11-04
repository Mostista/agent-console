/**
 * Phase 3 end-to-end run against a running test server (never the dev ports 4318 / 5173).
 *
 *   CONSOLE_PORT=4418 CONSOLE_WEB_PORT=5273 npx tsx web/e2e/phase3.ts
 *
 * Creates an orchestrator and a worker (both claude-haiku-5-5, the worker reports to the orchestrator) and runs five
 * scenarios. Each one is screenshotted to docs/screens/phase3-e2e-<letter>.png, pass or fail.
 *   a  milestones: the worker's graph node shows a bar with one filled segment
 *   b  suggestion: an orchestrator card, commented and accepted, moves to History; the orchestrator gets the [console] answer
 *   c  agent message: "message from <worker>" in the orchestrator's chat, and a console.message tool card in the worker's chat
 *   d  worker request: routed to the orchestrator, no card for it in the user inbox
 *   e  permission prompt in manual mode: a blocking card waits, is denied, and the worker reports the denial
 *
 * (e) uses `touch`, not a read-only command such as `node -v`: Claude Code runs read-only commands without asking in manual mode, so only a mutating command raises a permission prompt.
 *
 * Live claude runs: about 8 turns. The agents are left on the test server afterwards (there is no delete route).
 *
 * Assumptions about the API and the DOM. Fix them here first when a run fails:
 *  - POST /api/agents takes { name, role, model, reportsTo } and answers 201 with an AgentSummary.
 *  - POST /api/agents/:id/messages takes { text }.
 *  - GET /api/agents/:id/transcript?after=<seq> answers { items, lastSeq }; every item has kind and seq.
 *    Console notes are user_message items whose text starts with "[console]"; routed requests and messages start
 *    with "[request from <name>]" and "[message from <name>]".
 *  - GET /api/inbox answers InboxItem[] (?status=pending filters); POST /api/inbox/:id/resolve takes { decision, comment }.
 *    Stored outcomes: accepted / vetoed / approved / denied.
 *  - Every change (POST/PATCH) carries the UI secret in x-console-secret; it comes from GET <web origin>/api/session.
 *  - PATCH /api/settings takes { permissionMode }. The CLI name for "Default" is "manual" (PermissionMode in shared).
 *  - Console tools are named mcp__console__<tool>: milestones { set: string[] } then { done: index };
 *    request { title, kind, detail }; message { to, text }.
 *  - DOM: graph node `.node[data-agent="<id>"]`; milestone bar `.mbar` with one `i` per milestone, `i.d` when done.
 *    Inbox `.inbox article.card[data-item]`, `.c-who` (agent name), `.c-verb.amb` ("needs approval" when blocking),
 *    buttons "Add comment" (icon button), "Accept", "Deny", comment box labelled "Comment for <name>".
 *    History toggle `.inbox .hist-t`, rows `.inbox .hrow[data-item]` with `.h-c` for the comment.
 *    Chat `.panel.open .transcript`, notes `.msg.note` (`.note-head`, `.note-text`), tool names `.t-name`.
 */
import type { AgentSummary, InboxItem, TranscriptItem, TranscriptResponse } from '@console/shared';
import type { Locator, Page } from 'playwright-core';
import { check, log, openBrowser, shot, sleep, waitFor, type Session } from './lib';

// ---- ports: from the environment, never the dev servers ----
const API_PORT = Number(process.env.CONSOLE_PORT ?? 4418);
const WEB_PORT = Number(process.env.CONSOLE_WEB_PORT ?? 5273);
if ([API_PORT, WEB_PORT].some((p) => p === 4318 || p === 5173)) {
  throw new Error('phase3 e2e must not run on the dev ports 4318 / 5173: set CONSOLE_PORT and CONSOLE_WEB_PORT');
}
const API = `http://127.0.0.1:${API_PORT}`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;

// ---- constants ----
const MODEL = 'claude-haiku-5-5';
const TURN_MS = 180_000; // a turn takes 5-60 s; leave room for a slow first run
const UI_MS = 20_000;
const MILESTONES = ['Read the brief', 'Write the code', 'Run the tests'];
const SUGGESTION_TITLE = 'Use port 9000 for the test server';
const COMMENT = 'use port 9000';
const REQUEST_TITLE = 'Which database should I use?';

/** Every selector the script relies on, in one place. */
const SEL = {
  appReady: '.tabbar',
  graphNode: (agentId: string) => `.node[data-agent="${agentId}"]`,
  milestoneSeg: '.mbar i',
  milestoneDone: '.mbar i.d',
  inbox: '.inbox',
  inboxCard: (itemId: string) => `.inbox article.card[data-item="${itemId}"]`,
  pendingCards: '.inbox article.card.pending',
  cardWho: '.c-who',
  cardNote: '.c-verb.amb',
  addComment: 'Add comment',
  historyToggle: '.inbox .hist-t',
  historyRow: (itemId: string) => `.inbox .hrow[data-item="${itemId}"]`,
  transcript: '.panel.open .transcript',
  noteBlock: '.panel.open .msg.note',
  noteHead: '.note-head',
  toolName: '.panel.open .tool .t-name',
};

interface Team {
  orch: AgentSummary;
  worker: AgentSummary;
}

interface Result {
  letter: string;
  title: string;
  error: string | null;
}

const results: Result[] = [];
let team: Team | null = null;

// ---- REST ----
let secret: string | null = null;

/** The per-run UI secret, fetched like the web app does: through the web origin (the Vite proxy), the only place it is served. */
async function uiSecret(): Promise<string> {
  if (secret === null) {
    const res = await fetch(`${WEB}/api/session`);
    if (!res.ok) throw new Error(`GET ${WEB}/api/session -> ${res.status} (is the web app running on ${WEB}?)`);
    secret = ((await res.json()) as { secret: string }).secret;
  }
  return secret;
}

async function api<T>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = body === undefined ? {} : { 'content-type': 'application/json' };
  if (method !== 'GET') headers['x-console-secret'] = await uiSecret();
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

const agent = (id: string): Promise<AgentSummary> => api<AgentSummary>('GET', `/api/agents/${id}`);

async function transcript(id: string, after = 0): Promise<TranscriptResponse> {
  return api<TranscriptResponse>('GET', `/api/agents/${id}/transcript?after=${after}`);
}

async function lastSeq(id: string): Promise<number> {
  return (await transcript(id)).lastSeq;
}

/** Sends a message; returns the agent's last seq from before it, so the reply can be found after it. */
async function send(id: string, text: string): Promise<number> {
  const before = await lastSeq(id);
  await api('POST', `/api/agents/${id}/messages`, { text });
  return before;
}

const pendingInbox = (): Promise<InboxItem[]> => api<InboxItem[]>('GET', '/api/inbox?status=pending');

async function inboxItem(id: string): Promise<InboxItem | undefined> {
  return (await api<InboxItem[]>('GET', '/api/inbox')).find((i) => i.id === id);
}

/** Polls until `fn` returns something other than undefined. */
async function pollFor<T>(fn: () => Promise<T | undefined>, what: string, timeoutMs = TURN_MS): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value !== undefined) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await sleep(500);
  }
}

/** Waits for the turn that answers a message sent after `after`, and returns the items written since. */
async function turnAfter(id: string, after: number, what: string): Promise<TranscriptItem[]> {
  return pollFor(async () => {
    const { items } = await transcript(id, after);
    return items.some((i) => i.kind === 'turn_end') ? items : undefined;
  }, `${what}: the turn to finish`);
}

/** The assistant's words in a set of items: text blocks and the turn's final result. */
function replyText(items: TranscriptItem[]): string {
  return items.map((i) => (i.kind === 'assistant_text' ? i.text : i.kind === 'turn_end' ? i.resultText : '')).join('\n');
}

/** True when the items contain a call to one of the console tools (or any tool whose name ends in `__<tool>`). */
function usedTool(items: TranscriptItem[], tool: string): boolean {
  return items.some((i) => i.kind === 'tool_call' && i.name.endsWith(`__${tool}`));
}

// ---- browser helpers ----
const card = (page: Page, itemId: string): Locator => page.locator(SEL.inboxCard(itemId));

async function openWeb(page: Page, hash = ''): Promise<void> {
  await page.goto(`${WEB}/${hash}`);
  await page.locator(SEL.appReady).waitFor({ timeout: UI_MS });
}

async function openChat(page: Page, agentId: string): Promise<void> {
  await openWeb(page, `#agent=${agentId}`);
  await page.locator(SEL.transcript).waitFor({ timeout: UI_MS });
}

/** Passes when the locator becomes visible within UI_MS. */
async function visible(loc: Locator, what: string): Promise<void> {
  try {
    await loc.first().waitFor({ state: 'visible', timeout: UI_MS });
  } catch {
    throw new Error(`not visible: ${what}`);
  }
  check(true, what);
}

function requireTeam(): Team {
  if (team === null) throw new Error('no agents yet (scenario a creates them, or run with ONLY=e after an earlier run)');
  return team;
}

/** ONLY=e (or ONLY=c,d) runs just those scenarios, on the newest p3-orch / p3-worker pair left by an earlier run. Saves live turns. */
const ONLY = (process.env.ONLY ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const wanted = (letter: string): boolean => ONLY.length === 0 || ONLY.includes(letter);

async function reuseTeam(): Promise<void> {
  if (team !== null || wanted('a')) return;
  const all = await api<AgentSummary[]>('GET', '/api/agents');
  const worker = [...all].reverse().find((a) => a.config.name.startsWith('p3-worker-') && a.config.reportsTo !== null);
  const orch = worker ? all.find((a) => a.config.id === worker.config.reportsTo) : undefined;
  if (!worker || !orch) throw new Error('ONLY needs a p3-worker-* agent from an earlier full run on this server');
  team = { orch, worker };
  log(`reusing ${orch.config.name} and ${worker.config.name}`);
}

// ---- scenarios ----

/** (a) The worker sets three milestones and marks the first done; its graph node shows one filled segment. */
async function scenarioA(page: Page): Promise<void> {
  const stamp = Date.now().toString(36);
  const orch = await api<AgentSummary>('POST', '/api/agents', { name: `p3-orch-${stamp}`, role: 'orchestrator', model: MODEL });
  const worker = await api<AgentSummary>('POST', '/api/agents', {
    name: `p3-worker-${stamp}`,
    role: 'worker',
    model: MODEL,
    reportsTo: orch.config.id,
  });
  team = { orch, worker };
  log(`created ${orch.config.name} (orchestrator) and ${worker.config.name} (worker, reports to it)`);

  const list = MILESTONES.map((m) => JSON.stringify(m)).join(', ');
  const before = await send(
    worker.config.id,
    `Call the milestones tool from the console server with set: [${list}]. Then call it again with done: 0 to mark the first milestone finished. Do not use any other tool. Then reply "milestones ready".`,
  );
  const items = await turnAfter(worker.config.id, before, 'worker sets milestones');
  check(usedTool(items, 'milestones'), 'worker called the milestones tool');
  const ms = (await agent(worker.config.id)).status.board;
  if (ms === null) throw new Error('worker has no board after its turn');
  check(ms.items.length === 3, 'worker set three milestones');
  check(ms.items[0]?.status === 'done', 'the first milestone is marked done');

  await openWeb(page);
  const node = page.locator(SEL.graphNode(worker.config.id));
  await node.waitFor({ timeout: UI_MS });
  await waitFor(async () => (await node.locator(SEL.milestoneDone).count()) === 1, 'one filled segment on the graph node', UI_MS);
  const segments = await node.locator(SEL.milestoneSeg).count();
  const filled = await node.locator(SEL.milestoneDone).count();
  check(segments === 3, `milestone bar has three segments (found ${segments})`);
  check(filled === 1, `milestone bar has one filled segment (found ${filled})`);
}

/** (b) The orchestrator suggests something; the user comments and accepts; History shows it and the orchestrator gets the answer. */
async function scenarioB(page: Page): Promise<void> {
  const { orch } = requireTeam();
  const orchId = orch.config.id;
  const before = await send(
    orchId,
    `Call the request tool with kind "suggestion", title "${SUGGESTION_TITLE}", and detail "Port 4318 is taken on this machine." Do not use any other tool. Then reply with one short sentence.`,
  );
  await turnAfter(orchId, before, 'orchestrator suggestion');
  const item = await pollFor(
    async () => (await pendingInbox()).find((i) => i.agentId === orchId && i.kind === 'suggestion'),
    'the suggestion card in the user inbox',
  );

  await openWeb(page);
  const c = card(page, item.id);
  await visible(c, `inbox card for the suggestion from ${orch.config.name}`);
  check((await c.locator(SEL.cardWho).innerText()).trim() === orch.config.name, `card names ${orch.config.name}`);
  await c.getByRole('button', { name: SEL.addComment }).click();
  await c.getByLabel(`Comment for ${orch.config.name}`).fill(COMMENT);
  await c.getByRole('button', { name: 'Accept', exact: true }).click();
  await c.waitFor({ state: 'detached', timeout: UI_MS }); // the card leaves the inbox after its confirmation flash

  const decided = await inboxItem(item.id);
  check(decided?.status === 'accepted' && (decided.comment ?? '').includes(COMMENT), 'server stored Accept with the comment');

  const toggle = page.locator(SEL.historyToggle);
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  const row = page.locator(SEL.historyRow(item.id));
  await visible(row, 'the card is in History');
  check((await row.innerText()).includes(COMMENT), 'the History row carries the comment');

  const consoleSeq = await pollFor(async () => {
    const hit = (await transcript(orchId, before)).items.find(
      (i) => i.kind === 'user_message' && i.text.startsWith('[console]') && i.text.includes(COMMENT),
    );
    return hit?.seq;
  }, 'the [console] answer in the orchestrator transcript');
  check(true, 'orchestrator transcript has the [console] message');

  const reply = await turnAfter(orchId, consoleSeq - 1, 'orchestrator answers the console message');
  check(replyText(reply).includes('9000'), 'orchestrator reply mentions 9000');

  await openChat(page, orchId);
  await visible(page.locator(SEL.noteBlock).filter({ hasText: COMMENT }), 'orchestrator chat shows the console note');
  const head = await page.locator(SEL.noteBlock).filter({ hasText: COMMENT }).first().locator(SEL.noteHead).innerText();
  check(head.toLowerCase().includes('console'), 'the note is headed "console"');
}

/** (c) The worker messages the orchestrator; the orchestrator's chat shows the block, the worker's chat shows the tool card. */
async function scenarioC(page: Page): Promise<void> {
  const { orch, worker } = requireTeam();
  const orchBefore = await lastSeq(orch.config.id);
  const before = await send(
    worker.config.id,
    `Use the message tool to send the text "status ok" to ${orch.config.name}. Do not use any other tool. Then reply with one short sentence.`,
  );
  const items = await turnAfter(worker.config.id, before, 'worker sends its message');
  check(usedTool(items, 'message'), 'worker called the message tool');
  await pollFor(
    async () =>
      (await transcript(orch.config.id, orchBefore)).items.find(
        (i) => i.kind === 'user_message' && i.text.includes(`[message from ${worker.config.name}] status ok`),
      ),
    'the message in the orchestrator transcript',
  );
  check(true, 'orchestrator transcript has the message');

  await openChat(page, orch.config.id);
  const block = page
    .locator(SEL.noteBlock)
    .filter({ hasText: 'message from' })
    .filter({ hasText: worker.config.name })
    .filter({ hasText: 'status ok' });
  await visible(block, `orchestrator chat shows a "message from ${worker.config.name}" block`);

  await openChat(page, worker.config.id);
  await visible(page.locator(SEL.toolName, { hasText: 'console.message' }), 'worker chat shows the console.message tool card');

  // end on the orchestrator's chat, where the message lands
  await openChat(page, orch.config.id);
}

/** (d) The worker requests something; it is routed to the orchestrator and no card for it appears in the user inbox. */
async function scenarioD(page: Page): Promise<void> {
  const { orch, worker } = requireTeam();
  const orchId = orch.config.id;
  const workerId = worker.config.id;
  const pendingBefore = new Set((await pendingInbox()).map((i) => i.id));
  const orchBefore = await lastSeq(orchId);
  const before = await send(
    workerId,
    `Use the request tool with kind "question", title "${REQUEST_TITLE}", and detail "Need a decision before I continue." Do not use any other tool. Then reply with one short sentence.`,
  );
  const items = await turnAfter(workerId, before, 'worker sends its request');
  check(usedTool(items, 'request'), 'worker called the request tool');

  await pollFor(
    async () =>
      (await transcript(orchId, orchBefore)).items.find(
        (i) => i.kind === 'user_message' && i.text.startsWith(`[request from ${worker.config.name}]`),
      ),
    'the routed request in the orchestrator transcript',
  );
  check(true, 'orchestrator received the request as a routed message');

  const fresh = (await pendingInbox()).filter((i) => !pendingBefore.has(i.id));
  check(
    !fresh.some((i) => i.agentId === workerId) && !fresh.some((i) => i.title.includes(REQUEST_TITLE)),
    'no new user-inbox card for the worker request',
  );
  if (fresh.length > 0) {
    log(`  note: ${fresh.length} other card(s) appeared in the inbox meanwhile: ${fresh.map((i) => `${i.title} (${i.kind})`).join('; ')}`);
  }

  await openWeb(page);
  await page.locator(SEL.inbox).waitFor({ timeout: UI_MS });
  check((await page.locator(SEL.pendingCards).filter({ hasText: REQUEST_TITLE }).count()) === 0, 'the inbox on screen shows no card with the request title');

  await openChat(page, orchId);
  await visible(
    page.locator(SEL.noteBlock).filter({ hasText: worker.config.name }).filter({ hasText: REQUEST_TITLE }),
    `orchestrator chat shows the request from ${worker.config.name}`,
  );
}

/** (e) Manual permission mode: the worker's Bash call waits for a blocking card, which is denied; the worker reports it. */
async function scenarioE(page: Page): Promise<void> {
  const { worker } = requireTeam();
  const workerId = worker.config.id;
  await api('PATCH', '/api/settings', { permissionMode: 'manual' });
  try {
    const before = await send(
      workerId,
      'Use the Bash tool to run exactly: touch phase3-probe.txt . If permission to run it is denied, say so in your reply.',
    );
    const approval = await pollFor(
      async () => (await pendingInbox()).find((i) => i.agentId === workerId && i.blocking),
      'the blocking approval',
    );
    await openWeb(page);
    const c = card(page, approval.id);
    await visible(c, 'blocking approval card in the user inbox');
    check((await c.getAttribute('data-blocking')) === 'true', 'the card is blocking');
    check((await c.locator(SEL.cardNote).innerText()).includes('needs approval'), 'the card header says it needs approval (blocking)');

    await c.getByRole('button', { name: 'Deny', exact: true }).click();
    const items = await turnAfter(workerId, before, 'worker continues after the denial');
    check((await inboxItem(approval.id))?.status === 'denied', 'server stored the denial');
    check(
      /denied|denial|not (allowed|permitted)|declin|refus|reject/i.test(replyText(items)),
      'worker reply mentions the denial',
    );
  } finally {
    // a prompt left open by a failed run would hold the worker; deny it, then restore the mode
    for (const i of (await pendingInbox().catch(() => [] as InboxItem[])).filter((x) => x.agentId === workerId && x.blocking)) {
      await api('POST', `/api/inbox/${i.id}/resolve`, { decision: 'deny' }).catch(() => undefined);
    }
    await api('PATCH', '/api/settings', { permissionMode: 'bypassPermissions' });
  }
}

// ---- runner ----
async function scenario(letter: string, title: string, page: Page, fn: () => Promise<void>): Promise<void> {
  if (!wanted(letter)) return;
  log(`== (${letter}) ${title}`);
  let error: string | null = null;
  try {
    await fn();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    log(`  ${error}`);
  }
  await shot(page, `phase3-e2e-${letter}.png`).catch((e: unknown) => log(`  screenshot failed: ${String(e)}`));
  results.push({ letter, title, error });
  log(`${error === null ? 'PASS' : 'FAIL'} (${letter}) ${title}`);
}

async function main(): Promise<void> {
  const session: Session = await openBrowser();
  const { browser, page, errors } = session;
  try {
    await reuseTeam();
    await scenario('a', 'milestones on the worker node', page, () => scenarioA(page));
    await scenario('b', 'suggestion: comment, accept, History, console answer', page, () => scenarioB(page));
    await scenario('c', 'agent message to the orchestrator', page, () => scenarioC(page));
    await scenario('d', 'worker request routed to the orchestrator', page, () => scenarioD(page));
    await scenario('e', 'manual permission prompt, denied', page, () => scenarioE(page));
  } finally {
    await api('PATCH', '/api/settings', { permissionMode: 'bypassPermissions' }).catch(() => undefined);
    if (errors.length > 0) log(`browser errors:\n  ${errors.join('\n  ')}`);
    await browser.close();
  }

  results.push({
    letter: '-',
    title: 'no console or page errors',
    error: errors.length === 0 ? null : `${errors.length} browser error(s)`,
  });

  log('summary');
  for (const r of results) {
    log(`  ${r.error === null ? 'PASS' : 'FAIL'}  (${r.letter}) ${r.title}${r.error === null ? '' : ` - ${r.error}`}`);
  }
  const failed = results.filter((r) => r.error !== null).length;
  log(`${results.length - failed} passed, ${failed} failed`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
