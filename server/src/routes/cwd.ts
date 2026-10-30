import fs from 'node:fs';
import path from 'node:path';
import type { CwdCheckResponse } from '@console/shared';
import { ApiError } from '../errors.js';

const MAX_PATH = 500;

/**
 * Checks a working-folder path without touching the disk beyond stat calls:
 * - invalid: empty, not absolute, too long, a file, or no existing drive/parent folder to create it in
 * - missing: a valid absolute path that does not exist yet (the UI offers to create it)
 * - ok: an existing folder
 */
export function checkCwd(input: unknown): CwdCheckResponse {
  const invalid = (message: string): CwdCheckResponse => ({ status: 'invalid', path: null, message });
  if (typeof input !== 'string' || input.trim() === '') return invalid('Enter a folder path.');
  const raw = input.trim();
  if (raw.length > MAX_PATH) return invalid(`The path is too long (max ${MAX_PATH} characters).`);
  if (raw.includes('\0')) return invalid('The path contains an invalid character.');
  if (!path.isAbsolute(raw)) return invalid('Use a full path, for example C:\\projects\\app.');
  const full = path.normalize(raw);
  try {
    const stat = fs.statSync(full);
    return stat.isDirectory() ? { status: 'ok', path: full, message: null } : invalid('That path is a file, not a folder.');
  } catch {
    /* does not exist (or cannot be read): look at the nearest parent that does */
  }
  let parent = path.dirname(full);
  for (;;) {
    try {
      const stat = fs.statSync(parent);
      if (!stat.isDirectory()) return invalid(`"${parent}" is a file, so the folder cannot be created inside it.`);
      return { status: 'missing', path: full, message: 'This folder does not exist yet.' };
    } catch {
      const up = path.dirname(parent);
      if (up === parent) return invalid('That drive or location does not exist.');
      parent = up;
    }
  }
}

/** Returns the folder to use. A missing folder is created when `create` is true, else the error says it is missing (409). */
export function ensureCwd(input: unknown, create: boolean | undefined): string {
  const check = checkCwd(input);
  if (check.status === 'invalid') throw new ApiError(400, 'invalid_folder', check.message ?? 'invalid folder');
  const full = check.path as string;
  if (check.status === 'missing') {
    if (!create) throw new ApiError(409, 'folder_missing', 'This folder does not exist yet.');
    try {
      fs.mkdirSync(full, { recursive: true });
    } catch (err) {
      throw new ApiError(400, 'invalid_folder', `Could not create the folder: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return full;
}
