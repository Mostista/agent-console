import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { renameAgent } from '../lib/agentActions';
import { isSpawned } from '../lib/agentView';
import { useMenu } from '../state/menuStore';
import { GRAPH_TAB, useStore } from '../state/store';
import { Icon } from './Icon';

/** Stops an event from reaching the node or tab underneath (clicks, drags, keys). */
const isolate = { onClick: (e: { stopPropagation(): void }) => e.stopPropagation(), onMouseDown: (e: { stopPropagation(): void }) => e.stopPropagation(), onPointerDown: (e: { stopPropagation(): void }) => e.stopPropagation(), onDoubleClick: (e: { stopPropagation(): void }) => e.stopPropagation() };

function RenameField({ id, name }: { id: string; name: string }) {
  const stop = useMenu((s) => s.stopRename);
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const commit = async () => {
    const next = value.trim();
    if (busy.current) return;
    if (next === '' || next === name) {
      stop();
      return;
    }
    busy.current = true;
    const err = await renameAgent(id, next);
    busy.current = false;
    if (err) setError(err);
    else stop();
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      void commit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      stop();
    }
  };
  return (
    <span className="rename" {...isolate}>
      <input
        ref={ref}
        className="rename-in nodrag nopan"
        value={value}
        maxLength={60}
        aria-label="Agent name"
        aria-invalid={error !== null}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
        }}
        onKeyDown={onKey}
        onBlur={() => !busy.current && stop()}
      />
      {error && (
        <span className="rename-err" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

/** An agent's name that turns into a text field while "Rename…" is active. The server's 409 for a name clash shows under the field. */
export function InlineName({ id, className }: { id: string; className?: string }) {
  const name = useStore((s) => s.agents[id]?.config.name ?? '');
  const renaming = useMenu((s) => s.renaming === id);
  const sub = useStore((s) => {
    const c = s.agents[id]?.config;
    return c ? isSpawned(c) : false;
  });
  const parentName = useStore((s) => {
    const p = s.agents[id]?.config.spawnedBy;
    return p ? s.agents[p]?.config.name : undefined;
  });
  if (renaming) return <RenameField id={id} name={name} />;
  // A spawned worker's card (className given: the graph node, not the tab) carries a small "spawned" tag after the name.
  if (sub && className) {
    return (
      <span className={`${className} has-sub`}>
        <span className="n-nm" title={name}>
          {name}
        </span>
        <span className="n-sub" title={`Spawned by ${parentName ?? 'its orchestrator'}`}>
          spawned
        </span>
      </span>
    );
  }
  // The full name is the tooltip: a long one is cut with an ellipsis inside the card.
  return (
    <span className={className} title={name}>
      {name}
    </span>
  );
}

/** The answer bubble for "Ask for a status update". */
export function StatusBubble({ id, floating = false }: { id: string; floating?: boolean }) {
  const pop = useMenu((s) => s.pops[id]);
  const clear = useMenu((s) => s.setPop);
  const name = useStore((s) => s.agents[id]?.config.name ?? '');
  if (!pop) return null;
  return (
    <div className={`spop ${pop.state}${floating ? ' floating' : ''} nodrag nopan nowheel`} role="status" data-pop={id} {...isolate}>
      <div className="spop-head">
        <span className="spop-n">{name}</span>
        <button type="button" className="icon-btn" aria-label="Dismiss" title="Dismiss" onClick={() => clear(id, null)}>
          <Icon name="x" />
        </button>
      </div>
      <div className="spop-t">
        {pop.state === 'loading' ? (
          <span className="dots">
            Asking
            <i />
            <i />
            <i />
          </span>
        ) : (
          pop.text
        )}
      </div>
    </div>
  );
}

/** Bubbles for agents that are on neither the graph (when it is showing) nor a tab: pinned top centre so a reply is never lost. */
export function FloatingBubbles() {
  const pops = useMenu((s) => s.pops);
  const active = useStore((s) => s.active);
  const tabs = useStore((s) => s.tabs);
  const ids = Object.keys(pops).filter((id) => !(active === GRAPH_TAB || tabs.includes(id)));
  if (ids.length === 0) return null;
  return (
    <div className="spop-float">
      {ids.map((id) => (
        <StatusBubble key={id} id={id} floating />
      ))}
    </div>
  );
}
