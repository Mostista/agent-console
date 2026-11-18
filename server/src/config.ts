import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { SERVER_HOST, SERVER_PORT, WEB_PORT } from '@console/shared';

/** Repo root: server/src (tsx) and server/dist (built) are both two levels below it. */
export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const config = {
  /** Loopback only. Never bind to 0.0.0.0. */
  host: SERVER_HOST,
  /** CONSOLE_PORT lets a second instance (verification runs) coexist with the user's dev server. */
  port: Number(process.env.CONSOLE_PORT) || SERVER_PORT,
  /** The Vite web app's port; only requests that come through it get the session secret. */
  webPort: Number(process.env.CONSOLE_WEB_PORT) || WEB_PORT,
  version: '0.0.0',
  dataDir: process.env.CONSOLE_DATA_DIR ?? path.join(repoRoot, 'data'),
  /** Read-guard hook script, referenced by every lean agent's settings file. */
  readGuardHook: path.join(repoRoot, 'server', 'hooks', 'read-guard-hook.mjs'),
  /** PostToolUse hook that ends an agent's turn right after an accepted `deliver` (no closing-line API call). */
  deliverStopHook: path.join(repoRoot, 'server', 'hooks', 'deliver-stop-hook.mjs'),
  /** PreToolUse Bash hook that refuses shell writes into project files and starting another Claude (every agent, every mode). */
  writeGuardHook: path.join(repoRoot, 'server', 'hooks', 'write-guard-hook.mjs'),
  /** The built web app, served by `--serve-web` (npm start) on the API port. */
  webDist: path.join(repoRoot, 'web', 'dist'),
  /** The headless page check the prompts tell agents to run, by absolute path (it finds Playwright in this repo). */
  checkHelper: path.join(repoRoot, 'server', 'hooks', 'console-check.mjs'),
  spritesFile: path.join(repoRoot, 'assets', 'sprites.json'),
} as const;

/**
 * Finds the claude executable: `CLAUDE_EXE` wins, then the first `claude.exe` (Windows) or `claude` on PATH.
 * Must be called with the server's own environment, before CLAUDE* variables are stripped for children.
 */
export function resolveClaudeExe(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (p: string) => boolean = fs.existsSync,
): string {
  if (env.CLAUDE_EXE) return env.CLAUDE_EXE;
  const names = platform === 'win32' ? ['claude.exe'] : ['claude'];
  const pathVar = env.PATH ?? env.Path ?? '';
  for (const dir of pathVar.split(platform === 'win32' ? ';' : ':')) {
    if (!dir) continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (exists(candidate)) return candidate;
    }
  }
  throw new Error('claude executable not found on PATH. Install Claude Code or set CLAUDE_EXE.');
}
