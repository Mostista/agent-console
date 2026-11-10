/**
 * Starts an ISOLATED console server for an eval session: its own data dir under evals/.runs, its own ports, never the
 * user's server (4318 / 5173) or its data/ folder. No web app is needed: the harness talks to the API and /ws directly.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SERVER_PORT, WEB_PORT } from '@console/shared';
import { ConsoleClient } from './client.js';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export interface ServerOptions {
  dataDir: string;
  port: number;
  webPort: number;
  logFile: string;
  /** Use the fake CLI (server/test/fake-claude.mjs) through evals/subagents/fake-server.ts: plumbing checks only. */
  fake: boolean;
  /** Passed to the server as CONSOLE_PROTOCOL_VARIANT_FILE. */
  variantFile?: string;
  /** Sets CONSOLE_PLAIN_AGENTS=1: every agent is a bare claude process (no console MCP, no protocol note, no chat-question cards). */
  plain?: boolean;
  /**
   * A scratch folder for the round (inside the run folder): becomes TMP / TEMP / TMPDIR of the server and so of every agent it starts (the server
   * hands its own environment on; there is no per-agent hook). Two rounds never share /tmp/nt again. Runs of ONE round with --concurrency > 1 still share it.
   */
  scratchDir?: string;
  /** A free port for apps the agents serve themselves (EVAL_APP_PORT in their environment; the scenarios check apps over file://, so none needs one today). */
  appPort?: number;
}

export interface ServerHandle {
  client: ConsoleClient;
  pid: number | undefined;
  stop(): Promise<void>;
}

/** Ports in our range that fetch() refuses to connect to (the "bad ports" list of the Fetch standard): the health probe could never succeed on one. */
const FETCH_BLOCKED_PORTS = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

/** Refuses anything that could touch the user's own server or data, and a port the harness itself could not reach. */
export function assertIsolated(opts: Pick<ServerOptions, 'dataDir' | 'port' | 'webPort'>): void {
  for (const [name, p] of [['server port', opts.port], ['web port', opts.webPort]] as const) {
    if (p === SERVER_PORT || p === WEB_PORT) throw new Error(`${name} ${p} is the user's dev port: pick another (EVAL_SERVER_PORT / EVAL_WEB_PORT)`);
    if (FETCH_BLOCKED_PORTS.has(p)) throw new Error(`${name} ${p} is a port fetch() refuses to use (5060 and 5061 among them): pick another (EVAL_SERVER_PORT / EVAL_WEB_PORT)`);
    if (!Number.isInteger(p) || p < 1024 || p > 65535) throw new Error(`${name} ${p} is not a usable port`);
  }
  if (opts.port === opts.webPort) throw new Error('server port and web port must differ');
  const data = path.resolve(opts.dataDir).toLowerCase();
  const users = path.join(REPO_ROOT, 'data').toLowerCase();
  if (data === users || data.startsWith(users + path.sep)) throw new Error(`data dir ${opts.dataDir} is inside the repo's data/ folder`);
}

function tsxLoader(): string {
  return pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm')).href;
}

async function waitHealthy(port: number, child: ChildProcess, logFile: string, timeoutMs = 60_000): Promise<void> {
  const t0 = Date.now();
  let exited: number | null = null;
  child.once('exit', (code) => (exited = code ?? -1));
  while (Date.now() - t0 < timeoutMs) {
    if (exited !== null) throw new Error(`the server exited with code ${exited} before it was ready (see ${logFile})`);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`the server did not become healthy within ${timeoutMs / 1000}s (see ${logFile})`);
}

function killTree(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.pid === undefined || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    if (process.platform === 'win32') {
      // child.kill() on Windows is a hard kill of the server only: its claude.exe children would be orphaned.
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on('error', () => child.kill());
    } else {
      child.kill('SIGTERM');
    }
    setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 8000).unref();
  });
}

/** The environment of the isolated server: ports, data dir, and the two eval-only switches (protocol variant, plain agents) set or cleared. */
export function serverEnv(opts: Pick<ServerOptions, 'dataDir' | 'port' | 'webPort' | 'variantFile' | 'plain' | 'scratchDir' | 'appPort'>, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...base,
    CONSOLE_PORT: String(opts.port),
    CONSOLE_WEB_PORT: String(opts.webPort),
    CONSOLE_DATA_DIR: opts.dataDir,
    LOG_LEVEL: base.EVAL_SERVER_LOG_LEVEL ?? 'warn',
    // An agent that installs its own Playwright must not garbage-collect the browser build the console's check helper uses
    // (2026-11-10: a `pip install playwright` + `playwright install` in a fixit-live run removed chromium_headless_shell-1248).
    PLAYWRIGHT_SKIP_BROWSER_GC: '1',
  };
  if (opts.plain) env.CONSOLE_PLAIN_AGENTS = '1';
  else delete env.CONSOLE_PLAIN_AGENTS;
  if (opts.variantFile) env.CONSOLE_PROTOCOL_VARIANT_FILE = path.resolve(opts.variantFile);
  else delete env.CONSOLE_PROTOCOL_VARIANT_FILE;
  if (opts.scratchDir) {
    const scratch = path.resolve(opts.scratchDir);
    env.TMP = scratch;
    env.TEMP = scratch;
    env.TMPDIR = scratch;
  }
  if (opts.appPort !== undefined) env.EVAL_APP_PORT = String(opts.appPort);
  return env;
}

export async function startServer(opts: ServerOptions): Promise<ServerHandle> {
  assertIsolated(opts);
  fs.mkdirSync(opts.dataDir, { recursive: true });
  if (opts.scratchDir) fs.mkdirSync(opts.scratchDir, { recursive: true });
  fs.mkdirSync(path.dirname(opts.logFile), { recursive: true });
  const entry = opts.fake ? path.join(REPO_ROOT, 'evals', 'subagents', 'fake-server.ts') : path.join(REPO_ROOT, 'server', 'src', 'index.ts');
  const env = serverEnv(opts);

  const log = fs.openSync(opts.logFile, 'a');
  const child = spawn(process.execPath, ['--import', tsxLoader(), entry], { cwd: REPO_ROOT, env, stdio: ['ignore', log, log], windowsHide: true });
  child.on('error', (err) => fs.writeSync(log, `spawn error: ${err.message}\n`));
  await waitHealthy(opts.port, child, opts.logFile);

  const client = new ConsoleClient(opts.port, opts.webPort);
  await client.fetchSecret();
  return {
    client,
    pid: child.pid,
    async stop() {
      client.close();
      // Stop every agent process first so none is left behind if the kill below misses a child.
      await client.api('POST', '/api/agents/pause-all', {}).catch(() => undefined);
      await killTree(child);
      fs.closeSync(log);
    },
  };
}
