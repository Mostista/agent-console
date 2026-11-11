import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { until, makeRuntime, type TestRuntime } from '../../test/helpers.js';
import { config } from '../config.js';

/** hooks/long-bash-hook.mjs (setting longBashFix): a Bash command too long for Git Bash's -c argument is moved into a file. */

const HOOK = path.join(path.dirname(config.finishStopHook), 'long-bash-hook.mjs');

type HookOutput = { hookSpecificOutput: { hookEventName: string; updatedInput: Record<string, unknown> } };
interface HookModule {
  LONG_BASH_LIMIT: number;
  isLongCommand(command: unknown): boolean;
  commandFileName(command: string): string;
  rewrite(input: unknown, dir: string, opts?: { platform?: string; force?: boolean; now?: number }): HookOutput | null;
}
// A computed specifier keeps tsc from looking for declarations of the plain .mjs hook.
const hook = (await import(pathToFileURL(HOOK).href)) as HookModule;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'long-bash-'));
afterAll(() => fs.rmSync(TMP, { recursive: true, force: true }));

/** A heredoc command of about `size` characters that writes its body to `target`. */
function heredoc(size: number, target = 'out.txt'): { command: string; body: string } {
  const lines: string[] = [];
  for (let i = 0; lines.join('\n').length < size - 40; i++) lines.push(`line ${String(i).padStart(4, '0')} it's plain filler text for the size test`);
  const body = lines.join('\n') + '\n';
  return { command: `cat > ${target} <<'EOF'\n${body}EOF`, body };
}
const bashCall = (command: string, extra: Record<string, unknown> = {}) => ({
  hook_event_name: 'PreToolUse',
  tool_name: 'Bash',
  permission_mode: 'bypassPermissions',
  cwd: TMP,
  tool_input: { command, description: 'write a file', timeout: 120000, run_in_background: false, ...extra },
});
const force = { force: true };

describe('isLongCommand', () => {
  it('counts length plus four per single quote, against 7,400', () => {
    expect(hook.LONG_BASH_LIMIT).toBe(7400);
    expect(hook.isLongCommand('a'.repeat(7400))).toBe(false);
    expect(hook.isLongCommand('a'.repeat(7401))).toBe(true);
    expect(hook.isLongCommand('a'.repeat(5600) + "'".repeat(400))).toBe(true); // 6,000 chars, 400 quotes: 7,600
    expect(hook.isLongCommand('a'.repeat(5000) + "'".repeat(100))).toBe(false); // 5,100 + 400
    expect(hook.isLongCommand(undefined)).toBe(false);
  });
});

describe('rewrite', () => {
  it('writes the command to bash-<sha12>.sh with identical content and returns source with the other fields kept', () => {
    const dir = path.join(TMP, 'r1', 'bash');
    const { command } = heredoc(9000);
    const cmd = command.replace('\n', '\r\nunicode: é ✓\n'); // CR and non-ASCII must survive as given
    const out = hook.rewrite(bashCall(cmd), dir, force);
    expect(out).not.toBeNull();
    const name = hook.commandFileName(cmd);
    expect(name).toMatch(/^bash-[0-9a-f]{12}\.sh$/);
    const file = path.join(dir, name);
    const bytes = fs.readFileSync(file);
    expect(bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(false);
    expect(bytes.toString('utf8')).toBe(cmd + '\n');
    const fwd = file.split(path.sep).join('/');
    const shown = fwd.replace(/^([A-Za-z]):/, (_m, d: string) => '/' + d.toLowerCase());
    expect(out!.hookSpecificOutput).toEqual({
      hookEventName: 'PreToolUse',
      updatedInput: { command: `source '${shown}'`, description: 'write a file', timeout: 120000, run_in_background: false },
    });
  });

  it('leaves short commands, other tools, other permission modes and a quoted dir alone', () => {
    const dir = path.join(TMP, 'r2');
    const long = 'a'.repeat(8000);
    expect(hook.rewrite(bashCall('echo hi'), dir, force)).toBeNull();
    expect(hook.rewrite({ ...bashCall(long), tool_name: 'Read' }, dir, force)).toBeNull();
    expect(hook.rewrite({ ...bashCall(long), permission_mode: 'default' }, dir, force)).toBeNull();
    expect(hook.rewrite({ ...bashCall(long), permission_mode: 'acceptEdits' }, dir, force)).toBeNull();
    expect(hook.rewrite(bashCall(long), path.join(TMP, "it's"), force)).toBeNull();
    expect(fs.existsSync(path.join(TMP, "it's"))).toBe(false);
    expect(hook.rewrite(bashCall(long), dir, { platform: 'linux', force: false })).toBeNull();
    expect(hook.rewrite(bashCall(long), dir, { platform: 'win32', force: false })).not.toBeNull();
  });

  it('removes bash-*.sh files older than an hour and keeps fresh ones and other files', () => {
    const dir = path.join(TMP, 'r3');
    fs.mkdirSync(dir, { recursive: true });
    const now = Date.now();
    const old = path.join(dir, 'bash-000000000000.sh');
    const fresh = path.join(dir, 'bash-111111111111.sh');
    const other = path.join(dir, 'notes.sh');
    for (const f of [old, fresh, other]) fs.writeFileSync(f, 'x');
    const twoHours = new Date(now - 2 * 3600_000);
    fs.utimesSync(old, twoHours, twoHours);
    fs.utimesSync(other, twoHours, twoHours);
    const fiveMin = new Date(now - 5 * 60_000);
    fs.utimesSync(fresh, fiveMin, fiveMin);
    const cmd = 'b'.repeat(8000);
    expect(hook.rewrite(bashCall(cmd), dir, { force: true, now })).not.toBeNull();
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(fresh)).toBe(true);
    expect(fs.existsSync(other)).toBe(true);
    expect(fs.existsSync(path.join(dir, hook.commandFileName(cmd)))).toBe(true);
  });
});

/** Git for Windows bash first (never System32's WSL launcher), then bash on PATH. */
function findBash(): string | null {
  if (process.platform !== 'win32') {
    for (const c of ['/bin/bash', '/usr/bin/bash']) if (fs.existsSync(c)) return c;
    return null;
  }
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432, 'C:\\Program Files'].filter((d): d is string => Boolean(d));
  const dirs = (process.env.PATH ?? process.env.Path ?? '').split(';').filter((d) => d !== '' && !/system32|windowsapps/i.test(d));
  const candidates = [
    ...roots.flatMap((r) => [path.win32.join(r, 'Git', 'bin', 'bash.exe'), path.win32.join(r, 'Git', 'usr', 'bin', 'bash.exe')]),
    ...dirs.map((d) => path.win32.join(d, 'bash.exe')),
  ];
  return candidates.find((c) => fs.existsSync(c)) ?? null;
}

describe('the hook as a process', () => {
  it('rewrites a 9,000-character heredoc on stdin, and the sourced file writes the full content', () => {
    const dir = path.join(TMP, 'e2e', 'bash');
    const work = path.join(TMP, 'e2e', 'work');
    fs.mkdirSync(work, { recursive: true });
    const { command, body } = heredoc(9000);
    expect(command.length).toBeGreaterThan(8900);
    const r = spawnSync(process.execPath, [HOOK, dir], {
      input: JSON.stringify(bashCall(command)),
      encoding: 'utf8',
      env: { ...process.env, LONG_BASH_FORCE: '1' },
    });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
    const out = JSON.parse(r.stdout) as HookOutput;
    const newCmd = out.hookSpecificOutput.updatedInput.command as string;
    expect(newCmd).toMatch(/^source '[^']+\.sh'$/);
    expect(out.hookSpecificOutput.updatedInput.description).toBe('write a file');

    const bash = findBash();
    if (!bash) return; // no bash here: the rewrite above is still checked
    const run = spawnSync(bash, ['-c', newCmd], { cwd: work, encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    expect(fs.readFileSync(path.join(work, 'out.txt'), 'utf8')).toBe(body);
  });

  it('prints nothing for a short command, without a dir argument, and on bad input', () => {
    const dir = path.join(TMP, 'e2e2');
    const env = { ...process.env, LONG_BASH_FORCE: '1' };
    for (const input of [JSON.stringify(bashCall('echo hi')), 'not json', '']) {
      const r = spawnSync(process.execPath, [HOOK, dir], { input, encoding: 'utf8', env });
      expect(r.status, input).toBe(0);
      expect(r.stdout, input).toBe('');
    }
    const noDir = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(bashCall('c'.repeat(8000))), encoding: 'utf8', env });
    expect(noDir).toMatchObject({ status: 0, stdout: '' });
  });
});

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});
const settingsOf = (rt: TestRuntime, id: string): string => {
  const file = path.join(rt.dataDir, 'agents', id, 'settings.json');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
};

describe('the manager and longBashFix', () => {
  it('on: the launched agent settings carry the hook with its own data folder; off: they do not', async () => {
    process.env.LOG_LEVEL = 'silent';
    for (const on of [true, false]) {
      const rt = makeRuntime();
      runtimes.push(rt);
      rt.manager.updateSettings({ rosterReminders: false, longBashFix: on } as never);
      const id = rt.manager.createAgent({ name: `a-${on}`, role: 'orchestrator', model: 'claude-haiku-5-5', mode: 'lean' }).config.id;
      rt.manager.sendMessage(id, 'hello');
      await until(() => rt.manager.getAgent(id).status.state === 'waiting');
      expect(rt.manager.inspect(id).launch).toBeTruthy();
      const s = settingsOf(rt, id);
      const fwd = (p: string): string => p.split(path.sep).join('/');
      const entry = { matcher: 'Bash', hooks: [{ type: 'command', command: `node "${fwd(HOOK)}" "${fwd(path.join(rt.dataDir, 'agents', id, 'bash'))}"` }] };
      const pre = (JSON.parse(s) as { hooks: { PreToolUse: unknown[] } }).hooks.PreToolUse;
      if (on) expect(pre).toContainEqual(entry);
      else expect(s).not.toContain('long-bash-hook');
    }
  });
});
