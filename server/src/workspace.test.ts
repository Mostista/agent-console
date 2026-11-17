import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WORKSPACE_PACKAGE_JSON, ensureWorkspaceDir } from './workspace.js';

const dirs: string[] = [];
const tmp = (): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('ensureWorkspaceDir', () => {
  it('creates the folder with a package.json that stops the lookup', () => {
    const dir = path.join(tmp(), 'a', 'workspace');
    ensureWorkspaceDir(dir);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))).toEqual({ name: 'workspace', private: true });
    expect(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).toBe(WORKSPACE_PACKAGE_JSON);
  });

  it('keeps an existing package.json', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"mine"}');
    ensureWorkspaceDir(dir);
    expect(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).toBe('{"name":"mine"}');
  });

  it('CommonJS code runs in a workspace under a "type":"module" package', async () => {
    const root = tmp();
    fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
    const dir = path.join(root, 'workspace');
    ensureWorkspaceDir(dir);
    fs.writeFileSync(path.join(dir, 'x.js'), 'const fs = require("fs"); console.log(typeof fs.readFileSync);');
    const { execFileSync } = await import('node:child_process');
    expect(execFileSync(process.execPath, ['x.js'], { cwd: dir }).toString().trim()).toBe('function');
  });

  it('writes it only inside the given checkout: a folder of the user outside it gets no file', () => {
    const repo = tmp();
    const inside = path.join(repo, 'data', 'workspace');
    const outside = path.join(tmp(), 'my-project');
    ensureWorkspaceDir(inside, repo);
    ensureWorkspaceDir(outside, repo);
    expect(fs.existsSync(path.join(inside, 'package.json'))).toBe(true);
    expect(fs.existsSync(outside)).toBe(true);
    expect(fs.existsSync(path.join(outside, 'package.json'))).toBe(false);
  });
});
