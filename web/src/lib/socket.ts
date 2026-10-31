import type { ServerMessage } from '@console/shared';
import { emitServerMessage } from './serverEvents';
import { sessionSecret } from './session';
import { backoffMs, wsUrl } from './ws';
import { useStore } from '../state/store';

/** One WebSocket to /ws with auto-reconnect. Feeds the store; on reconnect the store resyncs missed data. */
export class ConsoleSocket {
  private ws: WebSocket | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private stopped = true;
  /** True once a connection was lost or failed: the next open must resync missed data. */
  private lostBefore = false;

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      ws.close();
    }
  }

  /**
   * The server may have restarted with a new UI secret (or refused the handshake): fetch the secret again before reconnecting,
   * so the next action does not go out with the old one. A failed fetch is fine, the next action tries again.
   */
  private async reconnect(lost: WebSocket): Promise<void> {
    await sessionSecret(true).catch(() => undefined);
    if (!this.stopped && this.ws === lost) this.connect();
  }

  private connect(): void {
    const store = useStore.getState();
    store.setConn('connecting');
    const ws = new WebSocket(wsUrl(window.location));
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      useStore.getState().setConn('open');
      if (this.lostBefore) {
        this.lostBefore = false;
        void useStore.getState().resync();
      }
    };
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(String(e.data)) as ServerMessage;
        useStore.getState().handleMessage(msg);
        emitServerMessage(msg);
      } catch {
        /* ignore malformed frames */
      }
    };
    ws.onclose = () => {
      if (this.stopped || this.ws !== ws) return;
      this.lostBefore = true;
      useStore.getState().setConn('closed');
      this.timer = setTimeout(() => void this.reconnect(ws), backoffMs(this.attempt++));
    };
    ws.onerror = () => ws.close();
  }
}
