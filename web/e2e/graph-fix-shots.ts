/**
 * Graph glitch fixes (review items H2, M1, M2, M3, M6, L1, L2, L4, L6, L9): checks and after-screenshots, against the MOCKED server.
 *
 *   CONSOLE_PORT=4931 npx tsx web/e2e/graph-mock.ts
 *   CONSOLE_PORT=4931 CONSOLE_WEB_PORT=5931 npx vite          (from web/)
 *   CONSOLE_PORT=4931 CONSOLE_WEB_PORT=5931 npx tsx web/e2e/graph-fix-shots.ts
 *
 * Screenshots: docs/screens/p4fix-graph-*.png
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { SHOTS, check, log, openBrowser, sleep, type Session } from './lib';

const API_PORT = Number(process.env.CONSOLE_PORT ?? 4931);
const WEB_PORT = Number(process.env.CONSOLE_WEB_PORT ?? 5931);
if ([API_PORT, WEB_PORT].some((p) => p === 4318 || p === 5173)) throw new Error('must not run on the dev ports 4318 / 5173');
const API = `http://127.0.0.1:${API_PORT}`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;

let s: Session;
let page: Page;
const failures: string[] = [];

async function mock<T>(p: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${p}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return (await res.json()) as T;
}

interface Prefs {
  inbox?: 'left' | 'right';
  panelW?: number;
}

async function open(scenario: string, view: { width: number; height: number }, prefs: Prefs = {}, hash = ''): Promise<void> {
  await mock('/mock/scenario', { name: scenario });
  await page.setViewportSize(view);
  await page.goto(WEB);
  await page.evaluate((p) => {
    localStorage.removeItem('console.graph.collapsed');
    localStorage.setItem('console.inbox.pos', JSON.stringify({ side: p.inbox ?? 'right', top: null }));
    localStorage.setItem('console.layout.v1', JSON.stringify({ panelW: p.panelW ?? 520, topH: 80, inboxW: 340, inboxH: null }));
    localStorage.setItem('console.inbox.collapsed', '0');
  }, prefs);
  await page.goto(WEB + hash);
  await page.locator('.react-flow__node').first().waitFor({ timeout: 10_000 });
  await sleep(900);
}

async function snap(name: string, clip?: { x: number; y: number; width: number; height: number }): Promise<void> {
  fs.mkdirSync(SHOTS, { recursive: true });
  await sleep(450);
  await page.screenshot({ path: path.join(SHOTS, `p4fix-graph-${name}.png`), clip });
  log(`screenshot docs/screens/p4fix-graph-${name}.png`);
}

const zoomOf = () => page.evaluate(() => Number(document.querySelector('.zgroup .pct')!.textContent!.replace('%', '')) / 100);

/** The canvas area nothing floats over, in viewport pixels. */
const freeBox = () =>
  page.evaluate(() => {
    const wrap = document.querySelector('.rf-wrap')!.getBoundingClientRect();
    let left = wrap.left;
    let right = wrap.right;
    for (const el of document.querySelectorAll('.panel.open, .inbox')) {
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.right <= wrap.left + 1 || b.left >= wrap.right - 1 || b.bottom <= wrap.top + 56) continue;
      if (b.left + b.width / 2 > wrap.left + wrap.width / 2) right = Math.min(right, b.left);
      else left = Math.max(left, b.right);
    }
    return { left, right, top: wrap.top, bottom: wrap.bottom };
  });

/** Agent cards (ids) that stick out of the free area. */
async function outside(ids?: string[]): Promise<string[]> {
  const f = await freeBox();
  return page.evaluate(
    ([f2, only]) => {
      const out: string[] = [];
      for (const n of document.querySelectorAll('.react-flow__node')) {
        const id = n.getAttribute('data-id')!;
        if (only && !(only as string[]).includes(id)) continue;
        const r = n.getBoundingClientRect();
        const ff = f2 as { left: number; right: number; top: number; bottom: number };
        if (r.left < ff.left - 1 || r.right > ff.right + 1 || r.top < ff.top - 1 || r.bottom > ff.bottom + 1) out.push(id);
      }
      return out;
    },
    [f, ids ?? null] as const,
  );
}

const TEAM = ['boss', 'w1', 'w2', 'w3', 'w4', 'w5', 'w6'];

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

async function scenario(name: string, fn: () => Promise<void>): Promise<void> {
  log(`--- ${name}`);
  try {
    await fn();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    failures.push(`${name}: ${msg}`);
    log(`FAIL ${name}: ${msg}`);
    await page.screenshot({ path: path.join(SHOTS, `p4fix-graph-fail-${name.replace(/\W+/g, '-')}.png`) }).catch(() => undefined);
  }
  await page.keyboard.press('Escape').catch(() => undefined);
}

async function main(): Promise<void> {
  s = await openBrowser();
  page = s.page;

  await scenario('H2 narrow strip: the legend collapses, never clips', async () => {
    for (const view of [
      { width: 1280, height: 800 },
      { width: 1920, height: 1080 },
    ]) {
      await open('team', view, { panelW: 900, inbox: 'left' });
      await page.locator('.node[data-agent="w1"]').click({ force: true });
      await page.locator('.panel.open').waitFor();
      await sleep(900);
      const f = await freeBox();
      const info = await page.evaluate(() => {
        const z = document.querySelector('.zoom')!.getBoundingClientRect();
        const g = document.querySelector('.zgroup')!.getBoundingClientRect();
        const l = document.querySelector('.legend') as HTMLElement;
        const lr = l.getBoundingClientRect();
        return { zoomRight: z.right, groupRight: g.right, legendShown: getComputedStyle(l).display !== 'none', legendRight: lr.right, legendLeft: lr.left };
      });
      check(info.groupRight <= f.right + 0.5, `${view.width}: zoom group inside the strip (${Math.round(info.groupRight)} <= ${Math.round(f.right)})`);
      check(!info.legendShown || info.legendRight <= f.right + 0.5, `${view.width}: legend ${info.legendShown ? 'fits' : 'hidden'} (strip ${Math.round(f.right - f.left)}px)`);
      await snap(`h2-panel900-inbox-left-${view.width}x${view.height}`);
    }
    // a strip that is just wide enough keeps the whole legend
    await open('team', { width: 1280, height: 800 }, { panelW: 520, inbox: 'right' });
    const wide = await page.evaluate(() => getComputedStyle(document.querySelector('.legend')!).display !== 'none');
    check(wide, 'a wide strip keeps the legend');
  });

  await scenario('M1 panel 360: the team fits the free canvas', async () => {
    for (const view of [
      { width: 1280, height: 800 },
      { width: 1920, height: 1080 },
    ]) {
      for (const inbox of ['right', 'left'] as const) {
        await open('team', view, { panelW: 360, inbox });
        await page.locator('.node[data-agent="w1"]').click({ force: true });
        await page.locator('.panel.open').waitFor();
        await sleep(1000);
        const hidden = await outside(TEAM);
        const z = await zoomOf();
        check(hidden.length === 0, `${view.width} inbox ${inbox}: the whole team is inside the free canvas (zoom ${z}${hidden.length ? `, outside: ${hidden.join(',')}` : ''})`);
        const mm = await page.locator('.react-flow__minimap').count();
        if (mm > 0) {
          const b = (await page.locator('.react-flow__minimap').boundingBox())!;
          check(Math.abs(b.width - 120) <= 2 && Math.abs(b.height - 80) <= 2, `minimap is 120x80 (${b.width}x${b.height})`);
        }
        await snap(`m1-panel360-inbox-${inbox}-${view.width}x${view.height}`);
      }
    }
  });

  await scenario('M2 low zoom: compact cards stay readable', async () => {
    await open('team', { width: 1280, height: 800 });
    const z = await zoomOf();
    check(z < 0.75, `team at 1280 is fitted below the compact threshold (zoom ${z})`);
    const info = await page.evaluate(() => {
      const n = document.querySelector('.node[data-agent="w3"]')!;
      const c = n.querySelector('.n-cname') as HTMLElement;
      const r = c.getBoundingClientRect();
      const nb = n.getBoundingClientRect();
      const spr = n.querySelector('.spr')!.getBoundingClientRect();
      return { compact: !!document.querySelector('.react-flow[data-compact]'), nameH: parseFloat(getComputedStyle(c).fontSize) * (nb.width / 176), inside: r.right <= nb.right + 0.5 && r.left >= nb.left - 0.5, spr: spr.width, shown: getComputedStyle(c.parentElement!).display !== 'none' };
    });
    check(info.compact && info.shown, 'cards are in the compact form');
    check(info.nameH >= 10, `name is ${info.nameH.toFixed(1)}px on screen`);
    check(info.inside, 'name stays inside its card');
    check(info.spr >= 22, `sprite is ${info.spr.toFixed(0)}px on screen`);
    await snap('m2-team-1280x800');
    await page.locator('.react-flow').hover();
    await page.locator('button[aria-label="Zoom in"]').click();
    await sleep(400);
    await page.locator('button[aria-label="Zoom in"]').click();
    await sleep(500);
    const full = await page.evaluate(() => !document.querySelector('.react-flow[data-compact]'));
    check(full, `zooming in past 75% brings the full cards back (zoom ${await zoomOf()})`);
    await snap('m2-zoomed-in-1280x800');
    await open('team', { width: 1920, height: 1080 });
    check((await zoomOf()) >= 0.75, `team at 1920 shows full cards (zoom ${await zoomOf()})`);
    await snap('m2-team-1920x1080');
    // the zoomed-out extreme still reads: 40%
    await open('team', { width: 1280, height: 800 }, { panelW: 360, inbox: 'right' });
    await page.locator('.node[data-agent="w1"]').click({ force: true });
    await sleep(1000);
    await page.evaluate(() => (document.querySelector('.react-flow') as HTMLElement).focus());
    const z40 = await zoomOf();
    const nm = await page.evaluate(() => {
      const n = document.querySelector('.node[data-agent="w1"]')!;
      const c = n.querySelector('.n-cname') as HTMLElement;
      return parseFloat(getComputedStyle(c).fontSize) * (n.getBoundingClientRect().width / 176);
    });
    check(nm >= 9.5, `at ${Math.round(z40 * 100)}% the name is ${nm.toFixed(1)}px on screen`);
  });

  await scenario('M3 fold knob', async () => {
    await open('team', { width: 1920, height: 1080 });
    const knob = page.locator('.node[data-agent="boss"] .fold');
    const b = (await knob.boundingBox())!;
    check(b.width >= 24 && b.height >= 24, `knob is ${b.width}x${b.height}`);
    check((await knob.getAttribute('title')) === 'Fold team', 'tooltip "Fold team"');
    await snap('m3-fold-rest-1920x1080', { x: b.x - 140, y: b.y - 130, width: 280, height: 190 });
    await knob.hover();
    await sleep(300);
    const hov = await knob.evaluate((el) => getComputedStyle(el).borderColor);
    check(hov !== 'rgb(59, 62, 69)', `hover changes the border (${hov})`);
    await snap('m3-fold-hover-1920x1080', { x: b.x - 140, y: b.y - 130, width: 280, height: 190 });
    await knob.click();
    await sleep(800);
    check((await page.locator('.node[data-agent="boss"] .fold').getAttribute('title')) === 'Unfold team', 'tooltip "Unfold team" once folded');
    await snap('m3-folded-1920x1080');
    await open('team', { width: 1280, height: 800 });
    await snap('m3-fold-1280x800');
  });

  await scenario('M6 temporary curve between unlinked agents', async () => {
    for (const view of [
      { width: 1280, height: 800 },
      { width: 1920, height: 1080 },
    ]) {
      await open('team', view);
      await mock('/mock/message', { from: 'x1', to: 'x2', text: 'Have you seen the logs?' });
      await sleep(500);
      const bulge = await page.evaluate(() => {
        const p = document.querySelector('.gedge.temp .gtalk') as SVGPathElement;
        const bb = p.getBBox();
        const a = p.getPointAtLength(0);
        const b = p.getPointAtLength(p.getTotalLength());
        return { w: bb.width, h: bb.height, chord: Math.hypot(a.x - b.x, a.y - b.y), len: p.getTotalLength() };
      });
      check(bulge.len > bulge.chord * 1.2 && bulge.w >= 40, `${view.width}: the curve bows out (width ${bulge.w.toFixed(0)}, length ${bulge.len.toFixed(0)} vs chord ${bulge.chord.toFixed(0)})`);
      const mid = await edgePoint('.react-flow__edge[data-id^="t:"]', 0.5);
      const f = await freeBox();
      check(mid.x > f.left && mid.x < f.right, 'the curve is inside the visible canvas');
      await snap(`m6-talking-${view.width}x${view.height}`);
    }
  });

  await scenario('L1 L2 edge popover', async () => {
    for (const view of [
      { width: 1280, height: 800 },
      { width: 1920, height: 1080 },
    ]) {
      await open('team', view, { panelW: 360, inbox: 'right' });
      await page.keyboard.press('Escape');
      await mock('/mock/message', { from: 'boss', to: 'w1', text: 'Please start on the scraper.' });
      await mock('/mock/message', { from: 'w1', to: 'boss', text: 'On it. ' + 'This is a long answer that goes on about the work. '.repeat(3) });
      await sleep(1500);
      const pt = await edgePoint('.react-flow__edge[data-id="r:boss>w1"]', 0.5);
      await page.mouse.click(pt.x, pt.y);
      await page.locator('.edge-pop .ep-msg').first().waitFor({ timeout: 4000 });
      await sleep(300);
      const r = (await page.locator('.edge-pop').boundingBox())!;
      const f = await freeBox();
      check(r.x >= f.left - 1 && r.x + r.width <= f.right + 1 && r.y >= f.top - 1 && r.y + r.height <= f.bottom + 1, `${view.width}: popover inside the free canvas`);
      check(!(pt.x > r.x && pt.x < r.x + r.width && pt.y > r.y && pt.y < r.y + r.height), `${view.width}: popover does not cover the clicked point (click ${Math.round(pt.x)},${Math.round(pt.y)}, popover ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)})`);
      const near = Math.min(Math.abs(pt.x - r.x), Math.abs(pt.x - (r.x + r.width))) < 40 || (pt.x > r.x && pt.x < r.x + r.width);
      const nearY = Math.min(Math.abs(pt.y - r.y), Math.abs(pt.y - (r.y + r.height))) < 40;
      check(near && nearY, `${view.width}: popover sits next to the click (${Math.round(r.x)},${Math.round(r.y)} for a click at ${Math.round(pt.x)},${Math.round(pt.y)})`);
      const cardsCovered = await page.evaluate((rect) => {
        let n = 0;
        for (const c of document.querySelectorAll('.react-flow__node')) {
          const b = c.getBoundingClientRect();
          const w = Math.min(rect.x + rect.width, b.right) - Math.max(rect.x, b.left);
          const h = Math.min(rect.y + rect.height, b.bottom) - Math.max(rect.y, b.top);
          if (w > 0 && h > 0) n += (w * h) / (b.width * b.height);
        }
        return n;
      }, r);
      log(`popover covers ${cardsCovered.toFixed(2)} cards`);
      const colour = await page.locator('.ep-open').first().evaluate((el) => getComputedStyle(el).color);
      check(colour === 'rgb(232, 230, 225)', `Open chat link has the normal text colour (${colour})`);
      await snap(`l2-edge-popover-${view.width}x${view.height}`);
      await page.keyboard.press('Escape');
    }
  });

  await scenario('L4 tooltips of the zoom group', async () => {
    await open('team', { width: 1280, height: 800 });
    for (const label of ['Zoom out', 'Zoom in', 'Fit to screen', 'Tidy up']) {
      const btn = page.locator(`.zgroup button[aria-label="${label}"]`);
      const tip = await btn.getAttribute('data-tip');
      check(!!tip && tip.startsWith(label.split(' ')[0]!), `${label}: tooltip "${tip}"`);
    }
    await page.locator('.zgroup button[aria-label="Tidy up"]').hover();
    await sleep(600);
    const op = await page.locator('.zgroup button[aria-label="Tidy up"]').evaluate((el) => getComputedStyle(el, '::after').opacity);
    check(op === '1', 'the tooltip shows on hover');
    await snap('l4-tidy-tooltip-1280x800', { x: 0, y: 680, width: 640, height: 120 });
  });

  await scenario('L6 legend', async () => {
    await open('team', { width: 1920, height: 1080 });
    const info = await page.evaluate(() => {
      const l = document.querySelector('.legend') as HTMLElement;
      const cs = getComputedStyle(l);
      return { size: cs.fontSize, family: cs.fontFamily.split(',')[0], color: cs.color };
    });
    check(info.size === '11.5px', `legend font ${info.size} ${info.family}`);
    await snap('l6-legend-1920x1080', { x: 0, y: 990, width: 640, height: 90 });
  });

  await scenario('L9 minimap size and only when needed', async () => {
    await open('team', { width: 1920, height: 1080 });
    check((await page.locator('.react-flow__minimap').count()) === 0, 'no minimap while everything is in view');
    await open('team', { width: 1280, height: 800 }, { panelW: 360, inbox: 'right' });
    await page.locator('.node[data-agent="w1"]').click({ force: true });
    await sleep(1000);
    await page.locator('.react-flow').hover();
    await page.mouse.wheel(-600, 0);
    await sleep(500);
    const mm = page.locator('.react-flow__minimap');
    check((await mm.count()) === 1, 'minimap appears once something is out of view');
    const b = (await mm.boundingBox())!;
    check(Math.abs(b.width - 120) <= 2 && Math.abs(b.height - 80) <= 2, `minimap ${b.width}x${b.height}`);
    await snap('l9-minimap-1280x800');
    // a narrow strip: the map sits above the zoom controls
    await open('team', { width: 1280, height: 800 }, { panelW: 900, inbox: 'left' });
    await page.locator('.node[data-agent="w1"]').click({ force: true });
    await sleep(1000);
    if ((await page.locator('.react-flow__minimap').count()) === 1) {
      const mb = (await page.locator('.react-flow__minimap').boundingBox())!;
      const zb = (await page.locator('.zgroup').boundingBox())!;
      check(mb.y + mb.height <= zb.y + 1 || mb.x >= zb.x + zb.width, 'in a narrow strip the minimap does not cover the zoom controls');
      await snap('l9-minimap-narrow-1280x800');
    }
  });

  log(`console errors: ${s.errors.length}`);
  for (const e of s.errors.slice(0, 10)) log(e);
  await s.browser.close();
  if (failures.length > 0 || s.errors.length > 0) {
    log(`FAILED: ${failures.length} scenario(s), ${s.errors.length} console error(s)`);
    for (const f of failures) log(f);
    process.exit(1);
  }
  log('all graph fix checks passed');
}

main().catch(async (e) => {
  console.error(e);
  await s?.browser.close().catch(() => undefined);
  process.exit(1);
});
