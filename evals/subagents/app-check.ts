/**
 * Opens a built app (work/index.html) in headless Chrome over file:// and runs a scenario's interaction check.
 * Pass/fail: the page loads, nothing logs a console error or throws, and every non-soft step passes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import type { CheckStep, OutcomeCheck } from './types.js';

const DEFAULT_CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

/** One shared headless Chrome for a whole eval session; relaunched when it died or was closed under us. */
export class BrowserHost {
  private browser: Browser | null = null;
  private launching: Promise<Browser> | null = null;

  /** True when a Chrome executable is available (CHROME_EXE, the Windows default, or playwright's channel lookup). */
  static chromePath(env: NodeJS.ProcessEnv = process.env): string | null {
    const candidate = env.CHROME_EXE ?? DEFAULT_CHROME;
    return fs.existsSync(candidate) ? candidate : null;
  }

  /** Launches the browser (overridable in tests). */
  protected async launch(): Promise<Browser> {
    const exe = BrowserHost.chromePath();
    return exe ? chromium.launch({ executablePath: exe, headless: true }) : chromium.launch({ channel: 'chrome', headless: true });
  }

  /** An open browser: the cached one when still connected, else a fresh launch (concurrent callers share one launch). */
  async get(): Promise<Browser> {
    if (this.browser?.isConnected()) return this.browser;
    this.browser = null;
    if (!this.launching) {
      this.launching = this.launch()
        .then((b) => {
          this.browser = b;
          b.on('disconnected', () => {
            if (this.browser === b) this.browser = null;
          });
          return b;
        })
        .finally(() => {
          this.launching = null;
        });
    }
    return this.launching;
  }

  /** Drops the current browser (closing it if still alive) so the next get() launches a new one. */
  async restart(): Promise<void> {
    const b = this.browser;
    this.browser = null;
    await b?.close().catch(() => undefined);
  }

  async close(): Promise<void> {
    await this.launching?.catch(() => undefined);
    await this.restart();
  }
}

/** Collects named steps; a step that throws is a failed step with the error as detail. */
class Steps {
  readonly list: CheckStep[] = [];

  async run(name: string, fn: () => Promise<string | void>, opts: { soft?: boolean } = {}): Promise<boolean> {
    try {
      const detail = await fn();
      this.list.push({ name, ok: true, ...(opts.soft ? { soft: true } : {}), ...(detail ? { detail } : {}) });
      return true;
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).split('\n')[0] ?? 'failed';
      this.list.push({ name, ok: false, ...(opts.soft ? { soft: true } : {}), detail: message.slice(0, 300) });
      return false;
    }
  }

  get hardOk(): boolean {
    return this.list.every((s) => s.ok || s.soft);
  }
}

/** Replaces the clipboard so a "click to copy" can be observed: window.__copied holds the last copied text. */
const CLIPBOARD_STUB = `
  window.__copied = null;
  try {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (t) => { window.__copied = String(t); return Promise.resolve(); }, readText: () => Promise.resolve(window.__copied ?? '') },
    });
  } catch (e) {}
  document.addEventListener('copy', () => {
    const sel = String(document.getSelection() ?? '');
    const el = document.activeElement;
    const v = sel || (el && 'value' in el ? String(el.value) : '');
    if (v) window.__copied = v;
  }, true);
`;

/** Per-scenario knobs an interaction check may read. */
export interface InteractionContext {
  /** The fewest words the landing page's 'has real content' step wants (default DEFAULT_MIN_WORDS). */
  minWords?: number;
}

export type Interaction = (page: Page, steps: Steps, ctx?: InteractionContext) => Promise<void>;

export async function checkApp(host: BrowserHost, workDir: string, interact: Interaction, screenshot?: string, ctx: InteractionContext = {}): Promise<OutcomeCheck> {
  const files = {
    index: fs.existsSync(path.join(workDir, 'index.html')),
    styles: fs.existsSync(path.join(workDir, 'styles.css')),
    app: fs.existsSync(path.join(workDir, 'app.js')),
  };
  if (!files.index) {
    return { ok: false, detail: 'index.html was not created in the work folder', steps: [{ name: 'index.html exists', ok: false }], consoleErrors: [], files };
  }
  const browser = await host.get();
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  const consoleErrors: string[] = [];
  try {
    await context.addInitScript(CLIPBOARD_STUB);
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`console: ${msg.text().slice(0, 200)}`);
    });
    // A user who clicks Delete answers "OK" to "Delete this card?": accept confirm/alert dialogs instead of Playwright's default dismiss
    // (a kanban that confirms before deleting failed the delete step on 2026-11-11 although it deletes).
    page.on('dialog', (dialog) => void dialog.accept().catch(() => undefined));
    page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${String(err.message).slice(0, 200)}`));
    page.on('requestfailed', (req) => consoleErrors.push(`request failed: ${req.url().slice(-80)}`));
    const steps = new Steps();
    const loaded = await steps.run('page loads', async () => {
      await page.goto(pathToFileURL(path.join(workDir, 'index.html')).href, { waitUntil: 'load', timeout: 15_000 });
    });
    if (loaded) await interact(page, steps, ctx);
    // Chrome dying under the check is a harness error, not a verdict on the app: let the caller retry on a fresh browser.
    if (!browser.isConnected()) throw new Error('browser was closed during the check');
    await steps.run('no console errors', async () => {
      if (consoleErrors.length > 0) throw new Error(consoleErrors.slice(0, 3).join(' | '));
    });
    if (screenshot) await page.screenshot({ path: screenshot, fullPage: true }).catch(() => undefined);
    const failed = steps.list.filter((s) => !s.ok && !s.soft);
    return {
      ok: failed.length === 0,
      detail: failed.length === 0 ? 'loads without errors and the interaction check passed' : `failed: ${failed.map((s) => s.name).join(', ')}`,
      steps: steps.list,
      consoleErrors,
      files,
    };
  } finally {
    await context.close().catch(() => undefined);
  }
}
