/** Number, time and name formatting for the UI. All pure. */

/** 842 -> "842", 12400 -> "12.4k", 100000 -> "100k", 1260000 -> "1.26M". */
export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  const v = Math.round(n);
  if (v < 1000) return String(v);
  const trim = (s: string) => s.replace(/\.?0+$/, '');
  if (v < 999_500) {
    const k = v / 1000;
    return `${k < 100 ? trim(k.toFixed(1)) : String(Math.round(k))}k`;
  }
  const m = v / 1_000_000;
  return `${m < 10 ? trim(m.toFixed(2)) : m < 100 ? trim(m.toFixed(1)) : String(Math.round(m))}M`;
}

/** 0.2s, 4.3s, 12s, 2m 05s, 1h 03m. Null stays empty. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '';
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const pad = (x: number) => String(x).padStart(2, '0');
  if (s < 3600) return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
  return `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`;
}

/** Local HH:MM (24h) for an ISO timestamp; empty when unparsable. */
export function formatClock(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** Short local weekday ("Mon") of an ISO timestamp; empty when unparsable. */
export function formatWeekday(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : WEEKDAYS[new Date(t).getDay()]!;
}

/** Utilization 0..1 as a whole percent, clamped to 0..100. */
export function formatPercent(fraction: number): number {
  if (!Number.isFinite(fraction)) return 0;
  return Math.max(0, Math.min(100, Math.round(fraction * 100)));
}

/** "claude-opus-5-5" -> "opus-5.5". Unknown shapes only lose the "claude-" prefix. */
export function shortModel(id: string): string {
  const m = /^claude-(.+?)-(\d+)-(\d+)$/.exec(id);
  if (m) return `${m[1]}-${m[2]}.${m[3]}`;
  return id.replace(/^claude-/, '');
}

/** "1 agent", "3 agents". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** One-line summary of a tool call's input for the collapsed card header. */
export function toolArgSummary(name: string, input: Record<string, unknown>): string {
  const str = (k: string): string | null => (typeof input[k] === 'string' && input[k] !== '' ? (input[k] as string) : null);
  const firstLine = (s: string) => s.split('\n', 1)[0] ?? s;
  switch (name) {
    case 'Bash':
      return firstLine(str('command') ?? '');
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return str('file_path') ?? str('notebook_path') ?? '';
    case 'Glob':
      return [str('pattern'), str('path')].filter(Boolean).join(' · ');
    case 'Grep':
      return [str('pattern'), str('path')].filter(Boolean).join(' · ');
    default: {
      for (const v of Object.values(input)) if (typeof v === 'string' && v !== '') return firstLine(v);
      const json = JSON.stringify(input);
      return json === '{}' ? '' : json;
    }
  }
}
