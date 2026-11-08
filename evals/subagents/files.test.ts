import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureRunPackageJson } from './files.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'run-'));
  dirs.push(d);
  return d;
};

describe('ensureRunPackageJson', () => {
  it('writes a minimal package.json once and keeps an existing one', () => {
    const dir = path.join(tmp(), 'scenario', 'haiku-1');
    ensureRunPackageJson(dir);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))).toEqual({ name: 'workspace', private: true });
    fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"kept"}');
    ensureRunPackageJson(dir);
    expect(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).toBe('{"name":"kept"}');
  });

  it('a CommonJS script in <dir>/work runs although an ancestor says "type":"module"', () => {
    const root = tmp();
    fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
    const dir = path.join(root, 'run');
    const work = path.join(dir, 'work');
    fs.mkdirSync(work, { recursive: true });
    ensureRunPackageJson(dir);
    fs.writeFileSync(path.join(work, 'x.js'), 'console.log(typeof require)');
    expect(execFileSync(process.execPath, ['x.js'], { cwd: work }).toString().trim()).toBe('function');
  });
});
