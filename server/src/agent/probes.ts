import { spawn } from 'node:child_process';
import dns from 'node:dns';
import { cleanEnv } from './launch.js';

/** How the console finds out that an outage (UsageLimit kind 'signed_out' or 'offline') is over. Injected in tests. */
export interface OutageProbes {
  /** The Claude CLI on this machine is signed in. */
  signedIn(): Promise<boolean>;
  /** The API's host name resolves. */
  online(): Promise<boolean>;
}

/** `claude auth status` gets this long before it counts as signed out. */
export const AUTH_STATUS_TIMEOUT_MS = 15_000;
/** The host the online probe looks up. */
export const API_HOST = 'api.anthropic.com';

/** True only when `claude auth status` printed JSON with `loggedIn: true`. Anything else (logged out, not JSON, empty) is false. */
export function parseAuthStatus(stdout: string): boolean {
  try {
    const value: unknown = JSON.parse(stdout.trim());
    return typeof value === 'object' && value !== null && (value as { loggedIn?: unknown }).loggedIn === true;
  } catch {
    return false;
  }
}

/**
 * Runs `<exe> [...prefixArgs] auth status` (no shell, the env without CLAUDE* / ANTHROPIC* variables, like an agent's) and parses
 * its output. Any error, a time-out or other output: false. It uses no tokens.
 */
export function authStatus(exe: string, prefixArgs: readonly string[] = [], timeoutMs = AUTH_STATUS_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    let out = '';
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(ok);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(exe, [...prefixArgs, 'auth', 'status'], { env: cleanEnv(process.env), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    } catch {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      finish(false);
    }, timeoutMs);
    timer.unref();
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      if (out.length < 64_000) out += chunk;
    });
    child.on('error', () => finish(false));
    child.on('close', () => finish(parseAuthStatus(out)));
  });
}

/** True when the API's host name resolves. */
export async function apiResolves(host = API_HOST): Promise<boolean> {
  try {
    await dns.promises.lookup(host);
    return true;
  } catch {
    return false;
  }
}

/** The probes the server uses: the same claude executable the agents run, and a DNS lookup of the API. */
export function defaultProbes(exe: string, prefixArgs: readonly string[] = []): OutageProbes {
  return { signedIn: () => authStatus(exe, prefixArgs), online: () => apiResolves() };
}
