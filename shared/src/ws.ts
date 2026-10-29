import type { AgentStatus } from './agent.js';
import type { CliRawEvent } from './cli-events.js';

/** Messages the server pushes to the browser over /ws. */
export type ServerMessage =
  | { type: 'hello'; serverTime: string; version: string }
  | { type: 'agent_status'; status: AgentStatus }
  | { type: 'agent_event'; agentId: string; generation: number; event: CliRawEvent }
  | {
      type: 'usage';
      /** 0..1, from rate_limit_event unifiedWindows */
      fiveHour: number | null;
      sevenDay: number | null;
      sevenDayResetsAt: string | null;
      pastHourTokens: number;
    }
  | { type: 'error'; message: string };

export type ServerMessageType = ServerMessage['type'];

export interface HealthResponse {
  ok: true;
  version: string;
  time: string;
}
