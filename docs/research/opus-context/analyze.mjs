// Break down where context comes from in one or more stream files: tool-result chars by tool,
// Read calls with/without offset/limit, re-reads of the same file, Bash commands that ran tests.
// Usage: node analyze.mjs <stream.jsonl> [...]
import fs from 'node:fs';

export function breakdown(files) {
  const byTool = {};
  let reads = 0, rangedReads = 0, rereads = 0, testRuns = 0, filteredTestRuns = 0;
  for (const f of files) {
    const ev = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const calls = new Map();
    const seenFiles = new Set();
    for (const e of ev) {
      if (e.parent_tool_use_id) continue;
      if (e.type === 'assistant') for (const c of e.message?.content || []) {
        if (c.type !== 'tool_use') continue;
        calls.set(c.id, c);
        if (c.name === 'Read') {
          reads++;
          if (c.input.offset || c.input.limit) rangedReads++;
          const k = `${c.input.file_path}|${c.input.offset || ''}|${c.input.limit || ''}`;
          if (seenFiles.has(k)) rereads++;
          seenFiles.add(k);
        }
        if (c.name === 'Bash' && /node --test|npm test/.test(c.input.command || '')) {
          testRuns++;
          if (/\|\s*(grep|tail|head)/.test(c.input.command)) filteredTestRuns++;
        }
      }
      if (e.type === 'user' && Array.isArray(e.message?.content)) for (const c of e.message.content) {
        if (c.type !== 'tool_result') continue;
        const name = calls.get(c.tool_use_id)?.name || '?';
        const len = (typeof c.content === 'string' ? c.content : (c.content || []).map((x) => x.text || '').join('')).length;
        byTool[name] = byTool[name] || { calls: 0, chars: 0 };
        byTool[name].calls++;
        byTool[name].chars += len;
      }
    }
  }
  return { byTool, reads, rangedReads, rereads, testRuns, selfFilteredTestRuns: filteredTestRuns };
}

if (process.argv[1].endsWith('analyze.mjs')) console.log(JSON.stringify(breakdown(process.argv.slice(2)), null, 1));
