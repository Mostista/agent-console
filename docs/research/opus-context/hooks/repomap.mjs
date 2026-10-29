#!/usr/bin/env node
// Tiny aider-style repo map (regex based, no tree-sitter): for each source file, its line count,
// first header-comment line, and top-level functions/classes/methods/consts with line numbers.
// Usage: node repomap.mjs <projectDir> [srcSubdir=src]  -> prints the map
import fs from 'node:fs';
import path from 'node:path';

export function repoMap(root, sub = 'src') {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(m?js|ts)$/.test(e.name)) files.push(p);
    }
  };
  walk(path.join(root, sub));
  const out = [];
  for (const f of files.sort()) {
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    const rel = path.relative(root, f).split(path.sep).join('/');
    const head = (lines.find((l) => /^\/\/ \S/.test(l)) || '').replace(/^\/\/ /, '').slice(0, 90);
    const syms = [];
    let cls = null;
    lines.forEach((l, i) => {
      let m;
      if ((m = l.match(/^(?:async )?function (\w+)\s*\(([^)]*)\)/))) { syms.push(`${m[1]}(${m[2]}):${i + 1}`); cls = null; }
      else if ((m = l.match(/^class (\w+)/))) { cls = m[1]; syms.push(`class ${m[1]}:${i + 1}`); }
      else if (cls && (m = l.match(/^ {2}(?:static |async )?(\w+)\s*\(([^)]*)\)\s*\{/)) && m[1] !== 'constructor') syms.push(`${cls}.${m[1]}(${m[2].length > 40 ? '…' : m[2]}):${i + 1}`);
      else if ((m = l.match(/^const ([A-Z][A-Z0-9_]+) =/))) syms.push(`${m[1]}:${i + 1}`);
    });
    out.push(`${rel} (${lines.length} lines)${head ? ' - ' + head : ''}\n  ${syms.join(', ') || '(data)'}`);
  }
  return out.join('\n');
}

if (process.argv[1] && process.argv[1].endsWith('repomap.mjs')) console.log(repoMap(process.argv[2] || '.', process.argv[3] || 'src'));
