import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { USER_SECRET_HEADER, type AgentFilesResponse, type ApiErrorBody, type UploadAttachmentResponse } from '@console/shared';
import { buildTestApp, makeRuntime, TEST_AUTH, type TestRuntime } from '../../test/helpers.js';
import { ApiError } from '../errors.js';
import {
  buildOpenCommand,
  extensionOf,
  imageContentType,
  openPolicy,
  parseFilePath,
  rankFiles,
  sanitizeFileName,
  servedImageProblem,
  timestampPrefix,
  type OpenCommand,
} from './files.js';

const win = 'win32' as const;

describe('parseFilePath', () => {
  it('accepts absolute Windows paths and normalizes them', () => {
    expect(parseFilePath('C:\\Users\\me\\a.txt', win)).toBe('C:\\Users\\me\\a.txt');
    expect(parseFilePath('C:/Users/me/a b.txt', win)).toBe('C:\\Users\\me\\a b.txt');
    expect(parseFilePath('  "D:\\x\\y\\..\\z.png"  ', win)).toBe('D:\\x\\z.png');
    expect(parseFilePath('C:\\folder\\', win)).toBe('C:\\folder');
    expect(parseFilePath('C:\\', win)).toBe('C:\\');
  });

  it('decodes file:/// URLs', () => {
    expect(parseFilePath('file:///C:/Users/me/My%20Doc.txt', win)).toBe('C:\\Users\\me\\My Doc.txt');
    expect(parseFilePath('file://localhost/C:/x/%C3%A9.png', win)).toBe('C:\\x\\\u00e9.png');
    expect(parseFilePath('file:///C:/x/a.png#L10', win)).toBe('C:\\x\\a.png');
  });

  const refuses = (input: unknown) => expect(() => parseFilePath(input, win), String(input)).toThrow(ApiError);

  it('refuses relative paths, network shares, device paths, streams and junk', () => {
    refuses('');
    refuses('   ');
    refuses(42);
    refuses(undefined);
    refuses('relative\\a.txt');
    refuses('..\\a.txt');
    refuses('\\rooted\\a.txt');
    refuses('\\\\server\\share\\a.txt');
    refuses('//server/share/a.txt');
    refuses('\\\\?\\C:\\a.txt');
    refuses('file://server/share/a.txt');
    refuses('file:///etc/passwd');
    refuses('C:\\a.txt:hidden');
    refuses('C:\\a<b>.txt');
    refuses('C:\\a?.txt');
    refuses('C:\\a\0.txt');
    refuses('C:\\' + 'x'.repeat(1200));
    refuses('file:///C:/%00.txt');
  });

  it('accepts posix absolute paths on other platforms', () => {
    expect(parseFilePath('/home/me/a.txt', 'linux')).toBe('/home/me/a.txt');
    expect(() => parseFilePath('a/b', 'linux')).toThrow(ApiError);
  });
});

describe('extension policy', () => {
  it('opens ordinary documents, media and web files', () => {
    for (const f of ['C:\\a\\report.pdf', 'C:\\a\\notes.md', 'C:\\a\\pic.PNG', 'C:\\a\\data.csv', 'C:\\a\\page.html', 'C:\\a\\sheet.xlsx', 'C:\\a\\x.tar.gz', 'C:\\a\\main.ts']) {
      expect(openPolicy(f, win), f).toBe('open');
    }
  });

  it('never opens executables, scripts, installers, shortcuts or macro documents: it reveals them instead', () => {
    const names = ['a.exe', 'a.bat', 'a.cmd', 'a.ps1', 'a.vbs', 'a.js', 'a.msi', 'a.com', 'a.scr', 'a.lnk', 'a.reg', 'a.hta', 'a.EXE', 'a.Ps1', 'a.jse', 'a.wsf', 'a.dll', 'a.jar', 'a.url', 'a.py', 'a.docm', 'a.iso', 'a.appx'];
    for (const n of names) expect(openPolicy(`C:\\dir\\${n}`, win), n).toBe('reveal');
  });

  it('sees through double extensions and the trailing dots and spaces Windows ignores', () => {
    expect(openPolicy('C:\\a\\invoice.pdf.exe', win)).toBe('reveal');
    expect(openPolicy('C:\\a\\run.bat.', win)).toBe('reveal');
    expect(openPolicy('C:\\a\\run.bat . ', win)).toBe('reveal');
    expect(extensionOf('C:\\a\\run.bat. ', win)).toBe('bat');
  });

  it('reveals a file without an extension (nothing to open it with)', () => {
    expect(openPolicy('C:\\a\\LICENSE', win)).toBe('reveal');
  });
});

describe('buildOpenCommand', () => {
  it('uses Explorer without a shell', () => {
    expect(buildOpenCommand('C:\\a\\b.pdf', 'open', false, win)).toEqual({ file: 'explorer.exe', args: ['C:\\a\\b.pdf'] });
    expect(buildOpenCommand('C:\\a', 'open', true, win)).toEqual({ file: 'explorer.exe', args: ['C:\\a'] });
    expect(buildOpenCommand('C:\\a', 'reveal', true, win)).toEqual({ file: 'explorer.exe', args: ['C:\\a'] });
    expect(buildOpenCommand('C:\\a\\b.exe', 'reveal', false, win)).toEqual({ file: 'explorer.exe', args: ['/select,', 'C:\\a\\b.exe'] });
  });
});

describe('images served to the chat', () => {
  it('knows the image types and refuses everything else', () => {
    expect(imageContentType('C:\\a\\x.png', win)).toBe('image/png');
    expect(imageContentType('C:\\a\\x.JPG', win)).toBe('image/jpeg');
    expect(imageContentType('C:\\a\\x.jpeg', win)).toBe('image/jpeg');
    expect(imageContentType('C:\\a\\x.gif', win)).toBe('image/gif');
    expect(imageContentType('C:\\a\\x.webp', win)).toBe('image/webp');
    expect(imageContentType('C:\\a\\x.bmp', win)).toBe('image/bmp');
    expect(imageContentType('C:\\a\\x.svg', win)).toBe('image/svg+xml');
    expect(imageContentType('C:\\a\\x.html', win)).toBeNull();
    expect(imageContentType('C:\\a\\x.png.exe', win)).toBeNull();
    expect(imageContentType('C:\\a\\x', win)).toBeNull();
  });

  it('limits size and requires a file', () => {
    expect(servedImageProblem('C:\\a\\x.png', 1000, true, win)).toBeNull();
    expect(servedImageProblem('C:\\a\\x.png', 21 * 1024 * 1024, true, win)).toMatchObject({ status: 413, message: expect.stringMatching(/larger than 20 MB/) });
    expect(servedImageProblem('C:\\a\\x.png', 1, false, win)).toMatchObject({ status: 400 });
    expect(servedImageProblem('C:\\a\\x.txt', 1, true, win)).toMatchObject({ status: 415, message: expect.stringMatching(/only png/) });
  });
});

describe('sanitizeFileName', () => {
  it('keeps normal names', () => {
    expect(sanitizeFileName('report final.pdf')).toBe('report final.pdf');
    expect(sanitizeFileName('Screenshot (2).png')).toBe('Screenshot (2).png');
  });

  it('drops folders, traversal and forbidden characters', () => {
    expect(sanitizeFileName('..\\..\\Windows\\system32\\evil.dll')).toBe('evil.dll');
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('a<b>c:d"e|f?g*h.txt')).toBe('a_b_c_d_e_f_g_h.txt');
    expect(sanitizeFileName('tab\there\n.txt')).toBe('tab_here_.txt');
  });

  it('handles reserved names, dots, empties and long names', () => {
    expect(sanitizeFileName('CON.txt')).toBe('_CON.txt');
    expect(sanitizeFileName('nul')).toBe('_nul');
    expect(sanitizeFileName('com1.log')).toBe('_com1.log');
    expect(sanitizeFileName('name. . ')).toBe('name');
    expect(sanitizeFileName('...')).toBe('file');
    expect(sanitizeFileName('')).toBe('file');
    expect(sanitizeFileName(undefined)).toBe('file');
    const long = sanitizeFileName(`${'x'.repeat(300)}.pdf`);
    expect(long.length).toBeLessThanOrEqual(100);
    expect(long.endsWith('.pdf')).toBe(true);
  });
});

describe('timestampPrefix', () => {
  it('is yyyymmdd-hhmmss in local time', () => {
    expect(timestampPrefix(new Date(2026, 9, 31, 15, 30, 12))).toBe('20261031-153012');
    expect(timestampPrefix(new Date(2026, 0, 2, 3, 4, 5))).toBe('20260102-030405');
  });
});

describe('rankFiles', () => {
  const e = (rel: string, isDir = false) => ({ rel, path: `C:\\w\\${rel.replace(/\//g, '\\')}`, isDir });
  const entries = [e('src', true), e('src/app.ts'), e('src/deep/er/app.test.ts'), e('README.md'), e('docs/app-notes.md'), e('web/Apple.tsx'), e('package.json')];

  it('lists the shallowest entries for an empty query', () => {
    expect(rankFiles(entries, '').map((x) => x.rel).slice(0, 3)).toEqual(['package.json', 'README.md', 'src']);
  });

  it('puts names that start with the query first, then names containing it, then paths containing it', () => {
    expect(rankFiles(entries, 'app').map((x) => x.rel)).toEqual(['docs/app-notes.md', 'src/app.ts', 'web/Apple.tsx', 'src/deep/er/app.test.ts']);
    expect(rankFiles(entries, 'src').map((x) => x.rel)[0]).toBe('src');
  });

  it('needs every word, ignores case and caps the result', () => {
    expect(rankFiles(entries, 'APP test').map((x) => x.rel)).toEqual(['src/deep/er/app.test.ts']);
    expect(rankFiles(entries, 'nothing-like-this')).toEqual([]);
    expect(rankFiles(entries, '', 2)).toHaveLength(2);
  });
});

describe.skipIf(process.platform !== 'win32')('file routes', () => {
  let app: FastifyInstance;
  let rt: TestRuntime;
  let work: string;
  let agentId: string;
  const launched: OpenCommand[] = [];

  beforeAll(async () => {
    process.env.LOG_LEVEL = 'silent';
    rt = makeRuntime();
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'files-'));
    agentId = rt.manager.createAgent({ name: 'filer', model: 'claude-haiku-5-5' }).config.id;
    rt.manager.setCwd(agentId, work);
    app = await buildTestApp(rt, { launchOpen: async (c) => void launched.push(c) });
    fs.mkdirSync(path.join(work, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(work, 'node_modules', 'pkg', 'index.js'), 'x');
    fs.mkdirSync(path.join(work, '.git'));
    fs.writeFileSync(path.join(work, '.git', 'config'), 'x');
    fs.mkdirSync(path.join(work, 'src'));
    fs.writeFileSync(path.join(work, 'src', 'main.ts'), 'x');
    fs.writeFileSync(path.join(work, 'notes.txt'), 'hello');
    fs.writeFileSync(path.join(work, 'tool.exe'), 'MZ');
    fs.writeFileSync(path.join(work, 'pic.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    fs.writeFileSync(path.join(work, 'vec.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    fs.writeFileSync(path.join(work, 'big.png'), Buffer.alloc(21 * 1024 * 1024));
  });
  afterAll(async () => {
    await app.close();
    await rt.cleanup();
    fs.rmSync(work, { recursive: true, force: true });
  });

  const err = (res: { json(): unknown }) => (res.json() as ApiErrorBody).error;
  const open = (body: unknown, headers: Record<string, string> = {}) => app.inject({ method: 'POST', url: '/api/open', payload: body as object, headers });

  it('POST /api/open opens a file in its default app, a folder in Explorer, and reveals on request', async () => {
    launched.length = 0;
    expect((await open({ path: path.join(work, 'notes.txt') })).json()).toEqual({ ok: true, revealed: false });
    expect((await open({ path: work })).json()).toEqual({ ok: true, revealed: false });
    expect((await open({ path: pathToFileUrl(path.join(work, 'notes.txt')), reveal: true })).json()).toEqual({ ok: true, revealed: true });
    expect(launched.map((c) => c.args)).toEqual([[path.join(work, 'notes.txt')], [work], ['/select,', path.join(work, 'notes.txt')]]);
    expect(launched.every((c) => c.file === 'explorer.exe')).toBe(true);
  });

  it('never opens an executable: it reveals it in its folder', async () => {
    launched.length = 0;
    expect((await open({ path: path.join(work, 'tool.exe') })).json()).toEqual({ ok: true, revealed: true });
    expect(launched).toEqual([{ file: 'explorer.exe', args: ['/select,', path.join(work, 'tool.exe')] }]);
  });

  it('refuses missing paths, bad input and requests without the secret', async () => {
    launched.length = 0;
    const missing = await open({ path: path.join(work, 'nope.txt') });
    expect(missing.statusCode).toBe(404);
    expect(err(missing).code).toBe('not_found');
    expect((await open({ path: 'relative.txt' })).statusCode).toBe(400);
    expect((await open({ path: '\\\\server\\share\\a.txt' })).statusCode).toBe(400);
    expect((await open({})).statusCode).toBe(400);
    expect((await open({ path: work, reveal: 'yes' })).statusCode).toBe(400);
    const noSecret = await open({ path: work }, { [USER_SECRET_HEADER]: 'wrong' });
    expect(noSecret.statusCode).toBe(401);
    expect(launched).toEqual([]);
  });

  const file = (p: string, secret: string | null = TEST_AUTH.secret, headers: Record<string, string> = {}) =>
    app.inject({ method: 'GET', url: `/api/file?path=${encodeURIComponent(p)}${secret ? `&s=${secret}` : ''}`, headers: { [USER_SECRET_HEADER]: '', ...headers } });

  it('GET /api/file serves images with the right type, and takes the secret from `s`', async () => {
    const png = await file(path.join(work, 'pic.png'));
    expect(png.statusCode).toBe(200);
    expect(png.headers['content-type']).toBe('image/png');
    expect(png.headers['x-content-type-options']).toBe('nosniff');
    expect(png.rawPayload.length).toBe(8);
    const svg = await file(path.join(work, 'vec.svg'));
    expect(svg.headers['content-type']).toBe('image/svg+xml');
    expect(String(svg.headers['content-security-policy'])).toContain("default-src 'none'");
  });

  it('GET /api/file refuses a missing or wrong secret, non-images, folders, missing files and huge files', async () => {
    expect((await file(path.join(work, 'pic.png'), null)).statusCode).toBe(401);
    expect((await file(path.join(work, 'pic.png'), 'wrong')).statusCode).toBe(401);
    expect((await file(path.join(work, 'notes.txt'))).statusCode).toBe(415);
    expect((await file(path.join(work, 'tool.exe'))).statusCode).toBe(415);
    expect((await file(work)).statusCode).toBe(400);
    expect((await file(path.join(work, 'gone.png'))).statusCode).toBe(404);
    expect((await file(path.join(work, 'big.png'))).statusCode).toBe(413);
    expect((await file('relative.png')).statusCode).toBe(400);
  });

  it('POST /api/agents/:id/attachments saves the upload under <cwd>/attachments with a safe name', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/attachments`,
      headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent('..\\..\\My Report: v2?.pdf') },
      payload: Buffer.from('%PDF-1.4 test'),
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as UploadAttachmentResponse;
    expect(path.dirname(body.path)).toBe(path.join(work, 'attachments'));
    expect(path.basename(body.path)).toMatch(/^\d{8}-\d{6}-My Report_ v2_\.pdf$/);
    expect(body.size).toBe(13);
    expect(fs.readFileSync(body.path, 'utf8')).toBe('%PDF-1.4 test');
    // The same name in the same second does not overwrite.
    const again = (await app.inject({ method: 'POST', url: `/api/agents/${agentId}/attachments`, headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'a.txt' }, payload: Buffer.from('1') })).json() as UploadAttachmentResponse;
    const twice = (await app.inject({ method: 'POST', url: `/api/agents/${agentId}/attachments`, headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'a.txt' }, payload: Buffer.from('2') })).json() as UploadAttachmentResponse;
    expect(again.path).not.toBe(twice.path);
    expect(fs.readFileSync(again.path, 'utf8')).toBe('1');
  });

  it('attachments refuses empty uploads, unknown agents and the wrong secret', async () => {
    const post = (id: string, payload: Buffer, headers: Record<string, string> = {}) =>
      app.inject({ method: 'POST', url: `/api/agents/${id}/attachments`, headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'a.txt', ...headers }, payload });
    expect((await post(agentId, Buffer.alloc(0))).statusCode).toBe(400);
    expect((await post('nope', Buffer.from('x'))).statusCode).toBe(404);
    expect((await post(agentId, Buffer.from('x'), { [USER_SECRET_HEADER]: 'wrong' })).statusCode).toBe(401);
  });

  it('GET /api/agents/:id/files lists the working folder for the @ picker, skipping node_modules and .git', async () => {
    const all = (await app.inject({ method: 'GET', url: `/api/agents/${agentId}/files` })).json() as AgentFilesResponse;
    const rels = all.files.map((f) => f.rel);
    expect(rels).toContain('notes.txt');
    expect(rels).toContain('src/main.ts');
    expect(rels).toContain('src');
    expect(rels.some((r) => r.startsWith('node_modules') || r.startsWith('.git'))).toBe(false);
    const main = (await app.inject({ method: 'GET', url: `/api/agents/${agentId}/files?q=main` })).json() as AgentFilesResponse;
    expect(main.files.map((f) => f.rel)).toEqual(['src/main.ts']);
    expect(main.files[0]).toMatchObject({ path: path.join(work, 'src', 'main.ts'), isDir: false });
    expect((await app.inject({ method: 'GET', url: '/api/agents/nope/files' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/agents/${agentId}/files`, headers: { [USER_SECRET_HEADER]: 'wrong' } })).statusCode).toBe(401);
  });

  it('POST /api/agents/:id/messages accepts images, stores the echoed user message with the image block', async () => {
    const RED = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAF0lEQVR4nGP4z8BAEiJN9aiGUQ1DSgMAkPn/Afnh+ngAAAAASUVORK5CYII=';
    const res = await app.inject({ method: 'POST', url: `/api/agents/${agentId}/messages`, payload: { text: 'look', images: [{ mediaType: 'image/png', data: RED }] } });
    expect(res.statusCode).toBe(202);
    const t0 = Date.now();
    let items: Array<{ kind: string; text?: string; images?: unknown[] }> = [];
    while (Date.now() - t0 < 8000) {
      items = ((await app.inject({ method: 'GET', url: `/api/agents/${agentId}/transcript` })).json() as { items: typeof items }).items;
      if (items.some((i) => i.kind === 'turn_end')) break;
      await new Promise((r) => setTimeout(r, 30));
    }
    const user = items.find((i) => i.kind === 'user_message');
    expect(user?.text).toBe('look');
    expect(user?.images).toEqual([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: RED } }]);

    const bad = await app.inject({ method: 'POST', url: `/api/agents/${agentId}/messages`, payload: { text: 'x', images: [{ mediaType: 'image/png', data: Buffer.from('plain text').toString('base64') }] } });
    expect(bad.statusCode).toBe(400);
    const onlyImage = await app.inject({ method: 'POST', url: `/api/agents/${agentId}/messages`, payload: { text: '', images: [{ mediaType: 'image/png', data: RED }] } });
    expect(onlyImage.statusCode).toBe(202);
    expect((await app.inject({ method: 'POST', url: `/api/agents/${agentId}/messages`, payload: { text: '' } })).statusCode).toBe(400);
  });
});

function pathToFileUrl(p: string): string {
  return `file:///${p.replace(/\\/g, '/').split('/').map((s, i) => (i === 0 ? s : encodeURIComponent(s))).join('/')}`;
}
