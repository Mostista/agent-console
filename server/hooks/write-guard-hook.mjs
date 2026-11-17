#!/usr/bin/env node
// PreToolUse hook (matcher "Bash"): project files are changed with the Write and Edit tools, which the console tracks (owns,
// reports), never through the shell. This hook refuses a Bash command that writes a file's content (a redirect or `tee` into a
// file outside the temp folder, `sed -i`, `perl -i`, `patch`) or starts another Claude (`claude -p`, `--print`, `--resume`).
// Env: CONSOLE_ROLE (`orchestrator` picks the orchestrator's wording). A refusal: exit 2, the reason on stderr (the model reads it).
// Any error: no output, exit 0, never block the tool call.
//
// Deliberately allowed (judgement calls, see write-guard.test.ts):
// - `2> file` (stderr into a file): the spec ignores it; it is error capture, not editing.
// - File management (`cp`, `mv`, `rm`, `mkdir`, `touch`) and downloads (`curl -o`, `wget -O`): they do not edit a file's content
//   in place, and a download is not a redirect.
// - Text inside quotes is not shell syntax, so `bash -c "echo x > f"` or `node -e "fs.writeFileSync(...)"` pass: this guard is a
//   nudge towards the tracked tools, not a sandbox. Command substitutions `$(...)` and backticks are real commands, also inside
//   double quotes, and are checked.
// - `claude` only counts as the command word (after prefixes such as `env`, `npx`, `xargs`): `echo claude -p` is text.
// - A redirect target held in a variable (`> "$out"`) cannot be resolved and is refused, except the temp-folder variables and
//   `$(mktemp ...)`.
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The system temp folder with forward slashes: what a refusal tells the agent to use instead. */
export const SCRATCH_DIR = os.tmpdir().split(String.fromCharCode(92)).join('/');

export const ORCHESTRATOR_REASON =
  '[console] You do not change project files: hand this change to a worker (spawn, or message the worker that owns the file). Scratch files for your own checks go in the system temp folder:';
export const WORKER_REASON =
  '[console] Change files with the Write and Edit tools (the console tracks who owns which file through them). Output you only need to look at can go to the system temp folder:';

// ---------------------------------------------------------------- lexer

/**
 * Splits shell text into words, operators and redirects. Quoted text becomes part of a word (never an operator), here-document
 * bodies are skipped, arithmetic `((...))` / `$((...))` is skipped, and `$(...)`, backticks and process substitutions are lexed on
 * their own (pushed to `subs`, checked like top-level commands). `stopAtParen`: stop at the `)` that closes a `$(`.
 */
function lex(s, start, stopAtParen, subs) {
  const tokens = [];
  const heredocs = [];
  let word = null;
  let dbl = false; // inside [[ ... ]]: < and > compare strings
  let depth = 0;
  let i = start;

  const startWord = () => { if (!word) word = { t: 'word', v: '', raw: '', quoted: false, procsub: false }; };
  const add = (v, raw = v) => { startWord(); word.v += v; word.raw += raw; };
  const endWord = () => {
    if (!word) return;
    const w = word;
    word = null;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.t === 'redir' && (prev.op === '<<' || prev.op === '<<-')) heredocs.push({ delim: w.v, strip: prev.op === '<<-' });
    if (!w.quoted && w.raw === '[[') dbl = true;
    else if (!w.quoted && w.raw === ']]') dbl = false;
    tokens.push(w);
  };
  const nested = (from) => {
    const r = lex(s, from, true, subs);
    subs.push(r.tokens);
    return r.end; // index of the closing ')' (or s.length)
  };

  while (i < s.length) {
    const c = s[i];
    const n = s[i + 1];
    if (c === '\\') {
      if (n === '\n') { i += 2; continue; }
      if (n === '\r' && s[i + 2] === '\n') { i += 3; continue; }
      if (n === undefined) { add('\\'); i++; continue; }
      add(n, c + n);
      i += 2;
      continue;
    }
    if (c === "'") {
      const j = s.indexOf("'", i + 1);
      const end = j < 0 ? s.length : j;
      add(s.slice(i + 1, end), s.slice(i, end + 1));
      word.quoted = true;
      i = end + 1;
      continue;
    }
    if (c === '$' && n === "'") {
      let j = i + 2;
      while (j < s.length && s[j] !== "'") j += s[j] === '\\' ? 2 : 1;
      add(s.slice(i + 2, Math.min(j, s.length)), s.slice(i, j + 1));
      word.quoted = true;
      i = j + 1;
      continue;
    }
    if (c === '"') {
      i = lexDouble(s, i, add, nested, subs);
      word.quoted = true;
      continue;
    }
    if (c === '`') {
      const end = backtick(s, i, subs);
      add(s.slice(i, end + 1));
      i = end + 1;
      continue;
    }
    if (c === '$' && n === '(') {
      const end = s[i + 2] === '(' ? arithmeticEnd(s, i + 1) : nested(i + 2);
      add(s.slice(i, end + 1));
      i = end + 1;
      continue;
    }
    if ((c === '<' || c === '>') && n === '(' && !dbl) {
      endWord();
      const end = nested(i + 2);
      add(s.slice(i, end + 1));
      word.procsub = true;
      i = end + 1;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') { endWord(); i++; continue; }
    if (c === '\n') {
      endWord();
      tokens.push({ t: 'op', v: '\n' });
      dbl = false;
      i++;
      if (heredocs.length > 0) i = skipHeredocs(s, i, heredocs.splice(0));
      continue;
    }
    if (c === '#' && !word) {
      while (i < s.length && s[i] !== '\n') i++;
      continue;
    }
    if (dbl && word && word.raw === ']]' && '<>&|();'.includes(c)) endWord();
    if (dbl && '<>&|()'.includes(c)) { add(c); i++; continue; }
    if (c === '(') {
      if (n === '(' && !word) { i = arithmeticEnd(s, i) + 1; continue; }
      endWord();
      tokens.push({ t: 'op', v: '(' });
      depth++;
      i++;
      continue;
    }
    if (c === ')') {
      endWord();
      if (depth === 0 && stopAtParen) return { tokens, end: i };
      if (depth > 0) depth--;
      tokens.push({ t: 'op', v: ')' });
      i++;
      continue;
    }
    if (c === ';') {
      endWord();
      dbl = false;
      tokens.push({ t: 'op', v: ';' });
      i += n === ';' ? 2 : 1;
      continue;
    }
    if (c === '&') {
      endWord();
      if (n === '&') { tokens.push({ t: 'op', v: '&&' }); i += 2; continue; }
      if (n === '>') {
        const append = s[i + 2] === '>';
        tokens.push({ t: 'redir', op: append ? '&>>' : '&>', fd: null });
        i += append ? 3 : 2;
        continue;
      }
      tokens.push({ t: 'op', v: '&' });
      i++;
      continue;
    }
    if (c === '|') {
      endWord();
      if (n === '|') { tokens.push({ t: 'op', v: '||' }); i += 2; continue; }
      tokens.push({ t: 'op', v: '|' });
      i += n === '&' ? 2 : 1;
      continue;
    }
    if (c === '>' || c === '<') {
      let fd = null;
      if (word && !word.quoted && /^\d+$/.test(word.raw)) { fd = word.raw; word = null; } else endWord();
      let op;
      if (c === '>') {
        if (n === '>') op = '>>';
        else if (n === '&') op = '>&';
        else if (n === '|') op = '>|';
        else op = '>';
      } else if (n === '<') {
        op = s[i + 2] === '<' ? '<<<' : s[i + 2] === '-' ? '<<-' : '<<';
      } else if (n === '&') op = '<&';
      else if (n === '>') op = '<>';
      else op = '<';
      tokens.push({ t: 'redir', op: op === '>|' ? '>' : op, fd });
      i += op.length;
      continue;
    }
    add(c);
    i++;
  }
  endWord();
  return { tokens, end: s.length };
}

/** A double-quoted string from s[i] === '"': adds its text to the current word, lexes `$(...)` and backticks inside. Returns the index after the closing quote. */
function lexDouble(s, i, add, nested, subs) {
  let j = i + 1;
  add('', '"');
  while (j < s.length && s[j] !== '"') {
    const c = s[j];
    if (c === '\\' && j + 1 < s.length) {
      const n = s[j + 1];
      if (n === '\n') { j += 2; continue; }
      add('"\\$`'.includes(n) ? n : c + n, c + n);
      j += 2;
      continue;
    }
    if (c === '$' && s[j + 1] === '(') {
      const end = s[j + 2] === '(' ? arithmeticEnd(s, j + 1) : nested(j + 2);
      add(s.slice(j, end + 1));
      j = end + 1;
      continue;
    }
    if (c === '`') {
      const end = backtick(s, j, subs);
      add(s.slice(j, end + 1));
      j = end + 1;
      continue;
    }
    add(c);
    j++;
  }
  add('', '"');
  return j + 1;
}

/** The index of the backtick that closes the one at s[i]; its content is lexed into `subs`. */
function backtick(s, i, subs) {
  let j = i + 1;
  while (j < s.length && s[j] !== '`') j += s[j] === '\\' ? 2 : 1;
  subs.push(lex(s.slice(i + 1, Math.min(j, s.length)), 0, false, subs).tokens);
  return Math.min(j, s.length);
}

/** From the first '(' of `((`, the index of the ')' that closes it (arithmetic: never checked). */
function arithmeticEnd(s, i) {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '(') depth++;
    else if (s[j] === ')' && --depth === 0) return j;
  }
  return s.length;
}

/** Skips the bodies of the here-documents opened on the line that just ended; returns the index after the last delimiter line. */
function skipHeredocs(s, i, docs) {
  for (const doc of docs) {
    while (i < s.length) {
      const nl = s.indexOf('\n', i);
      let line = s.slice(i, nl < 0 ? s.length : nl).replace(/\r$/, '');
      if (doc.strip) line = line.replace(/^\t+/, '');
      i = nl < 0 ? s.length : nl + 1;
      if (line.trim() === doc.delim) break;
    }
  }
  return i;
}

// ---------------------------------------------------------------- rules

const WRITE_OPS = new Set(['>', '>>', '&>', '&>>', '>&']);
const DEVICE = /^(\/dev\/(null|stdout|stderr|tty|fd\/\d+)|nul)$/i;
const TEMP_VAR = /^(\$\{?(TMPDIR|TEMP|TMP)\}?|%(TEMP|TMP)%)(?![A-Za-z0-9_])/i;
/** Words skipped before the command word; the value says whether flags (words starting with -) after it are skipped too. */
const PREFIXES = new Map([
  ['!', false], ['{', false], ['then', false], ['do', false], ['else', false], ['elif', false], ['if', false], ['while', false],
  ['until', false], ['time', true], ['sudo', true], ['env', true], ['command', true], ['builtin', false], ['exec', true],
  ['nohup', false], ['nice', true], ['npx', true], ['xargs', true], ['timeout', true],
]);

/** A redirect or tee target that is not a project file: a device, a process substitution, the temp folder. */
function harmless(w) {
  if (w.procsub) return true;
  const v = w.v.trim();
  if (v === '' || DEVICE.test(v)) return true;
  // Also judged as typed (quotes removed, backslashes kept): an unquoted `%TEMP%\x` or `C:\...\Temp\x` means the temp folder,
  // even though bash would drop the backslashes.
  return [v, shown(w).trim()].some((t) => {
    const fwd = t.split('\\').join('/');
    return fwd.startsWith('/tmp/') || fwd.toLowerCase().includes('/temp/') || TEMP_VAR.test(t) || t.startsWith('$(mktemp');
  });
}

function shown(w) { return w.raw.replace(/["']/g, ''); }
const base = (w) => w.v.split(/[\\/]/).pop().toLowerCase();

/** Index of the command word in `words` at or after `from`, skipping assignments and prefix words. */
function commandIndex(words, from = 0) {
  let i = from;
  while (i < words.length) {
    const w = words[i];
    if (!w.quoted && /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(w.raw)) { i++; continue; }
    const p = PREFIXES.get(w.raw);
    if (p === undefined) return i;
    i++;
    if (p) while (i < words.length && words[i].v.startsWith('-')) i++;
    if (w.raw === 'timeout' && i < words.length) i++; // the duration
  }
  return -1;
}

/** Whether a short-option cluster (`-ni`, `-pi`, `-i.bak`) holds `i` before an option that takes the rest of the word. */
function clusterHasI(v, takesRest) {
  if (!v.startsWith('-') || v.startsWith('--')) return false;
  for (const ch of v.slice(1)) {
    if (ch === 'i') return true;
    if (takesRest.includes(ch)) return false;
  }
  return false;
}

/** The violation of the command whose word is words[at], or null. */
function checkCommand(words, at) {
  const name = base(words[at]);
  const rest = words.slice(at + 1);
  if (name === 'claude' || name === 'claude.exe') {
    if (rest.some((w) => w.v === '-p' || w.v === '--print' || w.v === '--resume' || w.v.startsWith('--resume=') || w.v.startsWith('--print='))) {
      return { kind: 'claude', target: shown(words[at]) };
    }
  }
  if (name === 'sed' && rest.some((w) => w.v.startsWith('--in-place') || clusterHasI(w.v, 'efl'))) return { kind: 'in-place', target: 'sed -i' };
  if (name === 'perl' && rest.some((w) => clusterHasI(w.v, 'eEMmIxdDCF'))) return { kind: 'in-place', target: 'perl -i' };
  if (name === 'patch') return { kind: 'in-place', target: 'patch' };
  if (name === 'tee') {
    const file = rest.find((w) => !(w.v.startsWith('-') && w.v.length > 1) && !harmless(w));
    if (file) return { kind: 'tee', target: shown(file) };
  }
  // find ... -exec sed -i {} ;
  const exec = rest.findIndex((w) => w.v === '-exec' || w.v === '-execdir' || w.v === '-ok');
  if (exec >= 0) {
    const sub = commandIndex(rest, exec + 1);
    if (sub >= 0) return checkCommand(rest, sub);
  }
  return null;
}

/** The first violation in one token list (commands split at every operator), or null. */
function checkTokens(tokens) {
  let words = [];
  const flush = () => {
    const at = commandIndex(words);
    const found = at >= 0 ? checkCommand(words, at) : null;
    words = [];
    return found;
  };
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.t === 'op') {
      const found = flush();
      if (found) return found;
      continue;
    }
    if (tok.t === 'word') { words.push(tok); continue; }
    const target = tokens[i + 1]?.t === 'word' ? tokens[++i] : null;
    if (!WRITE_OPS.has(tok.op) || target === null) continue;
    if (tok.fd === '2' && (tok.op === '>' || tok.op === '>>')) continue; // stderr into a file: ignored
    if (tok.op === '>&' && /^\d*-?$/.test(target.v)) continue; // fd duplication: >&2, 2>&1, >&-
    if (!harmless(target)) return { kind: 'redirect', target: shown(target) };
  }
  return flush();
}

/**
 * Null when the Bash command may run, else the first violation: `{ kind: 'redirect' | 'tee' | 'in-place' | 'claude', target }`.
 * Pure: no I/O.
 */
export function findWrite(command) {
  if (typeof command !== 'string' || command.trim() === '') return null;
  const subs = [];
  const { tokens } = lex(command, 0, false, subs);
  const found = checkTokens(tokens);
  if (found) return found;
  for (const sub of subs) {
    const f = checkTokens(sub);
    if (f) return f;
  }
  return null;
}

/** One line naming what was found. */
export function describeWrite(found) {
  switch (found.kind) {
    case 'redirect': return `(refused: redirect into ${found.target})`;
    case 'tee': return `(refused: tee into ${found.target})`;
    case 'in-place': return `(refused: in-place edit with ${found.target})`;
    case 'claude': return `(refused: starts another Claude with ${found.target})`;
    default: return '(refused)';
  }
}

/** The full stderr text for a violation, by role. */
export function reasonFor(found, role) {
  return `${role === 'orchestrator' ? ORCHESTRATOR_REASON : WORKER_REASON} ${SCRATCH_DIR}\n${describeWrite(found)}\n`;
}

function main() {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => (raw += d));
  process.stdin.on('end', () => {
    let reason = null;
    try {
      const input = JSON.parse(raw);
      if (input?.tool_name !== 'Bash') return;
      const found = findWrite(input.tool_input?.command);
      if (found) reason = reasonFor(found, process.env.CONSOLE_ROLE);
    } catch { /* never block the tool call */ }
    if (reason === null) return;
    process.stderr.write(reason, () => process.exit(2));
  });
}

// Run only as a script, so tests can import the functions above without reading stdin.
let isMain = false;
try { isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url); } catch { /* imported */ }
if (isMain) main();
