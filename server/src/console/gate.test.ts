import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { findPosixShell, formatGate, gateFailed, gateTail, runGate, shellInvocation } from './gate.js';
import { gateBounce } from './service.js';

const cwd = process.cwd();

describe('runGate', () => {
  it('reports exit 0 and exit 3', async () => {
    expect(await runGate('node -e "process.exit(0)"', cwd)).toEqual({ exitCode: 0, tail: '', timedOut: false, shell: 'sh' });
    const red = await runGate('node -e "console.log(\'boom\'); process.exit(3)"', cwd);
    expect(red.exitCode).toBe(3);
    expect(red.timedOut).toBe(false);
    expect(red.tail).toContain('boom');
    expect(gateFailed(red)).toBe(true);
  });

  it('times out a command that never ends and says so', async () => {
    const t0 = Date.now();
    const r = await runGate('node -e "setTimeout(() => {}, 30000)"', cwd, { timeoutMs: 400 });
    expect(r.timedOut).toBe(true);
    expect(r.exitCode).toBeNull();
    expect(gateFailed(r)).toBe(true);
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(formatGate('sleepy', r, 400)).toBe(`gate: sleepy timed out after 0s (${r.shell})`);
  });

  it('runs in the given folder and never passes CLAUDE or ANTHROPIC variables to the command', async () => {
    process.env.CLAUDE_TEST_GATE_LEAK = 'x';
    process.env.ANTHROPIC_TEST_GATE_LEAK = 'x';
    try {
      const r = await runGate('node -e "console.log(Object.keys(process.env).filter((k) => /^(CLAUDE|ANTHROPIC)/i.test(k)).length, process.cwd())"', cwd);
      expect(r.exitCode).toBe(0);
      expect(r.tail.startsWith('0 ')).toBe(true);
    } finally {
      delete process.env.CLAUDE_TEST_GATE_LEAK;
      delete process.env.ANTHROPIC_TEST_GATE_LEAK;
    }
  });

  it('a command that cannot start is a failure, not a throw', async () => {
    const r = await runGate('node -e "process.exit(0)"', 'C:\this\folder\does\not\exist');
    expect(gateFailed(r)).toBe(true);
  });
});

describe('gateTail and formatGate', () => {
  it('keeps the last 20 lines, lines with ERROR first', () => {
    const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
    lines[2] = 'ERROR early failure';
    lines[10] = 'TypeError: nope';
    const tail = gateTail(lines.join('\n')).split('\n');
    expect(tail).toHaveLength(20);
    expect(tail.slice(0, 2)).toEqual(['ERROR early failure', 'TypeError: nope']);
    expect(tail[tail.length - 1]).toBe('line 40');
    expect(tail).not.toContain('line 3');
  });

  it('drops blank lines and colour codes and cuts long lines', () => {
    expect(gateTail('\n\n\u001b[31mred\u001b[0m\n\n')).toBe('red');
    expect(gateTail('x'.repeat(500)).length).toBeLessThanOrEqual(300);
  });

  it('formats one line when green, the tail under it when red', () => {
    expect(formatGate('npm test', { exitCode: 0, tail: 'ok', timedOut: false })).toBe('gate: npm test exit 0');
    expect(formatGate('npm test', { exitCode: 1, tail: 'ERROR a\nb', timedOut: false })).toBe('gate: npm test exit 1\nERROR a\nb');
  });

  it('builds a cmd.exe line on Windows only when no sh exists, and sh -c otherwise', () => {
    expect(shellInvocation('echo hi', 'win32', { ComSpec: 'C:/Windows/system32/cmd.exe' }, null)).toEqual({ file: 'C:/Windows/system32/cmd.exe', args: ['/d', '/s', '/c', '"echo hi"'], verbatim: true, shell: 'cmd' });
    expect(shellInvocation('echo hi', 'win32', {}, 'C:/Git/bin/sh.exe')).toEqual({ file: 'C:/Git/bin/sh.exe', args: ['-c', 'echo hi'], verbatim: false, shell: 'sh' });
    expect(shellInvocation('echo hi', 'linux')).toEqual({ file: 'sh', args: ['-c', 'echo hi'], verbatim: false, shell: 'sh' });
  });

  it('finds sh.exe on PATH first, then in the Git for Windows folders, else null', () => {
    const has = (...found: string[]) => (p: string) => found.map((f) => f.replace(/\//g, '\\')).includes(p);
    expect(findPosixShell({ PATH: 'C:/a;C:/Git/usr/bin' }, has('C:/Git/usr/bin/sh.exe'))).toBe('C:\\Git\\usr\\bin\\sh.exe');
    expect(findPosixShell({ PATH: 'C:/a', ProgramFiles: 'D:/PF' }, has('D:/PF/Git/bin/sh.exe'))).toBe('D:\\PF\\Git\\bin\\sh.exe');
    expect(findPosixShell({ PATH: 'C:/a' }, () => false)).toBeNull();
  });

  it('names the shell in the gate line only when the gate is red', () => {
    expect(formatGate('c', { exitCode: 0, tail: '', timedOut: false, shell: 'sh' })).toBe('gate: c exit 0');
    expect(formatGate('c', { exitCode: 1, tail: '', timedOut: false, shell: 'sh' })).toBe('gate: c exit 1 (sh)');
    expect(formatGate('c', { exitCode: null, tail: '', timedOut: true, shell: 'cmd' }, 1000)).toBe('gate: c timed out after 1s (cmd)');
  });

  it('runs a POSIX-only command line when a POSIX shell exists', async () => {
    if (shellInvocation('x').shell !== 'sh') return;
    const r = await runGate('test -f package.json && echo ok', cwd);
    expect(r.exitCode).toBe(0);
  });
});

// ---- through the service and the real manager ----

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup(settings: Record<string, unknown>) {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  rt.manager.updateSettings({ rosterReminders: false, maxConcurrentAgents: 12, ...settings } as never);
  const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  return { rt, svc: rt.console, boss };
}
const idOf = (rt: TestRuntime, name: string) => rt.manager.listAgents().find((a) => a.config.name === name)!.config.id;
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const FOOTER = /\n\(\S[^\n]*: [\d.]+k tokens, [\d.]+k context, \d+ turns?\)$/;
const resultOf = (rt: TestRuntime, boss: string, name: string) => userTexts(rt, boss).find((t) => t.startsWith(`[result from ${name}]`))?.replace(FOOTER, '');
const RED = 'node -e "console.log(\'ERROR broke\'); process.exit(3)"';
const GREEN = 'node -e "process.exit(0)"';

describe('gate on report', () => {
  it('bounces a red gate once, then delivers the next report with the gate result', async () => {
    const { rt, svc, boss } = setup({ gate: 'report' });
    svc.spawn(boss, { name: 'w', task: 'start', check: RED });
    const bounce = gateBounce('ERROR broke');
    await until(() => userTexts(rt, idOf(rt, 'w')).includes(bounce));
    expect(resultOf(rt, boss, 'w')).toBeUndefined();
    await until(() => resultOf(rt, boss, 'w') !== undefined);
    expect(resultOf(rt, boss, 'w')).toBe(`[result from w]\necho: ${bounce}\ngate: ${RED} exit 3 (sh)\nERROR broke`);
    expect(userTexts(rt, idOf(rt, 'w')).filter((t) => t === bounce)).toHaveLength(1);
  });

  it('a green gate adds one line and nothing is bounced', async () => {
    const { rt, svc, boss } = setup({ gate: 'report' });
    svc.spawn(boss, { name: 'w', task: 'start', check: GREEN });
    await until(() => resultOf(rt, boss, 'w') !== undefined);
    expect(resultOf(rt, boss, 'w')).toBe(`[result from w]\necho: Check: ${GREEN}\nNotes: start\ngate: ${GREEN} exit 0`);
  });

  it('gate off: the check is not run and the report is untouched', async () => {
    const { rt, svc, boss } = setup({ gate: 'off' });
    svc.spawn(boss, { name: 'w', task: 'start', check: RED });
    await until(() => resultOf(rt, boss, 'w') !== undefined);
    expect(resultOf(rt, boss, 'w')).toBe(`[result from w]\necho: Check: ${RED}\nNotes: start`);
  });

  it('a worker without a check is not gated', async () => {
    const { rt, svc, boss } = setup({ gate: 'report+finish', gateCommand: RED });
    svc.spawn(boss, { name: 'w', task: 'start' });
    await until(() => resultOf(rt, boss, 'w') !== undefined);
    expect(resultOf(rt, boss, 'w')).toBe('[result from w]\necho: start');
  });
});

describe('gate on finish', () => {
  it('refuses a finish while gateCommand is red, with its output, and accepts it once green', async () => {
    const { rt, svc, boss } = setup({ gate: 'report+finish', gateCommand: RED });
    const first = await svc.finish(boss, { outcome: 'done' });
    expect(first).toBe(`error: you cannot finish yet: gate: ${RED} exit 3 (sh)\nERROR broke`);
    expect(await svc.finish(boss, { outcome: 'done' })).toBe(first); // still red: refused again
    expect(rt.manager.getAgent(boss).finished).toBeNull();
    rt.manager.updateSettings({ gateCommand: GREEN } as never);
    expect(await svc.finish(boss, { outcome: 'done' })).toBe('ok: you are finished. Reply with one short closing line.');
  });

  it('does not run the command when gate is report only or gateCommand is empty', async () => {
    const a = setup({ gate: 'report', gateCommand: RED });
    expect(await a.svc.finish(a.boss, { outcome: 'done' })).toBe('ok: you are finished. Reply with one short closing line.');
    const b = setup({ gate: 'report+finish', gateCommand: '' });
    expect(await b.svc.finish(b.boss, { outcome: 'done' })).toBe('ok: you are finished. Reply with one short closing line.');
  });

  it('checks the other finish guards first (a red gate does not hide an open question)', async () => {
    const { svc, boss } = setup({ gate: 'report+finish', gateCommand: RED });
    svc.spawn(boss, { name: 'w', task: 'hang' });
    expect(await svc.finish(boss, { outcome: 'done' })).toMatch(/^error: you cannot finish yet: .*still working|^error: you cannot finish yet: 1 subagent/s);
  });
});
