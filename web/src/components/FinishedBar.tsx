import '../styles/shelf.css';
import type { AgentSummary } from '@console/shared';
import { reviveAgent } from '../lib/agentActions';
import { useShelf } from '../state/shelfStore';

/**
 * Replaces the composer in a finished agent's chat (mockup .ro-bar): the transcript stays readable, writing needs a Revive first.
 * Mount: where AgentPanel renders `<Composer agent={agent} />`, render `agent.finished ? <FinishedBar agent={agent} /> : <Composer agent={agent} />`.
 */
export function FinishedBar({ agent }: { agent: AgentSummary }) {
  const id = agent.config.id;
  const busy = useShelf((s) => id in s.busy);
  return (
    <div className="fin-bar" role="status">
      <span>Finished · Revive to continue</span>
      <button type="button" className="btn solid" disabled={busy} onClick={() => void reviveAgent(id)}>
        Revive
      </button>
    </div>
  );
}
