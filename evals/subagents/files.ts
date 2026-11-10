/** The work folder of a run: setting it up before the prompt, and reading it back for scoring. */
import fs from 'node:fs';
import path from 'node:path';

const TEXT_EXT = new Set(['.html', '.htm', '.css', '.js', '.mjs', '.json', '.txt', '.md', '.svg', '.tmp', '.csv', '']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.claude']);
const MAX_FILE = 300_000;
const MAX_FILES = 200;

/**
 * Writes a minimal package.json into `dir` (the parent of a run's work folder) unless it has one. Run folders sit under the repo,
 * whose package.json has "type":"module": without this a worker's CommonJS `node x.js` fails there.
 */
export function ensureRunPackageJson(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'package.json');
  if (!fs.existsSync(file)) fs.writeFileSync(file, '{"name":"workspace","private":true}\n');
}

/** Writes the scenario's pre-existing files (paths relative to `dir`, forward slashes). */
export function writeSetup(dir: string, files: Record<string, string> | undefined): void {
  for (const [name, content] of Object.entries(files ?? {})) {
    const target = path.join(dir, ...name.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

/**
 * Copies a seed folder (a fixture app or library, `evals/subagents/fixtures/<name>`) into the work folder before the prompt is sent.
 * Bytes are copied as they are (the `bugfix` check hashes them). Throws when the seed folder does not exist.
 */
export function seedWork(dir: string, seedDir: string): void {
  if (!fs.existsSync(seedDir) || !fs.statSync(seedDir).isDirectory()) throw new Error(`the seed folder ${seedDir} does not exist`);
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(seedDir, dir, { recursive: true, force: true });
}

/** Every file under `dir`: relative path with forward slashes to its text ('' for binary or very large files). */
export function readWorkFiles(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string, rel: string): void => {
    if (Object.keys(out).length >= MAX_FILES) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const relPath = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(path.join(current, e.name), relPath);
      } else if (e.isFile()) {
        const full = path.join(current, e.name);
        let text = '';
        try {
          if (TEXT_EXT.has(path.extname(e.name).toLowerCase()) && fs.statSync(full).size <= MAX_FILE) text = fs.readFileSync(full, 'utf8');
        } catch {
          /* unreadable: keep the name with empty text */
        }
        out[relPath] = text;
      }
    }
  };
  walk(dir, '');
  return out;
}

/** Writes `data` as pretty JSON, creating the folder when needed. */
export const writeJson = (file: string, data: unknown): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
};

/** The parsed JSON of a file, or null when it is missing or not JSON. */
export function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** A folder path with forward slashes, as the reports print it. */
export const relDir = (dir: string): string => dir.replace(/\\/g, '/');
