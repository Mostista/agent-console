#!/usr/bin/env node
// PreToolUse hook (matcher "Bash"): wraps the command so its combined output goes to a log file and
// Claude receives a condensed view (bash-filter-cli.mjs). Exit code is preserved.
//
// Why PreToolUse and not PostToolUse: in Claude Code 2.1.285 a Bash command that exits non-zero fires
// PostToolUseFailure, not PostToolUse, so a PostToolUse output filter never sees failing test runs,
// which are exactly the noisy ones. (Verified in this study.)
//
// Settings (pass with --settings <file or JSON>):
//   {"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"node \"<dir>/bash-wrap-hook.mjs\""}]}]}}
// Env: FILTER_LOG_DIR (default <tmp>/claude-tool-logs), FILTER_MIN_CHARS (1500), FILTER_MAX_CHARS (8000).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bash-filter-cli.mjs').replace(/\\/g, '/');
const LOG_ROOT = process.env.FILTER_LOG_DIR || path.join(os.tmpdir(), 'claude-tool-logs');
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (raw += d));
process.stdin.on('end', () => { try { main(JSON.parse(raw)); } catch { /* never block the tool call */ } });

function main(input) {
  if (input.tool_name !== 'Bash') return;
  const ti = input.tool_input || {};
  const cmd = String(ti.command || '');
  // leave alone: background jobs, commands that exit the shell, interactive/streaming use, already wrapped
  if (!cmd.trim() || ti.run_in_background || /&\s*$/.test(cmd) || /\bexit\b/.test(cmd) || cmd.includes('bash-filter-cli')) return;
  const dir = path.join(LOG_ROOT, String(input.session_id || 'nosession')).replace(/\\/g, '/');
  fs.mkdirSync(dir, { recursive: true });
  const log = `${dir}/bash-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.log`;
  const wrapped = `{ ${cmd}\n} > ${q(log)} 2>&1; __ec=$?; node ${q(CLI)} ${q(log)} $__ec; (exit $__ec)`;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: { ...ti, command: wrapped } },
  }));
}
