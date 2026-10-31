/**
 * Measures what Claude Code's native TodoWrite tool adds to the FIRST request of a lean haiku agent (input-side tokens of the
 * first assistant message), by running the same trivial prompt with and without TodoWrite in --tools. Live: 2 runs per call.
 *
 *   npm run build && npx tsx server/scripts/todo-overhead.ts [--baseline <tokens>]
 *
 * Result (CLI 2.1.285, claude-haiku-5-5, lean): 11,656 tokens without, 15,076 with TodoWrite = +3,420 per first request, so TodoWrite was NOT
 * adopted for milestones. In this CLI TodoWrite only exists with CLAUDE_CODE_ENABLE_TASKS=0 (otherwise TaskCreate/TaskUpdate/TaskList/TaskGet
 * replace it and `--tools TodoWrite` silently adds nothing).
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildLaunch, LEAN_TOOLS } from '../src/agent/launch.js';
import { composePrompt } from '../src/console/protocol.js';
import { resolveClaudeExe } from '../src/config.js';
import { resolveMcpServer } from '../src/runtime.js';

const exe = resolveClaudeExe();
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-overhead-'));

async function run(tools: string): Promise<{ tokens: number; toolNames: string[] }> {
  const spec = resolveMcpServer('http://127.0.0.1:9');
  const mcpConfigPath = path.join(work, 'mcp.json');
  fs.writeFileSync(
    mcpConfigPath,
    JSON.stringify({ mcpServers: { console: { type: 'stdio', command: spec.command, args: spec.args, env: { AGENT_ID: 'x', CONSOLE_URL: spec.url, AGENT_TOKEN: 'x' } } } }),
  );
  const launch = buildLaunch(
    {
      model: 'claude-haiku-5-5', effort: 'low', mode: 'lean', rolePrompt: composePrompt('', null), sessionId: crypto.randomUUID(), resume: false,
      settingsPath: null, hookLogDir: null, mcpConfigPath, allowedTools: ['mcp__console'],
    },
    { claudeExe: exe, permissionMode: 'bypassPermissions', workspaceDir: work, partialMessages: false },
  );
  const at = launch.args.indexOf('--tools');
  launch.args[at + 1] = tools;
  if (tools.includes('TodoWrite')) launch.env.CLAUDE_CODE_ENABLE_TASKS = '0';
  const child = spawn(launch.file, launch.args, { env: launch.env, cwd: launch.cwd, shell: false, stdio: 'pipe', windowsHide: true });
  let out = '';
  child.stdout.on('data', (c: Buffer) => (out += c.toString()));
  child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: 'Reply with the single word: ok' } }) + '\n');
  child.stdin.end();
  await new Promise((r) => child.on('close', r));
  let toolNames: string[] = [];
  for (const line of out.split('\n')) {
    if (!line.trim()) continue;
    const e = JSON.parse(line) as { type: string; subtype?: string; tools?: string[]; message?: { usage?: Record<string, number> }; parent_tool_use_id?: string | null };
    if (e.type === 'system' && e.subtype === 'init' && e.tools) toolNames = e.tools;
    if (e.type === 'assistant' && !e.parent_tool_use_id && e.message?.usage) {
      const u = e.message.usage;
      return { tokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), toolNames };
    }
  }
  throw new Error(`no assistant event:\n${out.slice(0, 500)}`);
}

// `--baseline <tokens>` reuses a known figure and saves a live run.
const known = process.argv.indexOf('--baseline');
const without = known > 0 ? { tokens: Number(process.argv[known + 1]), toolNames: [] } : await run(LEAN_TOOLS);
const withTodo = await run(`${LEAN_TOOLS},TodoWrite`);
console.log(`without TodoWrite: ${without.tokens} tokens; tools: ${without.toolNames.join(',')}`);
console.log(`with TodoWrite:    ${withTodo.tokens} tokens; tools: ${withTodo.toolNames.join(',')}`);
console.log(`TodoWrite adds ${withTodo.tokens - without.tokens} input-side tokens to the first request`);
fs.rmSync(work, { recursive: true, force: true });
