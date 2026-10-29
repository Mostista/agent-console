// Fixed per-request overhead (first request input-side tokens) for role-shaped tool sets.
//   node prefix.mjs <label> <model> <tools|-> [system-prompt|-]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanEnv, parseStream } from './exp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(HERE, 'prefix');
fs.mkdirSync(path.join(DIR, 'work'), { recursive: true });
const [label, model, tools, sp] = process.argv.slice(2);
const env = { ENABLE_TOOL_SEARCH: 'false', CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1' };
const args = ['-p', 'Reply with just: OK', '--model', model, '--effort', 'low', '--output-format', 'stream-json', '--verbose',
  '--max-turns', '2', '--no-session-persistence', '--strict-mcp-config', '--exclude-dynamic-system-prompt-sections', '--disable-slash-commands',
  '--tools', tools === '-' ? '' : tools];
if (sp && sp !== '-') args.push('--system-prompt', sp, '--setting-sources', '');
const out = path.join(DIR, label + '.jsonl');
const fd = fs.openSync(out, 'w');
const p = spawn('C:/Users/moham/.local/bin/claude.exe', args, { cwd: path.join(DIR, 'work'), env: cleanEnv(env), stdio: ['ignore', fd, 'ignore'], windowsHide: true, shell: false });
p.on('close', () => {
  fs.closeSync(fd);
  const m = parseStream(out);
  const rec = { label, model, tools, custom_system_prompt: !!(sp && sp !== '-'), n_tools: m.n_tools_init, first_request: m.first_request_input_side, text: m.final_text };
  fs.appendFileSync(path.join(DIR, 'prefix-results.jsonl'), JSON.stringify(rec) + '\n');
  console.log(JSON.stringify(rec));
});
