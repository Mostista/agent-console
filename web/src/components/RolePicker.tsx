import { MAX_CUSTOM_ROLE, type AgentRole } from '@console/shared';
import { PICKER_ROLES, ROLE_INFO } from '../lib/models';

interface Props {
  role: AgentRole;
  customRole: string;
  onRole: (role: AgentRole) => void;
  onCustomRole: (name: string) => void;
}

/** The four roles as clickable rows with their one-line explanation; "None" shows a field for a custom role name. */
export function RolePicker({ role, customRole, onRole, onCustomRole }: Props) {
  return (
    <>
      <div className="hints" role="radiogroup" aria-label="Role">
        {PICKER_ROLES.map((r) => (
          <button key={r} type="button" role="radio" aria-checked={r === role} className={`hint${r === role ? ' on' : ''}`} onClick={() => onRole(r)}>
            <span className="n">{ROLE_INFO[r].label}</span>
            <span className="d">{ROLE_INFO[r].description}</span>
          </button>
        ))}
      </div>
      {role === 'none' && (
        <input
          className="txt role-name"
          value={customRole}
          maxLength={MAX_CUSTOM_ROLE}
          placeholder="Role name, e.g. Scribe (optional)"
          aria-label="Custom role name"
          autoComplete="off"
          onChange={(e) => onCustomRole(e.target.value)}
        />
      )}
    </>
  );
}
