// One live `claude -p` call that tells "advisor not available" from "advisor not called" (docs/cycle3-plan.md, A1).
// Usage: npm run probe:advisor. Costs about one cent. No shell, lean env (no CLAUDE*/ANTHROPIC* variables, never an API key).
import { spawn } from 'node:child_process';

const env = {};
for (const [k, v] of Object.entries(process.env)) {
  if (!/^(CLAUDE|ANTHROPIC)/i.test(k) && v !== undefined) env[k] = v;
}

const exe = process.env.CLAUDE_EXE ?? (process.platform === 'win32' ? 'claude.exe' : 'claude');
const args = [
  '-p',
  'Ask your advisor whether 2+2 is 4, then answer in one word.',
  '--model',
  'claude-sonnet-5-5',
  '--settings',
  JSON.stringify({ advisorModel: 'claude-opus-5-5' }),
  '--output-format',
  'json',
];
const child = spawn(exe, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let out = '';
let err = '';
child.stdout.on('data', (d) => (out += d));
child.stderr.on('data', (d) => (err += d));
child.on('error', (e) => {
  console.error(`could not start ${exe}: ${e.message}`);
  process.exit(1);
});
child.on('close', (code) => {
  let res;
  try {
    res = JSON.parse(out);
  } catch {
    console.error(`exit ${code}; output was not JSON:\n${out.slice(0, 500)}\n${err.slice(0, 500)}`);
    process.exit(1);
  }
  if (Array.isArray(res)) res = res.find((e) => e && e.type === 'result') ?? res[res.length - 1];
  const iterations = Array.isArray(res.usage?.iterations) ? res.usage.iterations : [];
  const advisor = iterations.filter((i) => i && i.type === 'advisor_message');
  const opus = Object.entries(res.modelUsage ?? {}).filter(([m]) => /opus/i.test(m));
  console.log(`result: ${JSON.stringify(res.result)}`);
  console.log(
    `advisor_message in usage.iterations: ${advisor.length > 0 ? `yes (${advisor.length})` : 'no'}  [iteration types: ${iterations.map((i) => i?.type).join(', ') || 'none'}]`,
  );
  if (opus.length === 0) console.log('Opus tokens in modelUsage: none');
  for (const [m, u] of opus) {
    console.log(
      `Opus tokens (${m}): input ${u.inputTokens ?? 0}, output ${u.outputTokens ?? 0}, cache read ${u.cacheReadInputTokens ?? 0}, cache write ${u.cacheCreationInputTokens ?? 0}`,
    );
  }
  console.log(`cost: $${(res.total_cost_usd ?? 0).toFixed(4)}`);
});
