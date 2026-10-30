/**
 * Markdown to HTML for the chat, with the extras Claude's own chat has: clickable files and folders, code blocks with a
 * language label and a copy button, syntax highlighting, tables in their own scroll box, local images through the server.
 *
 * `html: false` means raw HTML in the model's text is escaped, and every attribute we add is escaped here, so the result is safe
 * for dangerouslySetInnerHTML. Clicks are handled by one delegated listener in Markdown.tsx using the data-* attributes below.
 */
import MarkdownIt, { type Env, type StateCore, type Token } from 'markdown-it';
import { highlightCode } from './highlight';
import { findPathsInText, isImagePath, matchAbsoluteAt, pathFromCode, pathFromHref, pathToFileUrl } from './paths';
import { htmlWithBreaks, htmlWithBreaksInLongWords } from './pathBreaks';

export interface MdEnv {
  /** Folder that relative paths are resolved against (the agent's working folder). */
  cwd: string | null;
  /** Filled by the renderer: image files the text mentions, in order, without duplicates. */
  images?: string[];
  /** Filled by the renderer: true when at least one file or folder link was produced. */
  hasPaths?: boolean;
}

const md = new MarkdownIt({ html: false, linkify: true, breaks: false });
// Bare web addresses become links; "README.md" or "index.py" are not web addresses even though .md and .py are country domains.
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false });

// Allow file: links through validation (they become buttons that ask the server to open the path, never real navigations).
const defaultValidate = md.validateLink.bind(md);
md.validateLink = (url: string) => (/^\s*file:/i.test(url) ? true : defaultValidate(url));

const esc = md.utils.escapeHtml;

// ---- bare paths: claim them before backslash escapes (`C:\Users\moham\.claude`) are processed ----

md.inline.ruler.before('text', 'abspath', (state, silent) => {
  const pos = state.pos;
  const ch = state.src.charCodeAt(pos);
  let start = pos;
  if (ch === 0x3a /* : */) {
    const next = state.src.charCodeAt(pos + 1);
    if (next !== 0x5c && next !== 0x2f) return false;
    start = pos - 1; // the drive letter is already in the pending text
    if (start < 0 || !/[A-Za-z]/.test(state.src[start]!) || !state.pending.endsWith(state.src[start]!)) return false;
  } else if (ch === 0x5c && state.src.charCodeAt(pos + 1) === 0x5c) {
    if (pos > 0 && !/\s/.test(state.src[pos - 1]!)) return false;
  } else {
    return false;
  }
  const hit = matchAbsoluteAt(state.src.slice(0, state.posMax), start);
  if (hit === null) return false;
  if (!silent) {
    if (start < pos) state.pending = state.pending.slice(0, -1);
    const t = state.push('abspath', '', 0);
    t.content = hit;
  }
  state.pos = start + hit.length;
  return true;
});

// ---- core pass: turn paths into links, in text, inline code and link targets ----

const attrs = (path: string, dir: boolean) => `data-fl="1" data-kind="${dir ? 'dir' : 'file'}" data-path="${esc(path)}"`;

function flOpen(path: string, dir: boolean, tokenClass = ''): string {
  return `<span class="fl-wrap"><a class="fl${tokenClass}" ${attrs(path, dir)} href="${esc(pathToFileUrl(path))}" title="${esc(path)}">`;
}

function flClose(path: string): string {
  return `</a><button type="button" class="fl-reveal" data-fl-reveal="1" data-path="${esc(path)}" title="Show in folder" aria-label="Show in folder"></button></span>`;
}

const html = (state: StateCore, content: string): Token => {
  const t = new state.Token('html_inline', '', 0);
  t.content = content;
  return t;
};

function noteImage(env: MdEnv, path: string): void {
  if (!isImagePath(path)) return;
  (env.images ??= []).includes(path) || env.images.push(path);
}

md.core.ruler.after('text_join', 'filelinks', (state) => {
  const env = state.env as unknown as MdEnv;
  const base = env.cwd ?? null;
  for (const block of state.tokens) {
    if (block.type !== 'inline' || !block.children) continue;
    const out: Token[] = [];
    const open: (string | null)[] = []; // per open markdown link: the path it points at, or null for web links
    let depth = 0;
    const mkText = (content: string): Token => {
      const t = new state.Token('text', '', 0);
      t.content = content;
      return t;
    };
    const textWithBreaks = (content: string): Token => {
      const broken = htmlWithBreaksInLongWords(content, esc);
      return broken === null ? mkText(content) : html(state, broken);
    };
    for (const child of block.children) {
      switch (child.type) {
        case 'link_open': {
          depth += 1;
          const ref = pathFromHref(String(child.attrGet('href') ?? ''), base);
          if (ref) {
            open.push(ref.path);
            env.hasPaths = true;
            noteImage(env, ref.path);
            out.push(html(state, flOpen(ref.path, ref.dir)));
          } else {
            open.push(null);
            out.push(child);
          }
          break;
        }
        case 'link_close': {
          depth -= 1;
          const p = open.pop() ?? null;
          out.push(p === null ? child : html(state, flClose(p)));
          break;
        }
        case 'abspath': {
          const ref = pathFromCode(child.content, base);
          if (depth === 0 && ref) {
            env.hasPaths = true;
            noteImage(env, ref.path);
            out.push(html(state, flOpen(ref.path, ref.dir)), html(state, htmlWithBreaks(child.content, esc)), html(state, flClose(ref.path)));
          } else {
            out.push(mkText(child.content));
          }
          break;
        }
        case 'code_inline': {
          const ref = depth === 0 ? pathFromCode(child.content, base) : null;
          if (ref) {
            env.hasPaths = true;
            noteImage(env, ref.path);
            out.push(html(state, flOpen(ref.path, ref.dir, ' fl-code')), html(state, `<code>${htmlWithBreaks(child.content, esc)}</code>`), html(state, flClose(ref.path)));
          } else {
            out.push(child);
          }
          break;
        }
        case 'text': {
          // Text inside a link to a file: it may wrap after a separator, never inside a word.
          if (depth > 0 && open[open.length - 1]) {
            out.push(html(state, htmlWithBreaks(child.content, esc)));
            break;
          }
          const found = depth === 0 ? findPathsInText(child.content, base) : [];
          if (found.length === 0) {
            // A long path-like word that is not a link (e.g. a path with spaces cut off): same wrapping, only for those words.
            const broken = depth === 0 ? htmlWithBreaksInLongWords(child.content, esc) : null;
            out.push(broken === null ? child : html(state, broken));
            break;
          }
          let at = 0;
          for (const f of found) {
            if (f.start > at) out.push(textWithBreaks(child.content.slice(at, f.start)));
            env.hasPaths = true;
            noteImage(env, f.path);
            out.push(html(state, flOpen(f.path, f.dir)), html(state, htmlWithBreaks(f.raw, esc)), html(state, flClose(f.path)));
            at = f.end;
          }
          if (at < child.content.length) out.push(textWithBreaks(child.content.slice(at)));
          break;
        }
        default:
          out.push(child);
      }
    }
    block.children = out;
  }
  return true;
});

// ---- renderers ----

const defaultLinkOpen = md.renderer.rules.link_open;
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx]!.attrSet('target', '_blank');
  tokens[idx]!.attrSet('rel', 'noreferrer noopener');
  return defaultLinkOpen ? defaultLinkOpen(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options);
};

// Images in markdown: a local file goes through the server (the page sets `src` once it has the session secret); a web image is
// not fetched automatically (the model's text could use it to ping a tracker), it is shown as a link instead.
md.renderer.rules.image = (tokens, idx, _options, rawEnv, self) => {
  const env = (rawEnv ?? { cwd: null }) as unknown as MdEnv;
  const t = tokens[idx]!;
  const alt = self.renderInlineAsText(t.children ?? [], md.options, rawEnv ?? {});
  const src = String(t.attrGet('src') ?? '');
  const ref = pathFromHref(src, env.cwd ?? null);
  if (ref && isImagePath(ref.path)) {
    return `<img class="md-img" data-path="${esc(ref.path)}" alt="${esc(alt)}" title="${esc(alt || ref.path)}" loading="lazy">`;
  }
  if (/^https?:\/\//i.test(src)) {
    return `<a href="${esc(src)}" target="_blank" rel="noreferrer noopener">${esc(alt || src)}</a>`;
  }
  return esc(alt);
};

md.renderer.rules.fence = (tokens, idx) => {
  const t = tokens[idx]!;
  const lang = (t.info.trim().split(/\s+/)[0] ?? '').replace(/[^\w+#.-]/g, '');
  const code = t.content.replace(/\n$/, '');
  const hl = highlightCode(code, lang);
  return (
    `<div class="code"><div class="code-head"><span class="code-lang">${esc(lang)}</span>` +
    `<button type="button" class="code-copy" data-copy="1">Copy</button></div>` +
    `<pre><code${hl ? ' class="hljs"' : ''}>${hl ?? esc(code)}</code></pre></div>\n`
  );
};
md.renderer.rules.code_block = md.renderer.rules.fence;

// .tbl is the box (border, edge fades); .tbl-s inside it is what scrolls sideways.
md.renderer.rules.table_open = () => '<div class="tbl"><div class="tbl-s"><table>\n';
md.renderer.rules.table_close = () => '</table></div></div>\n';

export interface Rendered {
  html: string;
  /** Image files mentioned in the text (absolute paths). */
  images: string[];
}

/** Renders text to safe HTML. `cwd` resolves relative paths; leave it null to link absolute paths only. */
export function renderMarkdown(text: string, cwd: string | null): Rendered {
  const env: MdEnv = { cwd, images: [] };
  const out = md.render(text, env as unknown as Env);
  return { html: out, images: env.images ?? [] };
}
