import type { ServerMessage } from '@console/shared';

/** The slice of a WebSocket the hub needs. readyState 1 is OPEN. */
export interface HubClient {
  readyState: number;
  send(data: string): void;
}

const OPEN = 1;

/** Fan-out of server messages to all connected /ws clients. */
export class Hub {
  private readonly clients = new Set<HubClient>();

  add(client: HubClient): void {
    this.clients.add(client);
  }

  remove(client: HubClient): void {
    this.clients.delete(client);
  }

  get size(): number {
    return this.clients.size;
  }

  broadcast(message: ServerMessage): void {
    if (this.clients.size === 0) return;
    const data = JSON.stringify(message);
    for (const client of this.clients) {
      if (client.readyState !== OPEN) continue;
      try {
        client.send(data);
      } catch {
        this.clients.delete(client);
      }
    }
  }

  /** Sends to one client only (used for the snapshot on connect). */
  sendTo(client: HubClient, message: ServerMessage): void {
    if (client.readyState === OPEN) client.send(JSON.stringify(message));
  }
}
