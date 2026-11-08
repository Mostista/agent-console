#!/usr/bin/env node
// PreToolUse hook (matcher "Write|Edit|MultiEdit|NotebookEdit"): a worker may only write the files it owns (the `owns`
// list of its spawn, relative paths inside the work folder; a directory entry such as `tests/` owns everything under it).
// Env: CONSOLE_OWNS (JSON list of relative paths), CONSOLE_OWNS_MODE ('warn' | 'block'), CONSOLE_WORKDIR (default: cwd).
// warn: the write goes ahead and the model is told via additionalContext. block: exit 2, stderr goes to the model.
// A missing or empty CONSOLE_OWNS passes everything, and so does any error: never block a worker by accident.
import path from 'node:path';

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (raw += d));
process.stdin.on('end', () => {
  try { main(JSON.parse(raw)); } catch { /* never block the tool call */ }
});

/** Lower-case, forward slashes, no leading ./ or trailing /. */
function norm(p) {
  return p.split(String.fromCharCode(92)).join('/').replace(/^(\.\/)+/, '').replace(/\/+$/, '').toLowerCase();
}

function main(input) {
  const tool = input.tool_name;
  if (!['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) return;
  const ti = input.tool_input || {};
  const target = ti.file_path || ti.notebook_path;
  if (typeof target !== 'string' || target === '') return;
  let owns;
  try { owns = JSON.parse(process.env.CONSOLE_OWNS || '[]'); } catch { return; }
  if (!Array.isArray(owns)) return;
  owns = owns.filter((o) => typeof o === 'string' && o.trim() !== '');
  if (owns.length === 0) return;
  const mode = process.env.CONSOLE_OWNS_MODE === 'block' ? 'block' : 'warn';
  const workdir = path.resolve(process.env.CONSOLE_WORKDIR || process.cwd());
  const abs = path.resolve(workdir, target);
  const rel = norm(path.relative(workdir, abs));
  // A different drive gives an absolute "relative" path; both it and ../ mean outside the work folder.
  const inside = rel !== '' && !rel.startsWith('../') && rel !== '..' && !path.isAbsolute(rel) && !/^[a-z]:/.test(rel);
  if (inside && owns.some((o) => { const e = norm(o); return e !== '' && (rel === e || rel.startsWith(e + '/')); })) return;
  const shown = inside ? rel : target;
  if (mode === 'block') {
    process.stderr.write(`[console] ${shown} is owned by another worker or your parent: message your parent instead of writing it\n`);
    process.exit(2);
  }
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      additionalContext: `[console] ${shown} is outside your owned files (${owns.join(', ')}); if you must change it, message your parent first`,
    },
  }));
}
