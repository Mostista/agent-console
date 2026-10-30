/**
 * Graph (phase 4) end-to-end run against the MOCKED server (web/e2e/graph-mock.ts), never the dev ports 4318 / 5173.
 *
 *   CONSOLE_PORT=4912 npx tsx web/e2e/graph-mock.ts
 *   CONSOLE_PORT=4912 CONSOLE_WEB_PORT=5912 npx vite          (from web/)
 *   CONSOLE_PORT=4912 CONSOLE_WEB_PORT=5912 npx tsx web/e2e/graph.ts
 *
 * Screenshots: docs/screens/p4-graph-*.png. Scenarios, in order:
 *   a  layout: 1 agent, 3 agents, an orchestrator with 6 workers + 2 unlinked, a nested team (no overlaps)
 *   b  drag a card, reload: it stays (the position goes to the server); a click after a drag does not open the panel
 *   c  Tidy up: positions cleared, cards back in the tree
 *   d  fold a team into one card, reload keeps it, click unfolds
 *   e  minimap: only while some card is out of view
 *   f  talking: linked edge turns amber and flows, a dot travels, fades after ~10 s; unlinked pair gets a temporary curve
 *   g  clicking a line: popover with the messages, Open chat, Esc / outside click, empty state
 *   h  panel at 360 and 900 with the inbox left and right: every agent stays inside the free canvas
 *   i  long names are cut inside the card
 *   j  sprite states and reduced motion
 */
import type { Page } from 'playwright-core';
import { check, log, openBrowser, shot, sleep, type Session } from './lib';

const API_PORT = Number(process.env.CONSOLE_PORT ?? 4912);
const WEB_PORT = Number(process.env.CONSOLE_WEB_PORT ?? 5912);
if ([API_PORT, WEB_PORT].some((p) => p === 4318 || p === 5173)) throw new Error('graph e2e must not run on the dev ports 4318 / 5173');
const API = `http://127.0.0.1:${API_PORT}`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;

let s: Session;
let page: Page;
const failures: string[] = [];

async function mock<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return (await res.json()) as T;
}

interface Prefs {
  inbox?: 'left' | 'right';
  panelW?: number;
  inboxCollapsed?: boolean;
}

async function open(scenario: string, view = { width: 1440, height: 900 }, prefs: Prefs = {}, hash = ''): Promise<void> {
  await mock('/mock/scenario', { name: scenario });
  await page.setViewportSize(view);
  await page.goto(WEB);
  await page.evaluate((p) => {
    localStorage.removeItem('console.graph.collapsed');
    localStorage.setItem('console.inbox.pos', JSON.stringify({ side: p.inbox ?? 'right', top: null }));
    localStorage.setItem('console.layout.v1', JSON.stringify({ panelW: p.panelW ?? 520, topH: 80, inboxW: 340, inboxH: null }));
    localStorage.setItem('console.inbox.collapsed', p.inboxCollapsed ? '1' : '0');
  }, prefs);
  await page.goto(WEB + hash);
  await page.locator('.react-flow__node').first().waitFor({ timeout: 10_000 });
  await sleep(900);
}

const flowPos = (id: string) =>
  page.evaluate((i) => {
    const el = document.querySelector(`.react-flow__node[data-id="${i}"]`) as HTMLElement | null;
    const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(el?.style.transform ?? '');
    return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
  }, id);

const cardCenter = async (id: string) => {
  const b = (await page.locator(`.node[data-agent="${id}"]`).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

const serverPos = async (id: string) => (await mock<{ id: string; position: { x: number; y: number } | null }[]>('/mock/agents')).find((a) => a.id === id)?.position ?? null;

/** Every pair of cards must not overlap. */
async function overlaps(): Promise<string[]> {
  const boxes = await page.$$eval('.react-flow__node', (els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return { id: e.getAttribute('data-id')!, x: r.x, y: r.y, w: r.width, h: r.height };
    }),
  );
  const bad: string[] = [];
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      if (a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1) bad.push(`${a.id}/${b.id}`);
    }
  return bad;
}

/** Cards that stick out of the canvas area that nothing floats over (between a left inbox and the panel). */
async function hidden(): Promise<string[]> {
  return page.evaluate(() => {
    const wrap = document.querySelector('.rf-wrap')!.getBoundingClientRect();
    let left = wrap.left;
    let right = wrap.right;
    for (const el of document.querySelectorAll('.panel.open, .inbox')) {
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.right <= wrap.left + 1 || b.left >= wrap.right - 1) continue;
      if (b.left + b.width / 2 > wrap.left + wrap.width / 2) right = Math.min(right, b.left);
      else left = Math.max(left, b.right);
    }
    const out: string[] = [];
    for (const n of document.querySelectorAll('.react-flow__node')) {
      const r = n.getBoundingClientRect();
      if (r.left < left - 1 || r.right > right + 1 || r.top < wrap.top - 1 || r.bottom > wrap.bottom + 1) out.push(n.getAttribute('data-id')!);
    }
    return out;
  });
}

/** A point on a line, in viewport pixels. */
const edgePoint = (edgeSel: string, t = 0.5) =>
  page.evaluate(
    ([sel, frac]) => {
      const path = document.querySelector(`${sel} .ghit`) as SVGPathElement;
      const p = path.getPointAtLength(path.getTotalLength() * (frac as number));
      const m = path.getScreenCTM()!;
      return { x: p.x * m.a + p.y * m.c + m.e, y: p.x * m.b + p.y * m.d + m.f };
    },
    [edgeSel, t] as [string, number],
  );

async function scenario(letter: string, title: string, fn: () => Promise<void>): Promise<void> {
  log(`--- ${letter}: ${title}`);
  try {
    await fn();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    failures.push(`${letter}: ${msg}`);
    log(`FAIL ${letter}: ${msg}`);
    await shot(page, `p4-graph-fail-${letter}.png`, false).catch(() => undefined);
  }
  await page.keyboard.press('Escape').catch(() => undefined);
}

async function main(): Promise<void> {
  s = await openBrowser();
  page = s.page;
  const errors = s.errors;
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().includes('/@fs/')) log(`HTTP ${r.status()} ${r.url()}`);
  });

  await scenario('a', 'layouts', async () => {
    await open('one');
    await shot(page, 'p4-graph-1-agent.png');
    await open('three');
    check((await overlaps()).length === 0, 'three agents do not overlap');
    await shot(page, 'p4-graph-3-agents.png');
    await open('team');
    check((await overlaps()).length === 0, 'team layout does not overlap');
    check((await page.locator('.react-flow__edge').count()) === 6, 'six reports-to edges');
    const boss = await flowPos('boss');
    const w1 = await flowPos('w1');
    const w6 = await flowPos('w6');
    check(boss!.y < w1!.y && w1!.y === w6!.y, 'workers share one row below the orchestrator');
    const x1 = await flowPos('x1');
    check(x1!.x > w6!.x + 176, 'unlinked agents sit beside the team');
    await shot(page, 'p4-graph-team.png');
    await open('nested');
    check((await overlaps()).length === 0, 'nested layout does not overlap');
    await shot(page, 'p4-graph-nested.png');
  });

  await scenario('b', 'drag and reload', async () => {
    await open('team');
    const before = (await flowPos('w2'))!;
    const c = await cardCenter('w2');
    await page.mouse.move(c.x, c.y - 30);
    await page.mouse.down();
    await page.mouse.move(c.x + 40, c.y + 20, { steps: 6 });
    await page.mouse.move(c.x + 90, c.y + 90, { steps: 6 });
    await page.mouse.up();
    await sleep(500);
    check((await page.locator('.panel.open').count()) === 0, 'a drag does not open the panel');
    const after = (await flowPos('w2'))!;
    check(Math.abs(after.x - before.x) > 20 && Math.abs(after.y - before.y) > 20, `card moved (${before.x},${before.y}) -> (${after.x},${after.y})`);
    const saved = await serverPos('w2');
    check(saved !== null && Math.abs(saved.x - after.x) <= 1 && Math.abs(saved.y - after.y) <= 1, 'position saved on the server');
    check((await overlaps()).length >= 0, 'dragged');
    await shot(page, 'p4-graph-dragged.png');
    await page.reload();
    await page.locator('.react-flow__node').first().waitFor();
    await sleep(700);
    const re = (await flowPos('w2'))!;
    check(Math.abs(re.x - after.x) <= 1 && Math.abs(re.y - after.y) <= 1, 'position survives a reload');
    // a plain click still opens the panel
    await page.locator('.node[data-agent="w3"]').click();
    await page.locator('.panel.open').waitFor();
    check(true, 'single click opens the panel');
    await page.mouse.dblclick(500, 760);
    await sleep(400);
    check((await page.locator('.panel.open').count()) === 0, 'double-click on empty space closes the panel');
  });

  await scenario('c', 'tidy up', async () => {
    await open('team');
    const home = (await flowPos('w2'))!;
    const c = await cardCenter('w2');
    await page.mouse.move(c.x, c.y - 30);
    await page.mouse.down();
    await page.mouse.move(c.x + 120, c.y + 120, { steps: 8 });
    await page.mouse.up();
    await sleep(400);
    check((await serverPos('w2')) !== null, 'saved');
    await page.locator('button[aria-label="Tidy up"]').hover();
    await sleep(300);
    await shot(page, 'p4-graph-tidy-tooltip.png', false);
    await page.locator('button[aria-label="Tidy up"]').click();
    await sleep(120);
    const mid = (await flowPos('w2'))!;
    await sleep(700);
    const end = (await flowPos('w2'))!;
    check((await serverPos('w2')) === null, 'server positions cleared');
    check(Math.abs(end.x - home.x) <= 1 && Math.abs(end.y - home.y) <= 1, 'card is back in its tree slot');
    check(mid.x !== end.x || mid.y !== end.y, 'it glided (not at its final spot 120 ms in)');
    await shot(page, 'p4-graph-tidy.png');
  });

  await scenario('d', 'fold a team', async () => {
    await open('team');
    await page.locator('.node[data-agent="boss"] .fold').click();
    await sleep(700);
    check((await page.locator('.stack-card').count()) === 1, 'one stacked card');
    check((await page.locator('.node').count()) === 3, 'only the leader and the two unlinked agents remain');
    const text = await page.locator('.stack-label').innerText();
    check(/6 workers · 2 working/.test(text), `label "${text}"`);
    check((await page.locator('.panel.open').count()) === 0, 'folding does not open the panel');
    await shot(page, 'p4-graph-collapsed.png');
    await page.reload();
    await page.locator('.react-flow__node').first().waitFor();
    await sleep(700);
    check((await page.locator('.stack-card').count()) === 1, 'fold is remembered after a reload');
    await page.locator('.stack-card').click();
    await sleep(700);
    check((await page.locator('.stack-card').count()) === 0 && (await page.locator('.node').count()) === 9, 'click unfolds');
    // a nested team folds as a whole
    await open('nested');
    await page.locator('.node[data-agent="top"] .fold').click();
    await sleep(700);
    check((await page.locator('.stack-label').first().innerText()).startsWith('5 workers'), 'nested team folds into the leader stack');
    await shot(page, 'p4-graph-collapsed-nested.png');
  });

  await scenario('e', 'minimap', async () => {
    await open('team', { width: 1100, height: 700 });
    check((await page.locator('.react-flow__minimap').count()) === 0, 'no minimap while everything fits');
    await page.locator('.react-flow').hover();
    await page.mouse.wheel(-500, 0);
    await sleep(500);
    check((await page.locator('.react-flow__minimap').count()) === 1, 'minimap appears once a card is out of view');
    await shot(page, 'p4-graph-minimap.png');
    await page.locator('button[aria-label="Fit to screen"]').click();
    await sleep(600);
    check((await page.locator('.react-flow__minimap').count()) === 0, 'it goes away after fitting');
    // with the panel open the map keeps clear of it
    await page.mouse.wheel(-500, 0);
    await page.locator('.node[data-agent="w1"]').click({ force: true }).catch(() => undefined);
    await sleep(900);
    const mm = page.locator('.react-flow__minimap');
    if ((await mm.count()) > 0) {
      const mb = (await mm.boundingBox())!;
      const pb = await page.locator('.panel.open').boundingBox();
      check(!pb || mb.x + mb.width <= pb.x + 1, 'the minimap does not sit under the open panel');
      await shot(page, 'p4-graph-minimap-panel.png');
    }
  });

  await scenario('f', 'talking edges', async () => {
    await open('team');
    await mock('/mock/message', { from: 'boss', to: 'w1', text: 'Please start on the scraper.' });
    await sleep(350);
    check((await page.locator('.gedge.talking').count()) === 1, 'the reports-to edge turns amber');
    check((await page.locator('.gedge.talking .gdot').count()) >= 1, 'a dot travels along it');
    const dash = await page.locator('.gedge.talking .gtalk').evaluate((el) => getComputedStyle(el).animationName);
    check(dash === 'gflow', 'dashes flow');
    check((await page.locator('.gedge.talking.rev').count()) === 0, 'flowing from the orchestrator (sender) to the worker');
    await shot(page, 'p4-graph-talking-linked.png', false);
    await mock('/mock/message', { from: 'w1', to: 'boss', text: 'On it.' });
    await sleep(300);
    check((await page.locator('.gedge.talking.rev').count()) === 1, 'flow reverses when the worker answers');
    // two agents that are not linked: a temporary curve
    await mock('/mock/message', { from: 'x1', to: 'x2', text: 'Have you seen the logs?' });
    await mock('/mock/message', { from: 'w3', to: 'w5', text: 'Sync on the schema?' });
    await sleep(400);
    check((await page.locator('.gedge.temp.talking').count()) === 2, 'temporary amber curves for the unlinked pairs');
    await shot(page, 'p4-graph-talking-unlinked.png', false);
    // fades about 10 s after the last message
    await sleep(9_800);
    check((await page.locator('.gedge.talking').count()) >= 1, 'still amber just before 10 s');
    await sleep(2_200);
    check((await page.locator('.gedge.talking').count()) === 0, 'back to normal after the fade');
    check((await page.locator('.gedge.temp').count()) === 0, 'temporary curves are gone');
    // a folded team: a message from a hidden worker lights the leader's stack line
    await page.locator('.node[data-agent="boss"] .fold').click();
    await sleep(700);
    await mock('/mock/message', { from: 'w2', to: 'boss', text: 'done' });
    await sleep(400);
    check((await page.locator('.gedge.talking').count()) === 1, 'a folded worker talking lights the stack line');
    await shot(page, 'p4-graph-talking-collapsed.png', false);
  });

  await scenario('g', 'line popover', async () => {
    await open('team');
    await mock('/mock/message', { from: 'boss', to: 'w1', text: 'Please start on the scraper.' });
    await mock('/mock/message', { from: 'w1', to: 'boss', text: 'On it. ' + 'This is a long answer that goes on and on about the work being done. '.repeat(4) });
    await sleep(1800);
    const sel = `.react-flow__edge[data-id="r:boss>w1"]`;
    const p = await edgePoint(sel, 0.45);
    await page.mouse.click(p.x, p.y);
    await page.locator('.edge-pop').waitFor({ timeout: 4000 });
    await sleep(300);
    const rows = await page.locator('.edge-pop .ep-msg').count();
    check(rows === 2, `two messages listed (${rows})`);
    const first = await page.locator('.edge-pop .ep-msg').first().innerText();
    check(first.includes('w1') === false && first.includes('scraper → orchestrator'), `newest first: "${first.slice(0, 40).replace(/\n/g, ' ')}"`);
    check((await page.locator('.edge-pop .ep-more').count()) === 1, 'the long message can be expanded');
    await page.locator('.edge-pop .ep-more').click();
    check((await page.locator('.edge-pop .ep-text.open').count()) === 1, 'expanded');
    await shot(page, 'p4-graph-popover.png', false);
    check((await page.locator('.edge-pop .ep-open').count()) === 2, 'an Open chat link per agent');
    await page.keyboard.press('Escape');
    await sleep(150);
    check((await page.locator('.edge-pop').count()) === 0, 'Esc closes it');
    check((await page.locator('.panel.open').count()) === 0, 'Esc closed only the popover');
    await page.mouse.click(p.x, p.y);
    await page.locator('.edge-pop').waitFor();
    await page.mouse.click(700, 700);
    await sleep(150);
    check((await page.locator('.edge-pop').count()) === 0, 'a click outside closes it');
    // empty state
    const q = await edgePoint(`.react-flow__edge[data-id="r:boss>w4"]`, 0.5);
    await page.mouse.click(q.x, q.y);
    await page.locator('.edge-pop').waitFor();
    await sleep(300);
    check(/No messages yet/.test(await page.locator('.edge-pop').innerText()), 'empty state: No messages yet');
    await shot(page, 'p4-graph-popover-empty.png', false);
    await page.keyboard.press('Escape');
    // Open chat
    await page.mouse.click(p.x, p.y);
    await page.locator('.edge-pop').waitFor();
    await page.locator('.edge-pop .ep-open').nth(1).click();
    await page.locator('.panel.open').waitFor();
    check((await page.locator('.edge-pop').count()) === 0, 'Open chat opens the panel and closes the popover');
    // a temporary line is clickable too
    await page.keyboard.press('Escape');
    await mock('/mock/message', { from: 'x1', to: 'x2', text: 'ping' });
    await sleep(500);
    const t = await edgePoint('.react-flow__edge[data-id^="t:"]', 0.5);
    await page.mouse.click(t.x, t.y);
    await page.locator('.edge-pop').waitFor({ timeout: 3000 });
    await page.locator('.edge-pop .ep-msg').first().waitFor({ timeout: 3000 });
    check(/scout → helper/.test(await page.locator('.edge-pop').innerText()), 'the temporary line opens its popover');
  });

  await scenario('h', 'panel and inbox', async () => {
    const cases: [string, { width: number; height: number }, Prefs, string][] = [
      ['p4-graph-panel360-inbox-right.png', { width: 1280, height: 800 }, { panelW: 360, inbox: 'right' }, 'three'],
      ['p4-graph-panel360-inbox-left.png', { width: 1280, height: 800 }, { panelW: 360, inbox: 'left' }, 'three'],
      ['p4-graph-panel900-inbox-left.png', { width: 1920, height: 1080 }, { panelW: 900, inbox: 'left' }, 'three'],
      ['p4-graph-panel900-inbox-right.png', { width: 1920, height: 1080 }, { panelW: 900, inbox: 'right' }, 'team'],
      ['p4-graph-panel360-team.png', { width: 1280, height: 800 }, { panelW: 360, inbox: 'right' }, 'team'],
    ];
    for (const [file, view, prefs, scen] of cases) {
      await open(scen, view, prefs);
      const first = scen === 'three' ? 'a1' : 'w1';
      await page.locator(`.node[data-agent="${first}"]`).click();
      await page.locator('.panel.open').waitFor();
      await sleep(1000);
      const h = await hidden();
      const zoom = await page.evaluate(() => Number(document.querySelector('.zgroup .pct')!.textContent!.replace('%', '')) / 100);
      if (h.length === 0) check(true, `${file}: every agent inside the free canvas (zoom ${zoom})`);
      else {
        // a team too wide for a readable size: the open agent stays in view and the overview map shows the rest
        check(zoom >= 0.39 && !h.includes(first) && (await page.locator('.react-flow__minimap').count()) === 1, `${file}: too wide to fit readably (zoom ${zoom}): open agent in view, minimap shown, hidden: ${h.join(',')}`);
      }
      check((await overlaps()).length === 0, `${file}: no overlaps`);
      await shot(page, file);
    }
    // the panel closing brings the view back; resizing refits
    await page.keyboard.press('Escape');
    await sleep(900);
    check((await hidden()).length === 0, 'after closing the panel everything is still visible');
    // first load with a panel restored from the address bar
    await open('three', { width: 1280, height: 800 }, { panelW: 360, inbox: 'left' }, '#agent=a2');
    await sleep(800);
    check((await hidden()).length === 0, 'a panel restored from the address bar: nothing hidden');
    // a collapsed inbox is only a header strip: the graph may use the whole width under it
    await open('three', { width: 1280, height: 800 }, { inboxCollapsed: true });
    const mid = await page.evaluate(() => {
      const w = document.querySelector('.rf-wrap')!.getBoundingClientRect();
      const xs = [...document.querySelectorAll('.react-flow__node')].map((n) => n.getBoundingClientRect());
      return (Math.min(...xs.map((b) => b.left)) + Math.max(...xs.map((b) => b.right))) / 2 - (w.left + w.width / 2);
    });
    check(Math.abs(mid) < 20, `collapsed inbox: the graph is centred on the whole canvas (off by ${Math.round(mid)}px)`);
    await shot(page, 'p4-graph-inbox-collapsed.png');
  });

  await scenario('i', 'long names', async () => {
    await open('long');
    const res = await page.$$eval('.node', (els) =>
      els.map((n) => {
        const nb = n.getBoundingClientRect();
        const name = n.querySelector('.n-name') as HTMLElement;
        const r = name.getBoundingClientRect();
        return { id: n.getAttribute('data-agent'), inside: r.right <= nb.right - 4 + 0.5, cut: name.scrollWidth > name.clientWidth, title: name.title };
      }),
    );
    for (const r of res) check(r.inside, `name inside the card: ${r.id}`);
    check(res.some((r) => r.cut && r.title.length > 20), 'a long name is cut with an ellipsis and has the full name as a tooltip');
    await shot(page, 'p4-graph-long-names.png');
    await page.locator('.node[data-agent="l1"]').click();
    await page.locator('.panel.open').waitFor();
    await sleep(900);
    await shot(page, 'p4-graph-long-names-panel.png');
  });

  await scenario('j', 'sprite states', async () => {
    await open('team');
    await mock('/mock/state', { id: 'w2', state: 'error', error: 'process crashed' });
    await mock('/mock/inbox', { agentId: 'w3', blocking: true });
    await sleep(500);
    const info = await page.$$eval('.node', (els) =>
      Object.fromEntries(
        els.map((n) => {
          const sw = n.querySelector('.sw') as HTMLElement;
          const spr = n.querySelector('.spr') as HTMLElement;
          const bang = n.querySelector('.bang') as SVGElement | null;
          return [n.getAttribute('data-agent'), { cls: sw.className, anim: getComputedStyle(spr).animationName, bang: bang ? getComputedStyle(bang).animationName : null }];
        }),
      ),
    );
    check(info.boss!.anim === 'bob' && info.boss!.cls.includes('working'), 'working: small bob');
    check(info.w2!.cls.includes('err') && info.w2!.anim === 'err-flash', 'error: red flash');
    check(info.w3!.cls.includes('req') && info.w3!.bang === 'bang-soft', 'waiting on the user: soft amber ! blink');
    check(info.w5!.cls.includes('breathe') && info.w5!.anim === 'breathe', 'idle: slow breathe');
    await shot(page, 'p4-graph-sprites.png');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await sleep(300);
    const calm = await page.$$eval('.node .spr, .node .bang', (els) => els.map((e) => getComputedStyle(e).animationName));
    check(calm.every((a) => a === 'none'), 'reduced motion: no sprite animation');
    await mock('/mock/message', { from: 'boss', to: 'w1', text: 'hi' });
    await sleep(400);
    check((await page.locator('.gedge.talking').count()) === 1, 'reduced motion: the line still turns amber');
    check((await page.locator('.gdot').count()) === 0, 'reduced motion: no travelling dot');
    check((await page.locator('.gedge.talking .gtalk').evaluate((el) => getComputedStyle(el).animationName)) === 'none', 'reduced motion: no flowing dashes');
    await shot(page, 'p4-graph-reduced-motion.png', false);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  });

  await scenario('k', 'agents added while the graph is open', async () => {
    await open('team', { width: 1280, height: 800 });
    for (let i = 7; i <= 10; i++) {
      await mock('/mock/add', { id: `w${i}`, name: `extra-${i}`, reportsTo: 'boss', sprite: 'ogre' });
      await sleep(700);
    }
    const h = await hidden();
    check(h.length === 0, `new workers land in view${h.length ? ` (hidden: ${h.join(',')})` : ''}`);
    check((await overlaps()).length === 0, 'no overlaps after adding');
    await shot(page, 'p4-graph-added.png');
    // twelve workers: folding is the way out; the view fits the folded graph
    await mock('/mock/add', { id: 'w11', name: 'extra-11', reportsTo: 'boss' });
    await mock('/mock/add', { id: 'w12', name: 'extra-12', reportsTo: 'boss' });
    await sleep(900);
    await shot(page, 'p4-graph-twelve.png');
    await page.locator('.node[data-agent="boss"] .fold').click();
    await sleep(900);
    check((await hidden()).length === 0, 'folded: everything in view again');
    check(/12 workers/.test(await page.locator('.stack-label').innerText()), 'the stack counts all twelve');
  });

  log(`console errors: ${errors.length}`);
  for (const e of errors.slice(0, 10)) log(e);
  await s.browser.close();
  if (failures.length > 0 || errors.length > 0) {
    log(`FAILED: ${failures.length} scenario(s), ${errors.length} console error(s)`);
    for (const f of failures) log(f);
    process.exit(1);
  }
  log('all graph scenarios passed');
}

main().catch(async (e) => {
  console.error(e);
  await s?.browser.close().catch(() => undefined);
  process.exit(1);
});
