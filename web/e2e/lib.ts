/** Shared helpers for the e2e scripts: REST access, assertions, screenshots, headless Chrome. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SHOTS = path.join(ROOT, 'docs', 'screens');
export const WEB = `http://127.0.0.1:${process.env.CONSOLE_WEB_PORT ?? 5173}`;
export const API = `http://127.0.0.1:${process.env.CONSOLE_PORT ?? 4318}`;
const CHROME = process.env.CHROME_EXE ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

export interface AgentSummary {
  config: { id: string; name: string; model: string };
  status: { state: string; contextTokens: number; tokensUsedTotal: number; queued: number };
}

export const log = (m: string) => console.log(`[e2e] ${m}`);
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let secret: string | null = null;

/** The per-run UI secret, fetched the way the web app does: from the web origin (the Vite proxy), which is the only place it is served. */
export async function uiSecret(): Promise<string> {
  if (secret === null) {
    const res = await fetch(`${WEB}/api/session`);
    if (!res.ok) throw new Error(`GET ${WEB}/api/session -> ${res.status} (is the web app running on ${WEB}?)`);
    secret = ((await res.json()) as { secret: string }).secret;
  }
  return secret;
}

export async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['x-console-secret'] = await uiSecret();
  const res = await fetch(`${API}${url}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

export function check(cond: unknown, what: string): void {
  if (!cond) throw new Error(`CHECK FAILED: ${what}`);
  log(`ok  ${what}`);
}

export async function waitFor(fn: () => Promise<boolean>, what: string, timeoutMs: number): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return;
    await sleep(300);
  }
  throw new Error(`timed out waiting for ${what}`);
}

export async function shot(page: Page, name: string, settle = true): Promise<void> {
  fs.mkdirSync(SHOTS, { recursive: true });
  if (settle) await page.waitForTimeout(450); // let transitions finish
  await page.screenshot({ path: path.join(SHOTS, name) });
  log(`screenshot docs/screens/${name}`);
}

export async function agentState(id: string): Promise<AgentSummary['status']> {
  return (await api<AgentSummary>('GET', `/api/agents/${id}`)).status;
}

export async function findOrchestrator(): Promise<AgentSummary> {
  const agents = await api<AgentSummary[]>('GET', '/api/agents');
  const orch = agents.find((a) => a.config.name === 'orchestrator') ?? agents[0];
  if (!orch) throw new Error('no agent on the server (is the dev server running?)');
  return orch;
}

export interface Session {
  browser: Browser;
  ctx: BrowserContext;
  page: Page;
  errors: string[];
}

export async function openBrowser(): Promise<Session> {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return { browser, ctx, page, errors };
}
