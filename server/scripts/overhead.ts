/**
 * Measures what the `spawn` tool and the new protocol note add to the FIRST request of a lean haiku agent:
 * input-side tokens (input + cache_creation + cache_read) of the first assistant message.
 * Uses ENABLE_TOOL_SEARCH=false from the lean env, so tool schemas load upfront. 3 live haiku runs.
 *
 *   npm run build && npx tsx server/scripts/overhead.ts
 *
 * Variants: before subagents (5 console tools + the old note), + the spawn tool only, and after (6 tools + the new note).
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLaunch } from '../src/agent/launch.js';
import { composePrompt } from '../src/console/protocol.js';
import { config, resolveClaudeExe } from '../src/config.js';
import { resolveMcpServer } from '../src/runtime.js';
import { ROLE_PROMPTS } from '../src/agent/roles.js';

/** The protocol note before subagents, kept here only for this comparison. */
const OLD_NOTE =
  'Console tools (mcp__console__): `milestones` sets your 3-7 milestones, then mark each done as you finish it (indexes start at 0; it drives your progress bar). ' +
  '`request` asks for approval, an answer or a decision; it never blocks, so keep working: the reply arrives later as a "[console]" message. ' +
  '`message` writes to another agent by name; replies arrive as "[message from <name>]". ' +
  'Who you may message is set by the user; a refusal says why. ' +
  'Call `finish` with a short outcome once your assigned task is fully done.';

const exe = resolveClaudeExe();
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'overhead-'));
const rolePrompt = ROLE_PROMPTS.worker ?? '';
const withoutSpawnScript = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mcp-without-spawn.mjs');

interface Variant {
  name: string;
  prompt: string;
  /** 'old': the console server without the spawn tool. 'new': as shipped. */
  tools: 'old' | 'new';
}

const variants: Variant[] = [
  { name: 'before: 5 tools + old note', prompt: `${rolePrompt}\n\n${OLD_NOTE} You report to orchestrator.`, tools: 'old' },
  { name: 'spawn tool only: 6 tools + old note', prompt: `${rolePrompt}\n\n${OLD_NOTE} You report to orchestrator.`, tools: 'new' },
  { name: 'after: 6 tools + new note', prompt: composePrompt(rolePrompt, 'orchestrator'), tools: 'new' },
];

async function run(v: Variant): Promise<number> {
  const spec = resolveMcpServer('http://127.0.0.1:9');
  const server = v.tools === 'old' ? { command: process.execPath, args: [withoutSpawnScript], url: spec.url } : spec;
  const mcpConfigPath = path.join(work, `${v.tools}.json`);
  fs.writeFileSync(
    mcpConfigPath,
    JSON.stringify({ mcpServers: { console: { type: 'stdio', command: server.command, args: server.args, env: { AGENT_ID: 'x', CONSOLE_URL: server.url, AGENT_TOKEN: 'x' } } } }),
  );
  const launch = buildLaunch(
    {
      model: 'claude-haiku-5-5', effort: 'low', mode: 'lean', rolePrompt: v.prompt, sessionId: crypto.randomUUID(), resume: false,
      settingsPath: null, hookLogDir: null, mcpConfigPath, allowedTools: ['mcp__console'],
    },
    { claudeExe: exe, permissionMode: 'bypassPermissions', workspaceDir: work, partialMessages: false },
  );
  const child = spawn(launch.file, launch.args, { env: launch.env, cwd: launch.cwd, shell: false, stdio: 'pipe', windowsHide: true });
  let out = '';
  child.stdout.on('data', (c: Buffer) => (out += c.toString()));
  child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: 'Reply with the single word: ok' } }) + '\n');
  child.stdin.end();
  await new Promise((r) => child.on('close', r));
  for (const line of out.split('\n')) {
    if (!line.trim()) continue;
    const e = JSON.parse(line) as { type: string; message?: { usage?: Record<string, number> }; parent_tool_use_id?: string | null };
    if (e.type === 'assistant' && !e.parent_tool_use_id && e.message?.usage) {
      const u = e.message.usage;
      return (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    }
  }
  throw new Error(`no assistant event for ${v.name}:\n${out.slice(0, 500)}`);
}

const results: Array<{ name: string; tokens: number }> = [];
// `--only-after` runs just the last variant (1 live run) and compares it with the figure below, measured before the questions-with-options change.
const onlyAfter = process.argv.includes('--only-after');
for (const v of onlyAfter ? variants.slice(-1) : variants) {
  const tokens = await run(v);
  results.push({ name: v.name, tokens });
  console.log(`${v.name}: ${tokens} input-side tokens`);
}
const base = results[0]!.tokens;
for (const r of results.slice(1)) console.log(`overhead ${r.name}: ${r.tokens - base >= 0 ? '+' : ''}${r.tokens - base} tokens vs before`);
console.log(`note words: old ${OLD_NOTE.split(/\s+/).length}, new ${composePrompt('', null).split(/\s+/).length}`);
console.log(`(claude at ${exe}; repo ${config.version})`);
fs.rmSync(work, { recursive: true, force: true });
