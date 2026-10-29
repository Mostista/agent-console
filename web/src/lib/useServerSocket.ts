import { useEffect, useState } from 'react';
import type { ServerMessage } from '@console/shared';
import { backoffMs, wsUrl, type ConnectionState } from './ws';

/** Connects to /ws, reconnects with backoff, and reports connection state. */
export function useServerSocket(onMessage?: (m: ServerMessage) => void): ConnectionState {
  const [state, setState] = useState<ConnectionState>('connecting');

  useEffect(() => {
    let ws: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let disposed = false;

    const connect = () => {
      setState('connecting');
      ws = new WebSocket(wsUrl(window.location));
      ws.onopen = () => {
        attempt = 0;
        setState('open');
      };
      ws.onmessage = (e) => {
        try {
          onMessage?.(JSON.parse(String(e.data)) as ServerMessage);
        } catch {
          /* ignore malformed frames */
        }
      };
      ws.onclose = () => {
        if (disposed) return;
        setState('closed');
        timer = setTimeout(connect, backoffMs(attempt++));
      };
    };
    connect();

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      ws?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return state;
}
