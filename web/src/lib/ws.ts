export type ConnectionState = 'connecting' | 'open' | 'closed';

/** Same-origin WebSocket URL; the Vite dev server proxies /ws to the backend. */
export function wsUrl(loc: { protocol: string; host: string }): string {
  return `${loc.protocol === 'https:' ? 'wss:' : 'ws:'}//${loc.host}/ws`;
}

/** Reconnect delay in ms: 500, 1000, 2000, ... capped at 5000. */
export function backoffMs(attempt: number): number {
  return Math.min(5000, 500 * 2 ** Math.max(0, attempt));
}
