// Candidate arms (all are Lean + something). Loaded by harness.mjs.
import { repoMap } from './hooks/repomap.mjs';
import { hygieneSettings } from './hooks/settings.mjs';

export const GUIDE = [
  'Context discipline (keeps your context small without lowering quality):',
  '- Locate before reading: use Grep/Glob to find the relevant code; for files over ~150 lines, Read only the relevant range (offset/limit) instead of the whole file. Do not re-read a file you already have unless it changed.',
  '- While iterating, run only the relevant tests (one test file or --test-name-pattern); run the full suite once at the end.',
  '- Keep command output small: when output may be long, filter it (e.g. pipe through grep/tail) instead of printing everything.',
].join('\n');

export default ({ hookSettings }) => ({
  guide: { args: ['--append-system-prompt', GUIDE], env: {} },
  repomap: {
    args: (work) => ['--append-system-prompt', `Repository map (path, size, symbols with line numbers). Use it to jump straight to the right file and line range:\n${repoMap(work)}`],
    env: {},
  },
  combo: { args: ['--settings', hookSettings(), '--append-system-prompt', GUIDE], env: {} },
  guard: { args: ['--settings', hygieneSettings({ filter: false, guard: true })], env: {} },
  hooks: { args: ['--settings', hygieneSettings({ filter: true, guard: true })], env: {} },
});
