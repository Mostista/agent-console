// Cold vs warm resume vs fresh-session handoff cost.
//   node cold.mjs create            # builds ~60K-token context in a persisted Sonnet Lean session
//   node cold.mjs resume <label>    # resumes that session with a short question (run at +10 min = warm, at +65 min = cold)
//   node cold.mjs fresh             # new session given a short handoff note instead of the transcript
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cleanEnv, parseStream } from './exp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(HERE, 'cold');
const WORK = path.join(DIR, 'work');
const CLAUDE = 'C:/Users/moham/.local/bin/claude.exe';
const LEAN = ['--tools', 'Read,Write,Edit,Bash,Glob,Grep', '--strict-mcp-config', '--exclude-dynamic-system-prompt-sections', '--disable-slash-commands'];
const ENV = { ENABLE_TOOL_SEARCH: 'false', CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1' };
const BASE = ['--model', 'claude-sonnet-5-5', '--effort', 'medium', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'bypassPermissions', '--max-turns', '20', ...LEAN];

function gen() {
  fs.mkdirSync(WORK, { recursive: true });
  let rnd = 12345; const r = () => (rnd = (rnd * 1103515245 + 12345) % 2147483648) / 2147483648;
  const words = ['alpha', 'bravo', 'delta', 'gamma', 'kappa', 'sigma', 'omega', 'lambda', 'theta', 'zeta'];
  for (let f = 1; f <= 3; f++) {
    const lines = [];
    for (let i = 0; i < 1300; i++) {
      const w = Array.from({ length: 7 }, () => words[Math.floor(r() * words.length)]);
      if (r() < 0.02) w[3] = 'ZEBRA';
      lines.push(`const v${f}_${i} = compute("${w.join(' ')}", ${Math.floor(r() * 10000)});`);
    }
    fs.writeFileSync(path.join(WORK, `big${f}.js`), lines.join('\n') + '\n');
  }
}

function run(label, args) {
  const out = path.join(DIR, label + '.jsonl');
  return new Promise((res) => {
    const t0 = Date.now();
    const fd = fs.openSync(out, 'w');
    const p = spawn(CLAUDE, [...args, ...BASE], { cwd: WORK, env: cleanEnv(ENV), stdio: ['ignore', fd, 'ignore'], windowsHide: true, shell: false });
    p.on('close', () => {
      fs.closeSync(fd);
      const m = parseStream(out);
      const rec = { label, at: new Date(t0).toISOString(), ...m };
      // per-request detail: cache read vs creation, and 1h vs 5m split
      const reqs = new Map();
      for (const l of fs.readFileSync(out, 'utf8').split('\n').filter(Boolean)) {
        const e = JSON.parse(l);
        if (e.type === 'assistant' && !e.parent_tool_use_id && e.message?.usage) reqs.set(e.message.id, e.message.usage);
      }
      rec.requests_detail = [...reqs.values()].map((u) => ({ in: u.input_tokens, cc: u.cache_creation_input_tokens, cr: u.cache_read_input_tokens, cc1h: u.cache_creation?.ephemeral_1h_input_tokens, cc5m: u.cache_creation?.ephemeral_5m_input_tokens }));
      fs.appendFileSync(path.join(DIR, 'cold-results.jsonl'), JSON.stringify(rec) + '\n');
      console.log(JSON.stringify({ label, in: m.input_side, unc: m.uncached, cr: m.cache_read, out: m.output_tokens, usd: m.total_cost_usd, req: rec.requests_detail, text: m.final_text.slice(0, 200) }));
      res(rec);
    });
  });
}

const cmd = process.argv[2];
if (cmd === 'create') {
  gen();
  const sid = crypto.randomUUID();
  fs.writeFileSync(path.join(DIR, 'session.txt'), sid);
  await run('create', ['-p', 'Read big1.js, big2.js and big3.js in full with the Read tool (one Read call per file, no Bash). Then reply with only the number of lines in each file that contain the word ZEBRA, as three numbers.', '--session-id', sid]);
} else if (cmd === 'resume') {
  const sid = fs.readFileSync(path.join(DIR, 'session.txt'), 'utf8').trim();
  await run('resume-' + process.argv[3], ['-p', 'Without re-reading any file: which of the three files had the most ZEBRA lines? Reply with the file name only.', '--resume', sid, '--fork-session']);
} else if (cmd === 'fresh') {
  const note = 'Handoff note from a previous session: you read big1.js, big2.js and big3.js (generated code, ~1300 lines each). ZEBRA line counts were recorded as: see previous answer. ';
  await run('fresh', ['-p', note + 'Without reading any file: reply with the word READY.', '--no-session-persistence']);
} else console.log('usage: node cold.mjs create|resume <label>|fresh');
