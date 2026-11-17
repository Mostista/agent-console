import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../state/store';

interface Props {
  id: string;
  value: string | null;
  /** The agent being edited (it cannot report to itself); null on the new agent form. */
  selfId: string | null;
  onChange: (orchestratorId: string | null) => void;
}

/** "Reports to": none, or one of the orchestrators. An agent that is not itself an orchestrator joins that orchestrator's team as a worker. */
export function ReportsToSelect({ id, value, selfId, onChange }: Props) {
  // Ids first (strings compare by value, so useShallow is stable); names are read from the agents map below.
  const ids = useStore(useShallow((s) => s.order.filter((aid) => s.agents[aid]?.config.role === 'orchestrator' && !s.agents[aid]?.finished && aid !== selfId)));
  const names = useStore(useShallow((s) => ids.map((aid) => s.agents[aid]?.config.name ?? aid)));
  const orchestrators = ids.map((aid, i) => ({ id: aid, name: names[i] ?? aid }));
  // An orchestrator that no longer exists still shows up, so the select never lies about the stored value.
  const missing = value !== null && !orchestrators.some((o) => o.id === value);
  return (
    <select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}>
      <option value="">None</option>
      {orchestrators.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
      {missing && <option value={value}>(unknown agent)</option>}
    </select>
  );
}
