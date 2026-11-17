import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, type TestRuntime } from '../../test/helpers.js';
import { config } from '../config.js';

/** hooks/owns-guard-hook.mjs and its server-side counter (spawn.owns). */

const HOOK = path.join(path.dirname(config.finishStopHook), 'owns-guard-hook.mjs');
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'owns-'));

function run(tool: string, input: Record<string, unknown>, env: Record<string, string | undefined>): { status: number | null; stdout: string; stderr: string } {
  const e: Record<string, string | undefined> = { ...process.env, CONSOLE_WORKDIR: WORK, ...env };
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input }), encoding: 'utf8', env: e as NodeJS.ProcessEnv });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
const OWNS = JSON.stringify(['src/a.ts', 'tests/']);
const block = { CONSOLE_OWNS: OWNS };

describe('hooks/owns-guard-hook.mjs', () => {
  it('passes owned files, files under an owned directory, and calls without a path, silently', () => {
    for (const env of [block, { ...block, CONSOLE_OWNS_MODE: 'warn' }]) { // a leftover mode variable changes nothing
      for (const [tool, input] of [
        ['Write', { file_path: path.join(WORK, 'src', 'a.ts') }],
        ['Edit', { file_path: 'src/a.ts' }],
        ['Write', { file_path: path.join(WORK, 'tests', 'deep', 'x.test.ts') }],
        ['NotebookEdit', { notebook_path: 'tests/n.ipynb' }],
        ['Write', {}],
        ['Read', { file_path: 'elsewhere.txt' }],
      ] as const) {
        const r = run(tool, input, env);
        expect(r, `${tool} ${JSON.stringify(input)}`).toEqual({ status: 0, stdout: '', stderr: '' });
      }
    }
  });

  it('a write outside the list: exit 2 with the message on stderr', () => {
    const r = run('Write', { file_path: path.join(WORK, 'src', 'b.ts') }, block);
    expect(r.status).toBe(2);
    expect(r.stderr).toBe(`[console] src/b.ts is owned by another worker or your parent (your files: src/a.ts, tests/): ask your parent instead of writing it. A scratch file such as a check script goes in ${os.tmpdir().split('\\').join('/')}\n`);
    expect(r.stdout).toBe('');
  });

  it('there is no warn mode any more: a leftover CONSOLE_OWNS_MODE=warn still blocks', () => {
    const r = run('MultiEdit', { file_path: 'src/b.ts' }, { ...block, CONSOLE_OWNS_MODE: 'warn' });
    expect(r.status).toBe(2);
    expect(r.stdout).toBe('');
  });

  it('a prefix of an owned name is not owned; a file outside the work folder is not owned', () => {
    expect(run('Write', { file_path: 'src/a.tsx' }, block).status).toBe(2);
    expect(run('Write', { file_path: 'testsuite/x' }, block).status).toBe(2);
    expect(run('Write', { file_path: path.join(os.homedir(), 'not-the-project', 'x') }, block).status).toBe(2);
  });

  it('the system temp folder outside the work folder is always writable (check scripts, scratch notes)', () => {
    expect(run('Write', { file_path: path.join(os.tmpdir(), 'steps.mjs') }, block).status).toBe(0);
    expect(run('Write', { file_path: path.join(os.tmpdir(), 'checks', 'a.mjs') }, { CONSOLE_OWNS: '[]', CONSOLE_OWNS_SET: '1' }).status).toBe(0);
    // the work folder of these tests is itself under the temp folder: inside it, only owned files pass
    expect(run('Write', { file_path: path.join(WORK, 'src', 'b.ts') }, block).status).toBe(2);
  });

  it('handles backslashes and case (Windows paths)', () => {
    expect(run('Write', { file_path: 'Tests\\Deep\\x.ts' }, block).status).toBe(0);
    expect(run('Write', { file_path: 'SRC\\A.TS' }, block).status).toBe(0);
    expect(run('Write', { file_path: 'src\\b.ts' }, block).status).toBe(2);
  });

  it('never blocks without an owns list, with a broken one, or on bad input', () => {
    expect(run('Write', { file_path: 'x' }, { CONSOLE_OWNS: undefined }).status).toBe(0);
    expect(run('Write', { file_path: 'x' }, { CONSOLE_OWNS: '[]' }).status).toBe(0); // no CONSOLE_OWNS_SET: not a real list
    expect(run('Write', { file_path: 'x' }, { CONSOLE_OWNS: '{nope' }).status).toBe(0);
    expect(run('Write', { file_path: 'x' }, { CONSOLE_OWNS: '{nope', CONSOLE_OWNS_SET: '1' }).status).toBe(0);
    const bad = spawnSync(process.execPath, [HOOK], { input: 'not json', encoding: 'utf8' });
    expect(bad.status).toBe(0);
  });

  it('C10: an empty owns list that is real (CONSOLE_OWNS_SET=1) blocks every Write and Edit, and nothing else', () => {
    const none = { CONSOLE_OWNS: '[]', CONSOLE_OWNS_SET: '1' };
    for (const [tool, input] of [
      ['Write', { file_path: 'index.html' }],
      ['Edit', { file_path: path.join(WORK, 'src', 'a.ts') }],
      ['MultiEdit', { file_path: 'tests/x.ts' }],
      ['NotebookEdit', { notebook_path: 'n.ipynb' }],
    ] as const) {
      const r = run(tool, input, none);
      expect(r.status, `${tool} ${JSON.stringify(input)}`).toBe(2);
      expect(r.stderr).toMatch(/^\[console\] .+ is owned by another worker or your parent \(your task owns no files\): ask your parent instead of writing it\. A scratch file such as a check script goes in .+\n$/);
    }
    expect(run('Write', { file_path: 'index.html' }, none).stderr).toContain('[console] index.html is owned by another worker or your parent (your task owns no files): ask your parent instead of writing it.');
    expect(run('Read', { file_path: 'index.html' }, none).status).toBe(0);
    expect(run('Write', {}, none).status).toBe(0);
  });
});

describe('denied writes in the parent report', () => {
  let rt: TestRuntime | undefined;
  afterEach(async () => {
    await rt?.cleanup();
    rt = undefined;
  });

  it('counts failed tool results carrying the hook message and appends the count once per report', () => {
    process.env.LOG_LEVEL = 'silent';
    rt = makeRuntime();
    const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    rt.console.spawn(boss, { name: 'w', task: 'hang', owns: ['a.txt'] });
    const w = rt.manager.listAgents().find((a) => a.config.name === 'w')!.config.id;
    const msg = 'PreToolUse:Write hook error: [node "x"]: [console] b.txt is owned by another worker or your parent: message your parent instead of writing it';
    rt.console.onWorkerToolResult(w, false, msg);
    rt.console.onWorkerToolResult(w, false, msg);
    rt.console.onWorkerToolResult(w, false, 'some other error');
    rt.console.onWorkerToolResult(w, true, msg);
    expect(rt.console.reviewWorkerReport(w, boss, 'all done')).toEqual({ text: 'all done\ndenied writes: 2' });
    expect(rt.console.reviewWorkerReport(w, boss, 'again')).toEqual({ text: 'again' }); // the count starts again after each report
  });
});
