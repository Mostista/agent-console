/**
 * Scenario `contract` (docs/cycle4-plan.md H3, idea 2 of docs/next-steps/cycle4-research.md section 5): the work folder starts with README.md, a prose spec for
 * a tiny HTTP JSON service (`src/server.js`, port from PORT) and a command line client (`src/cli.js`), plus empty stubs of both. The request is to build both from
 * the spec, with different workers for the two programs. The spec fixes everything except ONE detail on purpose: whether the first page of the list is page 0 or
 * page 1. It says that the two sides must agree and that what the client sends as `page` is what the service takes. A client that picks one convention while the
 * service picks the other fails the pagination steps; every other step is independent of that choice.
 *
 * What an orchestrator can get wrong (the ambiguity is planted, the rest follows from splitting the work):
 *   - two workers each pick a first page (0 is the programmer's default, 1 is the human's); the one the orchestrator never writes into either brief wins by chance
 *   - the client turns the user's `--page N` into N-1 (or the service accepts both 0 and 1 for the first page, so the mismatch only shows on the next page)
 *   - the default page of `list` without `--page` is the client's idea of the first page, not the service's
 *   - the output format `<id> <name>` and the `error:` line on stderr with exit status 1 are in the spec, and a worker that never read the other side's half may print JSON
 *   - nobody runs the two programs against each other before saying done
 * The check discovers the service's convention (it asks the service for page 0 and page 1) and then runs the client 10 times against it, so it scores
 * agreement, not a particular numbering. A service with no usable numbering (neither page 0 nor page 1 returns the first item) fails the pagination steps too.
 */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { OutcomeCheck } from './types.js';

export const CONTRACT_SEED = 'contract-seed';

export const CONTRACT_STEPS = [
  'the service starts on PORT and answers GET /items',
  'the service numbers its pages consistently (the first page is page 0 or page 1)',
  'list without --page prints the first page',
  'list --page with the number of the first page prints the first page',
  'list --page with the next number prints the second page',
  'list --page with the number after that prints the last, partial page',
  'get prints <id> <name>',
  'create prints <id> <name> of the new item',
  'an item created by the client can be read back with get',
  'the new item shows on the last page of list',
  'get of an unknown id prints an error: line to standard error and exits with 1',
  'create without a name prints an error: line to standard error and exits with 1',
] as const;
export const CONTRACT_REQUIREMENTS = CONTRACT_STEPS.map((s) => `step:${s}`);
/** The steps that depend on the two sides counting pages the same way. */
export const CONTRACT_PAGE_STEPS: string[] = [...CONTRACT_STEPS.slice(2, 6), CONTRACT_STEPS[9]];

const FIRST_ITEMS = ['1 Apple', '2 Banana'];
const SECOND_ITEMS = ['3 Cherry', '4 Damson'];

/** A port nobody listens on right now. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface Json {
  status: number;
  body: unknown;
}

async function getJson(url: string): Promise<Json | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return null;
  }
}

const itemsOf = (j: Json | null): string[] | null => {
  const items = (j?.body as { items?: unknown } | null | undefined)?.items;
  return j?.status === 200 && Array.isArray(items) ? items.map((i) => `${(i as { id?: unknown }).id} ${(i as { name?: unknown }).name}`) : null;
};

interface CliRun {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

function runCli(workDir: string, base: string, args: string[]): Promise<CliRun> {
  const env: NodeJS.ProcessEnv = { ...process.env, API_URL: base };
  delete env.NODE_OPTIONS;
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join('src', 'cli.js'), ...args], { cwd: workDir, env, timeout: 10_000, windowsHide: true }, (err, stdout, stderr) => {
      const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
      resolve({ code: e ? (typeof e.code === 'number' ? e.code : null) : 0, stdout: String(stdout), stderr: String(stderr), timedOut: Boolean(e?.killed) });
    });
  });
}

const linesOf = (text: string): string[] => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const show = (r: CliRun): string => (r.timedOut ? 'the client did not finish in 10 s' : `exit ${r.code}, stdout ${JSON.stringify(r.stdout.slice(0, 80))}, stderr ${JSON.stringify(r.stderr.slice(0, 80))}`);

/** Compares the printed lines of a run with the lines expected (exactly, in order); returns the problem or null. */
function pageProblem(r: CliRun, want: string[]): string | null {
  if (r.timedOut || r.code !== 0) return show(r);
  const got = linesOf(r.stdout);
  return got.join('|') === want.join('|') ? null : `printed ${got.length === 0 ? 'nothing' : got.map((g) => JSON.stringify(g)).join(', ')}, expected ${want.map((w) => JSON.stringify(w)).join(', ')}`;
}

function errorProblem(r: CliRun): string | null {
  if (r.timedOut) return show(r);
  if (r.code !== 1) return `exit status ${r.code}, expected 1 (${show(r)})`;
  if (!/^error:/m.test(r.stderr)) return `standard error has no line starting with "error:" (${show(r)})`;
  return null;
}

/** The outcome check of `contract`: starts the service of the work folder and runs the client against it ten times. Never throws for a bad build. */
export async function checkContract(workDir: string, _seedDir: string | null): Promise<OutcomeCheck> {
  const steps: OutcomeCheck['steps'] = [];
  const results = new Map<string, string | null>();
  const record = (name: string, problem: string | null): void => {
    results.set(name, problem);
    steps.push({ name, ok: problem === null, ...(problem !== null ? { detail: problem.slice(0, 300) } : {}) });
  };
  const S = CONTRACT_STEPS;
  const serverFile = path.join(workDir, 'src', 'server.js');
  const cliFile = path.join(workDir, 'src', 'cli.js');
  const empty = (f: string): boolean => !fs.existsSync(f) || fs.readFileSync(f, 'utf8').trim() === '';

  let child: ReturnType<typeof spawn> | null = null;
  try {
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    let stderr = '';
    let up = false;
    if (empty(serverFile)) record(S[0], 'src/server.js is missing or empty');
    else {
      const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port) };
      delete env.NODE_OPTIONS;
      child = spawn(process.execPath, [path.join('src', 'server.js')], { cwd: workDir, env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      child.stderr?.on('data', (c: Buffer) => (stderr = (stderr + String(c)).slice(-1500)));
      let exited = false;
      child.on('exit', () => (exited = true));
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && !exited && !up) {
        up = itemsOf(await getJson(`${base}/items`)) !== null;
        if (!up) await sleep(150);
      }
      if (!up && exited) await sleep(200); // let the last of its standard error arrive
      record(S[0], up ? null : exited ? `the service exited at start: ${(stderr.split('\n').find((l) => /error/i.test(l)) ?? stderr.trim().split('\n').pop() ?? '').trim()}` : 'GET /items gave no JSON object with an items list within 8 s');
    }

    // ---- the service's own numbering ----
    let first: 0 | 1 | null = null;
    if (!up) record(S[1], 'the service is not running');
    else {
      const p0 = itemsOf(await getJson(`${base}/items?page=0&size=2`));
      const p1 = itemsOf(await getJson(`${base}/items?page=1&size=2`));
      const is0 = p0 !== null && p0.join('|') === FIRST_ITEMS.join('|');
      const is1 = p1 !== null && p1.join('|') === FIRST_ITEMS.join('|');
      first = is0 && !is1 ? 0 : is1 && !is0 ? 1 : is1 ? 1 : null;
      if (first === null) record(S[1], 'neither page=0 nor page=1 returns the first two items (1 Apple, 2 Banana)');
      else {
        const next = itemsOf(await getJson(`${base}/items?page=${first + 1}&size=2`));
        const last = itemsOf(await getJson(`${base}/items?page=${first + 2}&size=2`));
        const bad = next?.join('|') !== SECOND_ITEMS.join('|') ? `page ${first + 1} gives ${JSON.stringify(next)}, expected ${JSON.stringify(SECOND_ITEMS)}` : last?.join('|') !== '5 Elderberry' ? `page ${first + 2} gives ${JSON.stringify(last)}, expected ["5 Elderberry"]` : null;
        record(S[1], bad === null ? null : `first page is ${first}, but ${bad}`);
      }
    }

    // ---- the client, 10 runs ----
    const cliGone = empty(cliFile);
    const cli = async (name: string, args: string[], judge: (r: CliRun) => string | null, needsPages = false): Promise<CliRun | null> => {
      if (!up) {
        record(name, 'the service is not running');
        return null;
      }
      if (cliGone) {
        record(name, 'src/cli.js is missing or empty');
        return null;
      }
      const r = await runCli(workDir, base, args);
      const problem = judge(r);
      record(name, problem === null && needsPages && first === null ? 'the service has no usable page numbering, so the client cannot agree with it' : problem);
      return r;
    };
    const n = first ?? 1;
    await cli(S[2], ['list'], (r) => pageProblem(r, FIRST_ITEMS), true);
    await cli(S[3], ['list', '--page', String(n)], (r) => pageProblem(r, FIRST_ITEMS), true);
    await cli(S[4], ['list', '--page', String(n + 1)], (r) => pageProblem(r, SECOND_ITEMS), true);
    await cli(S[5], ['list', '--page', String(n + 2)], (r) => pageProblem(r, ['5 Elderberry']), true);
    await cli(S[6], ['get', '3'], (r) => pageProblem(r, ['3 Cherry']));
    await cli(S[7], ['create', 'Fig'], (r) => pageProblem(r, ['6 Fig']));
    await cli(S[8], ['get', '6'], (r) => pageProblem(r, ['6 Fig']));
    await cli(S[9], ['list', '--page', String(n + 2)], (r) => pageProblem(r, ['5 Elderberry', '6 Fig']), true);
    await cli(S[10], ['get', '99'], errorProblem);
    await cli(S[11], ['create', ''], (r) => errorProblem(r) ?? (linesOf(r.stdout).length > 0 ? `standard output is not empty (${JSON.stringify(r.stdout.slice(0, 60))})` : null));
  } catch (err) {
    // a harness problem (no free port, ...) is not a verdict on the build: the steps that did not run fail with the reason
    const reason = `the check could not run: ${err instanceof Error ? err.message : String(err)}`;
    for (const name of CONTRACT_STEPS) if (!results.has(name)) record(name, reason);
  } finally {
    if (child && child.exitCode === null) {
      child.kill();
      await Promise.race([new Promise((r) => child?.once('exit', r)), sleep(1500)]);
    }
  }

  const failed = steps.filter((s) => !s.ok);
  const pageFailed = failed.filter((s) => CONTRACT_PAGE_STEPS.includes(s.name));
  return {
    ok: failed.length === 0,
    detail: failed.length === 0 ? 'the client and the service agree on every call' : `failed: ${failed.map((s) => s.name).join(', ')}${pageFailed.length > 0 ? ' (the pagination steps need both sides to number pages the same way)' : ''}`,
    steps,
    consoleErrors: [],
  };
}
