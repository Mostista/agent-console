import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { config } from '../config.js';

/** hooks/write-guard-hook.mjs: the detector (pure) and the hook process. */

type Found = { kind: 'redirect' | 'tee' | 'in-place' | 'claude'; target?: string } | null;
interface HookModule {
  findWrite(command: unknown): Found;
  ORCHESTRATOR_REASON: string;
  WORKER_REASON: string;
  SCRATCH_DIR: string;
}
const HOOK = config.writeGuardHook;
const { findWrite: detect, ORCHESTRATOR_REASON, WORKER_REASON, SCRATCH_DIR } = (await import(pathToFileURL(HOOK).href)) as HookModule;

const redirect = (target: string): Found => ({ kind: 'redirect', target });
const tee = (target: string): Found => ({ kind: 'tee', target });

const CASES: Array<[string, Found]> = [
  // plain redirects into project files
  ['echo hi > out.txt', redirect('out.txt')],
  ['echo hi >> notes.md', redirect('notes.md')],
  ['echo hi>out.txt', redirect('out.txt')],
  ['echo hi 1> out.txt', redirect('out.txt')],
  ['echo hi >| out.txt', redirect('out.txt')],
  ['cmd &> log.txt', redirect('log.txt')],
  ['cmd &>> log.txt', redirect('log.txt')],
  ['cmd >& log.txt', redirect('log.txt')],
  ['echo "a" > \'out file.txt\'', redirect('out file.txt')],
  ['echo a > "my file.txt"', redirect('my file.txt')],
  ['echo x > C:\\proj\\a.txt', redirect('C:\\proj\\a.txt')],
  ['echo x > "C:\\proj\\a.txt"', redirect('C:\\proj\\a.txt')],
  ['echo x > "$out"', redirect('$out')], // a variable target cannot be resolved: refused
  ['ls\npwd\necho done > status.txt', redirect('status.txt')],
  ['npm test && echo ok > result.txt', redirect('result.txt')],
  ['false || echo no >> log.md; echo next', redirect('log.md')],
  ['(cd sub && echo x > f.txt)', redirect('f.txt')],
  ['echo $(cat a > b.txt)', redirect('b.txt')], // a command substitution is a real command
  ['echo "$(date > stamp.txt)"', redirect('stamp.txt')], // also inside double quotes
  ['echo `cat a > c.txt`', redirect('c.txt')],
  ['[ "$a" > "$b" ]', redirect('$b')], // inside single brackets > is a real redirect
  // here-documents
  ["cat > app.js <<'EOF'\nconst a = 1 > 0;\nEOF", redirect('app.js')],
  ["cat <<'EOF' > app.js\nx\nEOF", redirect('app.js')],
  ["cat <<'EOF'\nA > B\nEOF", null],
  ['cat <<EOF\nA > B\nEOF\necho done', null],
  ['cat <<-EOF\n\tA > B\n\tEOF', null],
  ["cat <<'EOF'\nA > B\nEOF\necho x > after.txt", redirect('after.txt')],
  ['git commit -m "$(cat <<\'EOF\'\nFix: a > b, see "notes"\nEOF\n)"', null],
  // allowed targets: devices, descriptors, temp folders, process substitution
  ['npm test > /tmp/out.log 2>&1', null],
  ['npm test 2>&1 | tail -5', null],
  ['node build.js > /dev/null', null],
  ['node build.js >/dev/null 2>/dev/null', null],
  ['echo x > /dev/stderr', null],
  ['echo x >&2', null],
  ['echo x 1>&2', null],
  ['cmd 2>/dev/null', null],
  ['cmd 2> errors.txt', null], // 2> is ignored
  ['cmd 2>> errors.txt', null],
  ['cmd > "C:/Users/x/AppData/Local/Temp/out.txt"', null],
  ['cmd > "C:\\Users\\x\\AppData\\Local\\Temp\\out.txt"', null],
  ['cmd > $TEMP/out.txt', null],
  ['cmd > "${TMPDIR}/x"', null],
  ['cmd > $TMP/x.log', null],
  ['cmd > %TEMP%\\x.log', null],
  ['cmd > C:\\Users\\x\\AppData\\Local\\Temp\\out.txt', null], // unquoted: judged as typed
  ['cmd > $TEMPLATE/x', redirect('$TEMPLATE/x')], // not the temp variable
  ['cmd > "$(mktemp)"', null],
  ['diff <(a) <(b)', null],
  ['cmd > >(tee /tmp/log)', null],
  ['cmd > >(cat > out.txt)', redirect('out.txt')],
  // quoted text is not shell syntax
  ["git log --format='%s > %b'", null],
  ['grep -c ">" file.html', null],
  ['node -e "console.log(1 > 0)"', null],
  ['node -e "if (a > b) x()"', null],
  ['python -c "print(1>0)"', null],
  ['git commit -m "a > b"', null],
  ["echo $'a > b'", null],
  ['echo a \\> b', null],
  ['grep -E "a|b" x # > not a redirect in a comment', null],
  // comparisons
  ['[ $a -gt 1 ] && echo y', null],
  ['[[ $a > $b ]] && echo y', null],
  ['[[ $a > $b ]]&&echo y', null],
  ['(( a > 1 )) && echo y', null],
  ['echo $(( 3 > 1 ))', null],
  ['for ((i=0; i>-1 && i<3; i++)); do echo $i; done', null],
  // tee
  ['ls | tee out.txt', tee('out.txt')],
  ['ls | tee -a out.txt', tee('out.txt')],
  ['ls | tee /tmp/x', null],
  ['ls | tee /dev/stderr', null],
  ['ls | tee', null],
  // in-place edits
  ["sed -i 's/a/b/' app.js", { kind: 'in-place', target: 'sed -i' }],
  ["sed -i.bak 's/a/b/' app.js", { kind: 'in-place', target: 'sed -i' }],
  ["sed -ni 's/a/b/p' app.js", { kind: 'in-place', target: 'sed -i' }],
  ["sed --in-place 's/a/b/' app.js", { kind: 'in-place', target: 'sed -i' }],
  ["sed -n '1,5p' app.js", null],
  ["sed 's/a/b/' in.txt", null],
  ["sed -e 's/-i/x/' in.txt", null],
  ["perl -pi -e 's/a/b/' f", { kind: 'in-place', target: 'perl -i' }],
  ["perl -i -pe 's/a/b/' f", { kind: 'in-place', target: 'perl -i' }],
  ["perl -Mstrict -ne 'print' f", null],
  ['patch -p1 < fix.diff', { kind: 'in-place', target: 'patch' }],
  ["find . -name '*.js' -exec sed -i 's/a/b/' {} +", { kind: 'in-place', target: 'sed -i' }],
  ["git ls-files | xargs sed -i 's/a/b/'", { kind: 'in-place', target: 'sed -i' }],
  // another Claude
  ['claude -p "do it"', { kind: 'claude', target: 'claude' }],
  ['claude.exe --print x', { kind: 'claude', target: 'claude.exe' }],
  ['claude --resume abc', { kind: 'claude', target: 'claude' }],
  ['"C:/bin/claude.exe" --model claude-haiku-5-5 -p hi', { kind: 'claude', target: 'C:/bin/claude.exe' }],
  ['CLAUDE_X=1 env claude -p hi', { kind: 'claude', target: 'claude' }],
  ['npx claude -p hi', { kind: 'claude', target: 'claude' }],
  ['claude --version', null],
  // Decision: `echo claude -p` passes. `claude` counts only as the command word; as an argument it is text (a grep for the
  // string, a message that mentions the flag), and echo starts nothing.
  ['echo claude -p', null],
  ['grep -rn "claude -p" docs', null],
  // not a write: downloads, file management, ordinary commands
  ['curl -o out.html http://x', null], // a download is not a redirect: allowed
  ['cp a b', null],
  ['mv a b', null],
  ['rm a', null],
  ['mkdir d', null],
  ['touch f', null],
  ['npm install', null],
  ['npm test', null],
  ['cat < in.txt', null],
  ['cat <<< "a > b"', null],
  ['', null],
];

describe('findWrite', () => {
  it(`has at least 40 cases (${CASES.length})`, () => {
    expect(CASES.length).toBeGreaterThanOrEqual(40);
  });
  it.each(CASES)('%j', (command, expected) => {
    expect(detect(command)).toEqual(expected);
  });
  it('never throws on odd input', () => {
    for (const odd of [undefined, null, 42, '"unclosed', "'unclosed", '$(unclosed', '`unclosed', 'cat <<EOF\nno end', 'echo >', '((', '\\']) {
      expect(() => detect(odd)).not.toThrow();
    }
    expect(detect('echo >')).toBeNull();
  });
});

function run(input: unknown, role?: string): { status: number | null; stdout: string; stderr: string } {
  const env: Record<string, string | undefined> = { ...process.env, CONSOLE_ROLE: role };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  const r = spawnSync(process.execPath, [HOOK], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env: env as NodeJS.ProcessEnv });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
const bash = (command: string) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });

describe('hooks/write-guard-hook.mjs as a process', () => {
  it('is the configured hook file', () => {
    expect(path.basename(HOOK)).toBe('write-guard-hook.mjs');
  });

  it('denies with exit 2 and the role-specific text plus what was found', () => {
    const worker = run(bash('echo hi > app.js'));
    expect(worker).toEqual({ status: 2, stdout: '', stderr: `${WORKER_REASON} ${SCRATCH_DIR}\n(refused: redirect into app.js)\n` });
    const orch = run(bash('echo hi > app.js'), 'orchestrator');
    expect(orch).toEqual({ status: 2, stdout: '', stderr: `${ORCHESTRATOR_REASON} ${SCRATCH_DIR}\n(refused: redirect into app.js)\n` });
    expect(run(bash("sed -i 's/a/b/' f"), 'worker').stderr).toBe(`${WORKER_REASON} ${SCRATCH_DIR}\n(refused: in-place edit with sed -i)\n`);
    expect(ORCHESTRATOR_REASON).toMatch(/^\[console\] You do not change project files/);
    expect(WORKER_REASON).toMatch(/^\[console\] Change files with the Write and Edit tools/);
  });

  it('allows with exit 0 and no output, for either role', () => {
    for (const role of [undefined, 'orchestrator']) {
      expect(run(bash('npm test > /tmp/out.log 2>&1'), role)).toEqual({ status: 0, stdout: '', stderr: '' });
      expect(run({ tool_name: 'Write', tool_input: { command: 'echo > x' } }, role)).toEqual({ status: 0, stdout: '', stderr: '' });
      expect(run('not json', role)).toEqual({ status: 0, stdout: '', stderr: '' });
      expect(run({ tool_name: 'Bash', tool_input: {} }, role)).toEqual({ status: 0, stdout: '', stderr: '' });
    }
  });
});
