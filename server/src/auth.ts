import crypto from 'node:crypto';

/**
 * Who may use the user's side of the API (everything except /api/console, which has per-agent tokens).
 *
 * - A per-run secret, generated at start and served by GET /api/session only to requests that come through the web app's
 *   own origin (Host `127.0.0.1:<web port>` or `localhost:<web port>`, which is what the Vite proxy forwards). The web app
 *   sends it in the `x-console-secret` header on every change.
 * - Every request must have a Host that is this server or the web app on loopback (stops DNS rebinding), and an Origin,
 *   when the browser sent one, that is the web app's origin (stops other web pages from using the API).
 * - An agent's console token is not a user credential and is not accepted here.
 *
 * Limit: this protects against web pages and against agents' console tokens. A process on this machine that can run
 * `curl` against the web port can still fetch the session secret, as any local program of the same user could.
 */
export interface UserAuthOptions {
  /** Fixed secret (tests). Default: random. */
  secret?: string;
  /** Port of this API server. */
  apiPort: number;
  /** Port of the Vite web app. */
  webPort: number;
}

const HOSTS = ['127.0.0.1', 'localhost'] as const;

export class UserAuth {
  readonly secret: string;
  private readonly hosts: Set<string>;
  private readonly webHosts: Set<string>;
  private readonly origins: Set<string>;

  constructor(options: UserAuthOptions) {
    this.secret = options.secret ?? crypto.randomBytes(32).toString('hex');
    this.webHosts = new Set(HOSTS.map((h) => `${h}:${options.webPort}`));
    this.hosts = new Set([...this.webHosts, ...HOSTS.map((h) => `${h}:${options.apiPort}`)]);
    this.origins = new Set(HOSTS.map((h) => `http://${h}:${options.webPort}`));
  }

  /** The Host header names this server or the web app on loopback. */
  hostAllowed(host: string | undefined): boolean {
    return host !== undefined && this.hosts.has(host.toLowerCase());
  }

  /** The Host header names the web app (the only place the session secret is served to). */
  webHostAllowed(host: string | undefined): boolean {
    return host !== undefined && this.webHosts.has(host.toLowerCase());
  }

  /** An Origin header, when present, must be the web app's. */
  originAllowed(origin: string): boolean {
    return this.origins.has(origin.toLowerCase());
  }

  /** Constant-time check of the `x-console-secret` header. */
  secretOk(header: string | string[] | undefined): boolean {
    if (typeof header !== 'string' || header === '') return false;
    const a = Buffer.from(header);
    const b = Buffer.from(this.secret);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
}
