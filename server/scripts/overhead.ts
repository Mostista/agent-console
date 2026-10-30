/**
 * Measures what the console-mcp tools and the protocol note add to the FIRST request of a lean haiku agent:
 * input-side tokens (input + cache_creation + cache_read) of the first assistant message, with and without the console server.
 * Uses ENABLE_TOOL_SEARCH=false from the lean env, so tool schemas load upfront. 3 live haiku runs.
 *
 *   npx tsx server/scripts/overhead.ts
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildLaunch } from '../src/agent/launch.js';
import { composePrompt } from '../src/console/protocol.js';
import { config, resolveClaudeExe } from '../src/config.js';
import { resolveMcpServer } from '../src/runtime.js';
import { ROLE_PROMPTS } from '../src/agent/roles.js';

const exe = resolveClaudeExe();
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'overhead-'));
const rolePrompt = ROLE_PROMPTS.worker ?? '';

interface Variant {
  name: string;
  prompt: string;
  mcp: boolean;
  approve: boolean;
}

const variants: Variant[] = [
  { name: 'without console', prompt: rolePrompt, mcp: false, approve: false },
  { name: 'with console (Bypass: 4 tools + note)', prompt: composePrompt(rolePrompt, 'orchestrator'), mcp: true, approve: false },
  { name: 'with console (Default mode: + approve tool)', prompt: composePrompt(rolePrompt, 'orchestrator'), mcp: true, approve: true },
];

async function run(v: Variant): Promise<number> {
  let mcpConfigPath: string | null = null;
  if (v.mcp) {
    const spec = resolveMcpServer('http://127.0.0.1:9');
    mcpConfigPath = path.join(work, `${v.approve ? 'approve' : 'plain'}.json`);
    fs.writeFileSync(
      mcpConfigPath,
      JSON.stringify({
        mcpServers: {
          console: { type: 'stdio', command: spec.command, args: spec.args, env: { AGENT_ID: 'x', CONSOLE_URL: spec.url, AGENT_TOKEN: 'x', ...(v.approve ? { CONSOLE_APPROVE: '1' } : {}) } },
        },
      }),
    );
  }
  const launch = buildLaunch(
    {
      model: 'claude-haiku-5-5', effort: 'low', mode: 'lean', rolePrompt: v.prompt, sessionId: crypto.randomUUID(), resume: false,
      settingsPath: null, hookLogDir: null, mcpConfigPath, allowedTools: mcpConfigPath ? ['mcp__console'] : [],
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
for (const v of variants) {
  const tokens = await run(v);
  results.push({ name: v.name, tokens });
  console.log(`${v.name}: ${tokens} input-side tokens`);
}
const base = results[0]!.tokens;
for (const r of results.slice(1)) console.log(`overhead ${r.name}: +${r.tokens - base} tokens`);
console.log(`protocol note: ${composePrompt('', null).split(/\s+/).length} words`);
console.log(`(claude at ${exe}; repo ${config.version})`);
fs.rmSync(work, { recursive: true, force: true });
