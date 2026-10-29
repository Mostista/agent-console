#!/usr/bin/env node
// PreToolUse hook (matcher "Read"): when Claude reads a LARGE file without offset/limit, return only
// the first READ_GUARD_HEAD lines and tell Claude the file's size plus an outline (symbols with line
// numbers), so it can read just the part it needs. A second whole-file Read of the same file in the
// same session is let through unchanged, so Claude can always get the full file if it really needs it.
// Settings: {"hooks":{"PreToolUse":[{"matcher":"Read","hooks":[{"type":"command","command":"node \"<dir>/read-guard-hook.mjs\""}]}]}}
// Env: READ_GUARD_LINES (default 300), READ_GUARD_HEAD (default 120), FILTER_LOG_DIR (state dir).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_LINES = Number(process.env.READ_GUARD_LINES || 300);
const HEAD = Number(process.env.READ_GUARD_HEAD || 120);
const STATE_ROOT = process.env.FILTER_LOG_DIR || path.join(os.tmpdir(), 'claude-tool-logs');

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (raw += d));
process.stdin.on('end', () => { try { main(JSON.parse(raw)); } catch { /* never block the tool call */ } });

function outline(lines) {
  const syms = [];
  let cls = null;
  lines.forEach((l, i) => {
    let m;
    if ((m = l.match(/^(?:export\s+)?(?:async\s+)?function\s*\*?\s*(\w+)/))) { syms.push(`${m[1]}():${i + 1}`); cls = null; }
    else if ((m = l.match(/^(?:export\s+)?(?:default\s+)?class\s+(\w+)/))) { cls = m[1]; syms.push(`class ${m[1]}:${i + 1}`); }
    else if (cls && (m = l.match(/^\s{2}(?:static\s+|async\s+|get\s+|set\s+)*(\w+)\s*\([^)]*\)\s*\{/)) && !['if', 'for', 'while', 'switch', 'catch'].includes(m[1])) syms.push(`${cls}.${m[1]}():${i + 1}`);
    else if ((m = l.match(/^(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=/))) syms.push(`${m[1]}:${i + 1}`);
    else if ((m = l.match(/^\s*def\s+(\w+)|^class\s+(\w+)/))) syms.push(`${m[1] || m[2]}:${i + 1}`);
    else if ((m = l.match(/^\s*(?:test|it|describe)\(\s*['"`](.{0,50})/))) syms.push(`test "${m[1].replace(/['"`].*$/, '')}":${i + 1}`);
  });
  if (syms.length > 80) return syms.slice(0, 80).join(', ') + `, ... (+${syms.length - 80} more)`;
  return syms.join(', ');
}

function main(input) {
  if (input.tool_name !== 'Read') return;
  const ti = input.tool_input || {};
  if (ti.offset || ti.limit || !ti.file_path) return;
  let text;
  try {
    const st = fs.statSync(ti.file_path);
    if (!st.isFile() || st.size > 20 * 1024 * 1024) return;
    text = fs.readFileSync(ti.file_path, 'utf8');
  } catch { return; }
  if (text.includes('\u0000')) return; // binary
  const lines = text.split('\n');
  if (lines.length <= MAX_LINES) return;
  const stateDir = path.join(STATE_ROOT, String(input.session_id || 'nosession'));
  const stateFile = path.join(stateDir, 'read-guard.json');
  let seen = [];
  try { seen = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { /* first time */ }
  const key = path.resolve(ti.file_path).toLowerCase();
  if (seen.includes(key)) return; // second whole-file read: let it through
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify([...seen, key]));
  const ol = outline(lines);
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      updatedInput: { ...ti, limit: HEAD },
      additionalContext: `read-guard: ${path.basename(ti.file_path)} has ${lines.length} lines, so only lines 1-${HEAD} were returned.` +
        (ol ? ` Outline (symbol:line): ${ol}.` : '') +
        ' Read other parts with offset/limit (or Grep for what you need). Reading the whole file again without offset/limit will return all of it.',
    },
  }));
}
