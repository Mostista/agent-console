import { useEffect } from 'react';
import { useStore } from '../state/store';
import { Icon } from './Icon';

export function Toast() {
  const toast = useStore((s) => s.toast);
  const show = useStore((s) => s.showToast);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => show(null), 6000);
    return () => clearTimeout(t);
  }, [toast, show]);
  if (!toast) return null;
  return (
    <div className="toast" role="alert">
      <span>{toast}</span>
      <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => show(null)}>
        <Icon name="x" />
      </button>
    </div>
  );
}
