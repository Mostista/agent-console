#!/usr/bin/env node
// PreToolUse hook (matcher "Bash"): on Windows the CLI runs a Bash command as `bash.exe -c "<prefix> && eval '<cmd>' ..."`, and
// Git Bash's MSYS2 runtime cuts a quoted process argument at 8,186 UTF-16 characters. A longer command arrives truncated and fails
// with "unexpected EOF". This hook writes a long command to a file and replaces it with `source '<file>'`, so the -c string stays short.
// Usage: node "<this file>" "<dir for command files>". Env: LONG_BASH_FORCE=1 acts on any platform (tests).
// Acts only in bypassPermissions mode: in every other mode the user or a permission rule judges the command text, which must stay visible.
// Any error: no output, exit 0, never block the tool call.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** A command is long when its length, counting each single quote as 5 (eval '...' turns ' into '"'"'), exceeds this. The cut is at
 * 8,186 including a wrapper of about 310 characters; the margin is deliberate. */
export const LONG_BASH_LIMIT = 7400;

/** Files older than this are removed from the command dir on each rewrite. */
export const MAX_FILE_AGE_MS = 60 * 60 * 1000;

export function isLongCommand(command) {
  if (typeof command !== 'string') return false;
  const quotes = command.split("'").length - 1;
  return command.length + 4 * quotes > LONG_BASH_LIMIT;
}

/** bash-<first 12 hex of sha256 of the command>.sh */
export function commandFileName(command) {
  return `bash-${crypto.createHash('sha256').update(command, 'utf8').digest('hex').slice(0, 12)}.sh`;
}

/** Forward slashes, and a drive letter as Git Bash spells it (C:/x -> /c/x), as the live-tested prototype did. */
function bashPath(p) {
  const fwd = p.split(String.fromCharCode(92)).join('/');
  return fwd.replace(/^([A-Za-z]):/, (_m, d) => '/' + d.toLowerCase());
}

/** Removes bash-*.sh files in `dir` older than MAX_FILE_AGE_MS (errors ignored). */
export function cleanOld(dir, now = Date.now()) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (!name.startsWith('bash-') || !name.endsWith('.sh')) continue;
    const file = path.join(dir, name);
    try {
      if (now - fs.statSync(file).mtimeMs > MAX_FILE_AGE_MS) fs.unlinkSync(file);
    } catch { /* gone already, or locked: leave it */ }
  }
}

/**
 * The hook output that replaces a long Bash command, or null to leave the call alone.
 * opts: { platform (default process.platform), force (default env LONG_BASH_FORCE === '1'), now (default Date.now()) }.
 * Side effects when it acts: creates `dir`, writes the command file, removes old command files.
 */
export function rewrite(input, dir, opts = {}) {
  const platform = opts.platform ?? process.platform;
  const force = opts.force ?? process.env.LONG_BASH_FORCE === '1';
  if (!input || input.tool_name !== 'Bash') return null;
  if (platform !== 'win32' && !force) return null;
  if (input.permission_mode !== 'bypassPermissions') return null;
  const ti = input.tool_input;
  const command = ti?.command;
  if (typeof command !== 'string' || !isLongCommand(command)) return null;
  if (typeof dir !== 'string' || dir === '') return null;
  const abs = path.resolve(dir);
  const file = path.join(abs, commandFileName(command));
  const shown = bashPath(file);
  if (shown.includes("'")) return null;
  fs.mkdirSync(abs, { recursive: true });
  cleanOld(abs, opts.now ?? Date.now());
  fs.writeFileSync(file, command + '\n', 'utf8');
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      updatedInput: { ...ti, command: `source '${shown}'` },
    },
  };
}

function main() {
  const dir = process.argv[2];
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => (raw += d));
  process.stdin.on('end', () => {
    try {
      const out = rewrite(JSON.parse(raw), dir);
      if (out) process.stdout.write(JSON.stringify(out));
    } catch { /* never block the tool call */ }
  });
}

// Run only as a script, so tests can import the functions above without reading stdin.
let isMain = false;
try { isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url); } catch { /* imported */ }
if (isMain) main();
