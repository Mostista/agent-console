// Two-stage pipeline: a cheap drafter run (already finished, e.g. Haiku) is reviewed and fixed by a stronger model.
//   node review.mjs <draftRunId> <reviewConfig> [label]
// Copies the draft's final work dir (visible tests already restored by grading), runs the reviewer with REVIEW_PROMPT,
// grades the result, and records draft + review tokens together as one pipeline trial in runs/<task>__<label>__r<rep>.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIGS, cleanEnv, parseStream, listCost } from './exp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNS = path.join(HERE, 'runs');
const TASKDEF = JSON.parse(fs.readFileSync(path.join(HERE, 'tasks.json'), 'utf8'));

export const REVIEW_PROMPT = (spec) =>
  `Another agent has just completed this task in this directory: "${spec}"\n` +
  'Review its work: check every requirement in the spec/README against the code in src/, fix anything that deviates ' +
  '(edit the code directly), and run `node --test`. Do not modify the existing tests and do not rewrite working code. ' +
  'Reply with a short list of what you changed, or "no changes".';

const [draftId, reviewCfg, label = 'HS-review'] = process.argv.slice(2);
const draftDir = path.join(RUNS, draftId);
const draft = JSON.parse(fs.readFileSync(path.join(draftDir, 'result.json'), 'utf8'));
const task = draft.task;
const id = `${task}__${label}__r${draft.rep}`;
const dir = path.join(RUNS, id);
if (fs.existsSync(path.join(dir, 'stream.jsonl'))) { console.log('exists', id); process.exit(0); }
fs.mkdirSync(dir, { recursive: true });
fs.cpSync(path.join(draftDir, 'work'), path.join(dir, 'work'), { recursive: true });
const c = CONFIGS[reviewCfg];
const args = ['-p', REVIEW_PROMPT(TASKDEF[task].prompt), '--model', c.model, '--effort', c.effort, '--output-format', 'stream-json', '--verbose',
  '--permission-mode', 'bypassPermissions', '--max-turns', '60', '--no-session-persistence', ...c.args];
const raw = path.join(dir, 'stream.jsonl');
const fd = fs.openSync(raw, 'w');
const t0 = Date.now();
const p = spawn('C:/Users/moham/.local/bin/claude.exe', args, { cwd: path.join(dir, 'work'), env: cleanEnv(c.env), stdio: ['ignore', fd, 'ignore'], windowsHide: true, shell: false });
p.on('close', async () => {
  fs.closeSync(fd);
  const { gradeExternal } = await import('./exp.mjs');
  const m = parseStream(raw);
  const g = gradeExternal(task, path.join(dir, 'work'));
  const rec = {
    id, task, config: label, rep: draft.rep, draft: draftId, reviewer: reviewCfg, started: new Date(t0).toISOString(),
    pass: g.pass, visible_pass: g.visible_pass, hidden_pass: g.hidden_pass, hidden_counts: g.hidden_counts, hidden_frac: g.hidden_frac, failed_hidden: g.failed_hidden,
    draft_pass: draft.pass, draft_hidden_counts: draft.hidden_counts,
    // pipeline totals = draft + review
    main_requests: draft.main_requests + m.main_requests,
    input_side: draft.input_side + m.input_side, uncached: draft.uncached + m.uncached, cache_read: draft.cache_read + m.cache_read,
    output_tokens: draft.output_tokens + m.output_tokens, thinking_tokens: draft.thinking_tokens + m.thinking_tokens,
    list_usd: +(draft.list_usd + m.list_usd).toFixed(5), duration_ms: draft.duration_ms + m.duration_ms,
    review_only: { input_side: m.input_side, uncached: m.uncached, output_tokens: m.output_tokens, list_usd: m.list_usd, requests: m.main_requests, final_text: m.final_text },
    tool_call_count: draft.tool_call_count + m.tool_call_count, ran_tests: m.ran_tests, util_5h: m.util_5h,
  };
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(rec, null, 2));
  fs.appendFileSync(path.join(RUNS, 'pipeline.jsonl'), JSON.stringify(rec) + '\n');
  console.log(`${id} pass=${g.pass} hid=${g.hidden_counts} (draft ${draft.hidden_counts}) review: in=${m.input_side} out=${m.output_tokens} list$${m.list_usd} | pipeline list$${rec.list_usd}`);
});
