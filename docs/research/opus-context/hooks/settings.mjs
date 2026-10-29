// Builds the --settings JSON for the context-hygiene hooks.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url)).split(path.sep).join('/');

export function hygieneSettings({ filter = true, guard = true } = {}) {
  const pre = [];
  if (filter) pre.push({ matcher: 'Bash', hooks: [{ type: 'command', command: `node "${DIR}/bash-wrap-hook.mjs"` }] });
  if (guard) pre.push({ matcher: 'Read', hooks: [{ type: 'command', command: `node "${DIR}/read-guard-hook.mjs"` }] });
  return JSON.stringify({ hooks: { PreToolUse: pre } });
}
