import { spawn } from 'node:child_process';

/** Kills a child process and everything it started: taskkill /t /f on Windows, SIGKILL elsewhere (the whole process group when `group` is true). Never throws. */
export function killTree(pid: number | undefined, group = false): void {
  if (pid === undefined) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true }).on('error', () => undefined);
    else process.kill(group ? -pid : pid, 'SIGKILL');
  } catch {
    // already gone
  }
}
