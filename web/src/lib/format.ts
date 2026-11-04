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

/** Utilization 0..1 as a whole percent, clamped to 0..100. */
export function formatPercent(fraction: number): number {
  if (!Number.isFinite(fraction)) return 0;
  return Math.max(0, Math.min(100, Math.round(fraction * 100)));
}

/** Reset time of the 5-hour window as a local 24h clock time: "resets 14:00". Empty when the time is unknown. */
export function formatResetClock(resetsAt: string | number | null | undefined): string {
  if (resetsAt === null || resetsAt === undefined || resetsAt === '') return '';
  // Epoch seconds (what the CLI reports) are accepted next to the ISO strings the server sends.
  const ms = typeof resetsAt === 'number' ? (resetsAt < 1e12 ? resetsAt * 1000 : resetsAt) : Date.parse(resetsAt);
  if (Number.isNaN(ms)) return '';
  return `resets ${formatClock(new Date(ms).toISOString())}`;
}

/** Whole text of the 5-hour usage cell: "5h 32% · resets 14:00" ("5h --" without data, no reset part without a time). */
export function formatFiveHour(window: { utilization: number; resetsAt: string | number | null } | null | undefined): string {
  if (!window) return '5h --';
  const reset = formatResetClock(window.resetsAt);
  return `5h ${formatPercent(window.utilization)}%${reset ? ` · ${reset}` : ''}`;
}

/** "claude-opus-5-5" -> "opus-5.5". Unknown shapes only lose the "claude-" prefix. */
export function shortModel(id: string): string {
  const m = /^claude-(.+?)-(\d+)-(\d+)$/.exec(id);
  if (m) return `${m[1]}-${m[2]}.${m[3]}`;
  return id.replace(/^claude-/, '');
}

/** Result line after Pause all: "Stopped 3 agents" or "Nothing to pause". */
export function pauseResultText(stopped: number): string {
  return stopped > 0 ? `Stopped ${plural(stopped, 'agent')}` : 'Nothing to pause';
}

/** "1 agent", "3 agents". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Name shown on a tool card: the console's own tools read "console.message" instead of "mcp__console__message". */
export function toolDisplayName(name: string): string {
  return name.startsWith('mcp__console__') ? `console.${name.slice('mcp__console__'.length)}` : name;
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
    case 'mcp__console__message':
      return `to ${str('to') ?? '?'}: ${firstLine(str('text') ?? '')}`;
    case 'mcp__console__request':
      return `${str('kind') ?? 'request'}: ${firstLine(str('title') ?? '')}`;
    case 'mcp__console__milestones': {
      if (Array.isArray(input.set)) return `set ${input.set.length} milestones`;
      const parts: string[] = [];
      if (typeof input.completed === 'number') parts.push(`${input.completed} done`);
      if (Array.isArray(input.done)) parts.push(`done ${input.done.map((i) => `#${Number(i) + 1}`).join(', ')}`);
      if (typeof input.done === 'number') parts.push(`done #${input.done + 1}`);
      if (typeof input.current === 'number') parts.push(`now #${input.current + 1}`);
      return parts.join(' · ');
    }
    case 'mcp__console__board': {
      const parts: string[] = [];
      const count = (v: unknown) => (Array.isArray(v) ? v.length : v === undefined ? 0 : 1);
      if (count(input.add) > 0) parts.push(`add ${count(input.add)}`);
      if (count(input.update) > 0) {
        const ups = (Array.isArray(input.update) ? input.update : [input.update]) as Array<{ id?: unknown; status?: unknown }>;
        parts.push(ups.map((u) => `${typeof u.id === 'string' ? u.id : '?'}${typeof u.status === 'string' ? ` ${u.status}` : ''}`).join(', '));
      }
      if (count(input.drop) > 0) parts.push(`drop ${count(input.drop)}`);
      if (count(input.order) > 0) parts.push('reorder');
      return parts.join(' · ');
    }
    case 'mcp__console__handoff_note':
      return 'saved';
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
