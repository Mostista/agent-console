import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  MAX_ATTACHMENT_BYTES,
  USER_SECRET_HEADER,
  type AgentFileEntry,
  type AgentFilesResponse,
  type UploadAttachmentResponse,
} from '@console/shared';
import type { AgentManager } from '../agent/manager.js';
import type { UserAuth } from '../auth.js';
import { ApiError, badRequest } from '../errors.js';

/**
 * File features of the chat (all user-side: they need the per-run UI secret, an agent's console token never works here):
 *
 * - POST /api/open               open a file in its default app / a folder in Explorer / reveal a file in its folder
 * - GET  /api/file?path=&s=      serve an image for inline display (<img> cannot send headers, so `s` carries the secret)
 * - POST /api/agents/:id/attachments   save an uploaded file in the agent's working folder
 * - GET  /api/agents/:id/files?q=      files in the agent's working folder, for the composer's @ picker
 *
 * The pure parts (path parsing, extension policy, name sanitizing, ranking, the open command) are exported and unit-tested.
 */

const MAX_PATH_CHARS = 1000;

// ---- paths ----

export type PlatformName = NodeJS.Platform;

const pathApi = (platform: PlatformName): path.PlatformPath => (platform === 'win32' ? path.win32 : path.posix);

/**
 * Turns what the chat hands us (a plain absolute path, or a file:/// URL) into a normalized absolute path.
 * Refuses everything else: relative paths, UNC / network shares and device paths (`\\server\share`, `\\?\`), NUL and the
 * characters Windows forbids in names, and NTFS alternate streams (`a.txt:stream`).
 */
export function parseFilePath(input: unknown, platform: PlatformName = process.platform): string {
  if (typeof input !== 'string') throw badRequest('path must be a string');
  let raw = input.trim();
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) raw = raw.slice(1, -1).trim();
  if (raw === '') throw badRequest('path is empty');
  if (raw.length > MAX_PATH_CHARS) throw badRequest('path is too long');
  if (raw.includes('\0')) throw badRequest('path contains an invalid character');

  if (/^file:/i.test(raw)) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw badRequest('not a valid file: URL');
    }
    if (url.hostname !== '' && url.hostname.toLowerCase() !== 'localhost') throw badRequest('network paths are not allowed');
    let decoded: string;
    try {
      decoded = decodeURIComponent(url.pathname);
    } catch {
      throw badRequest('not a valid file: URL');
    }
    raw = platform === 'win32' ? decoded.replace(/^\/(?=[A-Za-z]:)/, '') : decoded;
    if (raw.includes('\0')) throw badRequest('path contains an invalid character');
  }

  const api = pathApi(platform);
  if (platform === 'win32') {
    if (!/^[A-Za-z]:[\\/]/.test(raw)) throw badRequest('use a full path that starts with a drive letter, for example C:\\folder\\file.txt');
    if (/[<>"|?*]/.test(raw.slice(2)) || raw.slice(2).includes(':')) throw badRequest('path contains characters Windows does not allow');
  } else if (!api.isAbsolute(raw)) {
    throw badRequest('use a full path');
  }
  const full = api.normalize(raw);
  // Keep a root as is ("C:\"); strip a trailing separator from anything else.
  return full.length > 3 && /[\\/]$/.test(full) ? full.slice(0, -1) : full;
}

// ---- what may be opened ----

/** Programs, scripts, installers, shortcuts and mount/automation formats: never launched from the chat. */
export const UNSAFE_EXTENSIONS: ReadonlySet<string> = new Set([
  // executables and libraries
  'exe', 'com', 'scr', 'msi', 'msp', 'mst', 'dll', 'sys', 'cpl', 'pif', 'gadget', 'application', 'appref-ms', 'msix', 'appx', 'appxbundle', 'msixbundle', 'appinstaller', 'jar', 'jnlp',
  // scripts
  'bat', 'cmd', 'ps1', 'psm1', 'psd1', 'ps1xml', 'ps2', 'ps2xml', 'psc1', 'psc2', 'vbs', 'vbe', 'vb', 'js', 'jse', 'wsf', 'wsh', 'ws', 'hta', 'sct', 'py', 'pyw', 'pyz', 'rb', 'pl', 'sh', 'bash', 'reg', 'inf', 'ins', 'isp', 'job', 'msc',
  // shortcuts and shell objects
  'lnk', 'url', 'scf', 'shb', 'shs', 'xnk', 'website', 'library-ms', 'search-ms', 'searchconnector-ms', 'settingcontent-ms', 'diagcab', 'theme', 'themepack', 'chm',
  // disk images and macro documents
  'iso', 'img', 'vhd', 'vhdx', 'docm', 'xlsm', 'pptm', 'dotm', 'xltm', 'potm', 'xlam', 'ppam',
]);

/** Extension without the dot, lower case. Windows ignores trailing dots and spaces ("a.exe. " is a.exe), so they are stripped first. */
export function extensionOf(filePath: string, platform: PlatformName = process.platform): string {
  const api = pathApi(platform);
  const name = api.basename(filePath).replace(/[. ]+$/, '');
  return api.extname(name).slice(1).toLowerCase();
}

/**
 * 'open': hand the file to its default app. 'reveal': show it in its folder instead. A file without an extension has no
 * default app, so it is revealed too.
 */
export function openPolicy(filePath: string, platform: PlatformName = process.platform): 'open' | 'reveal' {
  const ext = extensionOf(filePath, platform);
  return ext === '' || UNSAFE_EXTENSIONS.has(ext) ? 'reveal' : 'open';
}

export interface OpenCommand {
  file: string;
  args: string[];
}

/**
 * The process to start. Never a shell: `spawn(file, args)`. On Windows a folder opens in Explorer, a file in its default app
 * (`explorer.exe <file>`), and reveal selects the file (`explorer.exe /select, <file>`).
 */
export function buildOpenCommand(target: string, mode: 'open' | 'reveal', isDir: boolean, platform: PlatformName = process.platform): OpenCommand {
  if (platform === 'win32') {
    if (isDir) return { file: 'explorer.exe', args: [target] };
    return mode === 'reveal' ? { file: 'explorer.exe', args: ['/select,', target] } : { file: 'explorer.exe', args: [target] };
  }
  if (platform === 'darwin') {
    return mode === 'reveal' && !isDir ? { file: 'open', args: ['-R', target] } : { file: 'open', args: [target] };
  }
  return { file: 'xdg-open', args: [isDir || mode === 'open' ? target : path.posix.dirname(target)] };
}

// ---- images ----

export const MAX_SERVED_IMAGE_BYTES = 20 * 1024 * 1024;

const IMAGE_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
};

/** Content type for a servable image file name, or null when it is not an image type we serve. */
export function imageContentType(filePath: string, platform: PlatformName = process.platform): string | null {
  return IMAGE_TYPES[extensionOf(filePath, platform)] ?? null;
}

/** Why a file of this type and size cannot be served as an image (with the HTTP status to answer), or null when it can. */
export function servedImageProblem(filePath: string, size: number, isFile: boolean, platform: PlatformName = process.platform): { status: number; message: string } | null {
  if (!isFile) return { status: 400, message: 'not a file' };
  if (imageContentType(filePath, platform) === null) return { status: 415, message: 'only png, jpg, gif, webp, bmp and svg images are served' };
  if (size > MAX_SERVED_IMAGE_BYTES) return { status: 413, message: `the image is larger than ${MAX_SERVED_IMAGE_BYTES / 1024 / 1024} MB` };
  return null;
}

// ---- uploads ----

const RESERVED_NAMES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const MAX_NAME_CHARS = 100;

/** A file name that is safe to create on Windows: no folders, no forbidden characters, no reserved device names, bounded length. */
export function sanitizeFileName(input: unknown): string {
  let name = typeof input === 'string' ? input : '';
  name = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').replace(/\s+/g, ' ').trim();
  name = name.replace(/[. ]+$/, '').replace(/^\.+/, '');
  if (name === '') return 'file';
  const ext = path.win32.extname(name);
  let stem = ext ? name.slice(0, -ext.length) : name;
  if (RESERVED_NAMES.test(stem)) stem = `_${stem}`;
  const room = Math.max(1, MAX_NAME_CHARS - ext.length);
  return stem.slice(0, room).trimEnd() + ext.slice(0, MAX_NAME_CHARS - 1);
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/** `20261031-153012` in local time. */
export function timestampPrefix(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

// ---- the @ picker ----

export const SKIPPED_DIRS: ReadonlySet<string> = new Set(['node_modules', '.git']);
export const MAX_FILE_RESULTS = 50;
const MAX_SCANNED = 20_000;
const MAX_DEPTH = 8;

/**
 * Picks and orders matches for the @ picker: a name that starts with the query first, then a name that contains it, then a
 * path that contains it; shallow before deep, then alphabetical. Several words must all appear. An empty query lists the
 * shallowest entries.
 */
export function rankFiles(entries: readonly AgentFileEntry[], query: string, limit = MAX_FILE_RESULTS): AgentFileEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const scored: Array<{ entry: AgentFileEntry; score: number; depth: number }> = [];
  for (const entry of entries) {
    const rel = entry.rel.toLowerCase();
    if (!words.every((w) => rel.includes(w))) continue;
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    const first = words[0] ?? '';
    const score = words.length === 0 ? 3 : name.startsWith(first) ? 0 : name.includes(first) ? 1 : 2;
    scored.push({ entry, score, depth: rel.split('/').length });
  }
  scored.sort((a, b) => a.score - b.score || a.depth - b.depth || a.entry.rel.localeCompare(b.entry.rel));
  return scored.slice(0, limit).map((s) => s.entry);
}

/** Breadth-first walk of a folder (shallow entries first), skipping node_modules and .git and not following links. */
export async function listFolder(root: string): Promise<{ entries: AgentFileEntry[]; truncated: boolean }> {
  const entries: AgentFileEntry[] = [];
  let queue: Array<{ dir: string; rel: string }> = [{ dir: root, rel: '' }];
  for (let depth = 0; depth < MAX_DEPTH && queue.length > 0; depth++) {
    const next: typeof queue = [];
    for (const { dir, rel } of queue) {
      let items: fs.Dirent[];
      try {
        items = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      items.sort((a, b) => a.name.localeCompare(b.name));
      for (const item of items) {
        const isDir = item.isDirectory();
        if (isDir && SKIPPED_DIRS.has(item.name)) continue;
        if (!isDir && !item.isFile()) continue;
        const r = rel === '' ? item.name : `${rel}/${item.name}`;
        entries.push({ rel: r, path: path.join(dir, item.name), isDir });
        if (isDir) next.push({ dir: path.join(dir, item.name), rel: r });
        if (entries.length >= MAX_SCANNED) return { entries, truncated: true };
      }
    }
    queue = next;
  }
  return { entries, truncated: queue.length > 0 };
}

// ---- routes ----

export interface FileRoutesDeps {
  manager: Pick<AgentManager, 'workingDir'>;
  auth: UserAuth;
  /** Starts a process without a shell; replaced in tests. */
  launch?: (command: OpenCommand) => Promise<void>;
  platform?: PlatformName;
}

/** Starts the command detached and resolves once it has started. Exit codes are ignored (explorer.exe exits 1 on success). */
function launchDetached(command: OpenCommand): Promise<void> {
  return new Promise((resolve, reject) => {
    // No shell, and the window is not hidden: Explorer and the app that opens the file must be seen.
    const child = spawn(command.file, command.args, { shell: false, detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

function statOrNull(p: string): fs.Stats | null {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

function realOrSelf(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
}

function queryString(req: FastifyRequest, name: string): string | undefined {
  const v = (req.query as Record<string, unknown> | undefined)?.[name];
  return typeof v === 'string' ? v : undefined;
}

export async function registerFileRoutes(app: FastifyInstance, deps: FileRoutesDeps): Promise<void> {
  const platform = deps.platform ?? process.platform;
  const launch = deps.launch ?? launchDetached;

  // The app-wide hook demands the secret header on changes only. These reads also need it (they expose local files), and
  // /api/file takes it from `s` because <img> cannot set headers.
  const requireSecret = (req: FastifyRequest, allowQuery: boolean): void => {
    const header = req.headers[USER_SECRET_HEADER];
    const candidate = typeof header === 'string' && header !== '' ? header : allowQuery ? queryString(req, 's') : undefined;
    if (!deps.auth.secretOk(candidate)) throw new ApiError(401, 'bad_secret', 'missing or wrong console secret (reload the page)');
  };

  await app.register(async (scope) => {
    // Uploads arrive as the raw bytes of the file (application/octet-stream) with the name in the x-file-name header.
    scope.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_ATTACHMENT_BYTES }, (_req, body, done) => done(null, body));

    scope.post('/api/open', async (req) => {
      const body = req.body;
      if (typeof body !== 'object' || body === null || Array.isArray(body)) throw badRequest('request body must be a JSON object');
      const { path: input, reveal } = body as Record<string, unknown>;
      if (reveal !== undefined && typeof reveal !== 'boolean') throw badRequest('reveal must be true or false');
      const target = parseFilePath(input, platform);
      const stat = statOrNull(target);
      if (!stat) throw new ApiError(404, 'not_found', 'That file or folder does not exist.');
      const isDir = stat.isDirectory();
      // Links and 8.3 names can hide what a path really is: the policy applies to the stricter of the two.
      const real = realOrSelf(target);
      const unsafe = !isDir && (openPolicy(target, platform) === 'reveal' || openPolicy(real, platform) === 'reveal');
      const mode = reveal === true || unsafe ? 'reveal' : 'open';
      try {
        await launch(buildOpenCommand(target, mode, isDir, platform));
      } catch (err) {
        throw new ApiError(500, 'open_failed', `Could not open it: ${err instanceof Error ? err.message : String(err)}`);
      }
      return { ok: true as const, revealed: mode === 'reveal' && !isDir };
    });

    scope.get('/api/file', async (req, reply) => {
      requireSecret(req, true);
      const target = parseFilePath(queryString(req, 'path'), platform);
      const stat = statOrNull(target);
      if (!stat) throw new ApiError(404, 'not_found', 'file not found');
      const problem = servedImageProblem(target, stat.size, stat.isFile(), platform);
      if (problem) throw new ApiError(problem.status, 'not_an_image', problem.message);
      const type = imageContentType(realOrSelf(target), platform);
      if (type === null) throw new ApiError(415, 'not_an_image', 'only images are served');
      void reply
        .header('content-type', type)
        .header('content-length', stat.size)
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'private, max-age=60')
        .header('content-disposition', 'inline');
      if (type === 'image/svg+xml') void reply.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      return reply.send(fs.createReadStream(target));
    });

    scope.post<{ Params: { id: string } }>('/api/agents/:id/attachments', { bodyLimit: MAX_ATTACHMENT_BYTES }, async (req, reply): Promise<UploadAttachmentResponse> => {
      const dir = deps.manager.workingDir(req.params.id);
      if (!Buffer.isBuffer(req.body)) throw badRequest('send the file as application/octet-stream with its name in the x-file-name header');
      if (req.body.length === 0) throw badRequest('the file is empty');
      if (req.body.length > MAX_ATTACHMENT_BYTES) throw new ApiError(413, 'too_large', `the file is larger than ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`);
      const header = req.headers['x-file-name'];
      let decoded = '';
      try {
        decoded = typeof header === 'string' ? decodeURIComponent(header) : '';
      } catch {
        /* keep the default name */
      }
      const folder = path.join(dir, 'attachments');
      fs.mkdirSync(folder, { recursive: true });
      const base = `${timestampPrefix(new Date())}-${sanitizeFileName(decoded)}`;
      let file = path.join(folder, base);
      // Two files with the same name in the same second: keep both.
      for (let n = 2; ; n++) {
        try {
          fs.writeFileSync(file, req.body, { flag: 'wx' });
          break;
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || n > 99) throw err;
          const ext = path.extname(base);
          file = path.join(folder, `${base.slice(0, base.length - ext.length)}-${n}${ext}`);
        }
      }
      void reply.status(201);
      return { path: file, name: path.basename(file), size: req.body.length };
    });

    scope.get<{ Params: { id: string } }>('/api/agents/:id/files', async (req): Promise<AgentFilesResponse> => {
      requireSecret(req, false);
      const root = deps.manager.workingDir(req.params.id);
      const { entries, truncated } = await listFolder(root);
      const files = rankFiles(entries, (queryString(req, 'q') ?? '').slice(0, 200));
      return { files, truncated };
    });
  });
}
