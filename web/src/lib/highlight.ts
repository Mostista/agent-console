/**
 * Syntax highlighting for code blocks. highlight.js core plus a handful of languages, loaded on first use as a separate
 * chunk so the main bundle does not grow. Until it has loaded (a few ms after the first code block) blocks render plain;
 * `useHighlightVersion` makes markdown re-render once the highlighter is ready.
 */
import { useSyncExternalStore } from 'react';
import type { HLJSApi } from 'highlight.js';

let hljs: HLJSApi | null = null;
let loading: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();

/** Names the fence info may use, mapped to the registered language (hljs aliases cover most of these already). */
const ALIASES: Record<string, string> = { jsonc: 'json', json5: 'json', console: 'bash', terminal: 'bash', cmd: 'dos', bat: 'dos', html: 'xml', vue: 'xml', toml: 'ini' };

export function ensureHighlighter(): void {
  if (loading) return;
  loading = (async () => {
    const [core, js, ts, json, bash, ps, py, css, xml, yaml, diff, sql, md, rust, go, java, c, cpp, cs, dos, ini] = await Promise.all([
      import('highlight.js/lib/core'),
      import('highlight.js/lib/languages/javascript'),
      import('highlight.js/lib/languages/typescript'),
      import('highlight.js/lib/languages/json'),
      import('highlight.js/lib/languages/bash'),
      import('highlight.js/lib/languages/powershell'),
      import('highlight.js/lib/languages/python'),
      import('highlight.js/lib/languages/css'),
      import('highlight.js/lib/languages/xml'),
      import('highlight.js/lib/languages/yaml'),
      import('highlight.js/lib/languages/diff'),
      import('highlight.js/lib/languages/sql'),
      import('highlight.js/lib/languages/markdown'),
      import('highlight.js/lib/languages/rust'),
      import('highlight.js/lib/languages/go'),
      import('highlight.js/lib/languages/java'),
      import('highlight.js/lib/languages/c'),
      import('highlight.js/lib/languages/cpp'),
      import('highlight.js/lib/languages/csharp'),
      import('highlight.js/lib/languages/dos'),
      import('highlight.js/lib/languages/ini'),
    ]);
    const h = core.default;
    h.registerLanguage('javascript', js.default);
    h.registerLanguage('typescript', ts.default);
    h.registerLanguage('json', json.default);
    h.registerLanguage('bash', bash.default);
    h.registerLanguage('powershell', ps.default);
    h.registerLanguage('python', py.default);
    h.registerLanguage('css', css.default);
    h.registerLanguage('xml', xml.default);
    h.registerLanguage('yaml', yaml.default);
    h.registerLanguage('diff', diff.default);
    h.registerLanguage('sql', sql.default);
    h.registerLanguage('markdown', md.default);
    h.registerLanguage('rust', rust.default);
    h.registerLanguage('go', go.default);
    h.registerLanguage('java', java.default);
    h.registerLanguage('c', c.default);
    h.registerLanguage('cpp', cpp.default);
    h.registerLanguage('csharp', cs.default);
    h.registerLanguage('dos', dos.default);
    h.registerLanguage('ini', ini.default);
    hljs = h;
    version += 1;
    for (const fn of listeners) fn();
  })().catch(() => {
    loading = null; // try again the next time a block renders
  });
}

/** Cache of finished results; code blocks re-render on every streamed chunk and on every message update. */
const cache = new Map<string, string | null>();
const CACHE_MAX = 300;
/** Past this size highlighting costs more than it helps. */
const MAX_CHARS = 30_000;

/** Highlighted HTML (already escaped) for a block, or null when the language is unknown, empty or the highlighter is not loaded yet. */
export function highlightCode(code: string, lang: string): string | null {
  const name = lang.trim().toLowerCase();
  if (name === '' || code.length > MAX_CHARS) return null;
  ensureHighlighter();
  if (hljs === null) return null;
  const key = `${name}\u0000${code}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const language = hljs.getLanguage(ALIASES[name] ?? name) ? (ALIASES[name] ?? name) : null;
  let html: string | null = null;
  if (language) {
    try {
      html = hljs.highlight(code, { language, ignoreIllegals: true }).value;
    } catch {
      html = null;
    }
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, html);
  return html;
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** Changes once, when the highlighter finishes loading. */
export function useHighlightVersion(): number {
  return useSyncExternalStore(subscribe, () => version);
}
