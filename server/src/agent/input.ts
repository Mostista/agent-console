import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  INLINE_IMAGE_CHARS,
  MAX_IMAGES_PER_MESSAGE,
  MAX_IMAGE_BYTES,
  MODEL_IMAGE_TYPES,
  sniffImageType,
  type CliInputMessage,
  type ImageInput,
  type ModelImageType,
  type NewTranscriptItem,
  type UserImageBlock,
} from '@console/shared';
import { badRequest } from '../errors.js';

/** What a user message carries through the manager's queues down to the process's stdin. */
export interface Outgoing {
  text: string;
  images?: ImageInput[];
}

export const asOutgoing = (m: string | Outgoing): Outgoing => (typeof m === 'string' ? { text: m } : m);

/**
 * One stream-json stdin line for a user message. Without images the content is the plain string (as before); with images it
 * is a list of content blocks, images first, then the text (an empty text block is not sent: the API refuses it).
 */
export function buildUserLine(text: string, images: readonly ImageInput[] = []): string {
  let content: CliInputMessage['message']['content'];
  if (images.length === 0) {
    content = text;
  } else {
    content = images.map((img) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: img.mediaType, data: img.data } }));
    if (text.trim() !== '') content.push({ type: 'text', text });
  }
  const line: CliInputMessage = { type: 'user', message: { role: 'user', content } };
  return JSON.stringify(line) + '\n';
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Decoded size of a base64 string of this length. */
export const decodedSize = (b64: string): number => Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);

/**
 * Validates the `images` field of a send-message request. A bad image is refused here, not at the model: the API rejects a
 * conversation that holds an invalid image on every later turn, which would break the agent for good. So the bytes are checked
 * against the file signature, and the declared type must match it.
 */
export function parseImages(value: unknown): ImageInput[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw badRequest('images must be a list');
  if (value.length > MAX_IMAGES_PER_MESSAGE) throw badRequest(`at most ${MAX_IMAGES_PER_MESSAGE} images per message`);
  return value.map((raw, i) => {
    const label = `images[${i}]`;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw badRequest(`${label} must be an object`);
    const { mediaType, data, ...rest } = raw as Record<string, unknown>;
    if (Object.keys(rest).length > 0) throw badRequest(`${label}: unknown field "${Object.keys(rest)[0]}"`);
    if (typeof mediaType !== 'string' || !(MODEL_IMAGE_TYPES as readonly string[]).includes(mediaType)) {
      throw badRequest(`${label}.mediaType must be one of: ${MODEL_IMAGE_TYPES.join(', ')}`);
    }
    if (typeof data !== 'string' || data === '' || !BASE64.test(data) || data.length % 4 !== 0) throw badRequest(`${label}.data must be base64 (no data: prefix)`);
    if (decodedSize(data) > MAX_IMAGE_BYTES) throw badRequest(`${label} is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB`);
    const sniffed = sniffImageType(Buffer.from(data.slice(0, 32), 'base64'));
    if (sniffed === null) throw badRequest(`${label} is not a PNG, JPEG, GIF or WebP image`);
    if (sniffed !== mediaType) throw badRequest(`${label}.mediaType says ${mediaType} but the data is ${sniffed}`);
    return { mediaType: mediaType as ModelImageType, data };
  });
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

/**
 * Keeps stored transcripts small: a user message's images over INLINE_IMAGE_CHARS (base64) are written to
 * `<dir>/<sha1>.<ext>` and the item keeps `{type:'file', path}` instead of the data. Items without large images pass through.
 * Same bytes, same file name, so a resent image is stored once.
 */
export function externalizeImages(items: NewTranscriptItem[], dir: string): NewTranscriptItem[] {
  return items.map((item) => {
    if (item.kind !== 'user_message' || !item.images?.some((b) => b.source.type === 'base64' && b.source.data.length > INLINE_IMAGE_CHARS)) return item;
    const images = item.images.map((block): UserImageBlock => {
      const src = block.source;
      if (src.type !== 'base64' || src.data.length <= INLINE_IMAGE_CHARS) return block;
      try {
        const file = path.join(dir, `${crypto.createHash('sha1').update(src.data).digest('hex')}.${EXT[src.media_type] ?? 'bin'}`);
        if (!fs.existsSync(file)) {
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(file, Buffer.from(src.data, 'base64'));
        }
        return { type: 'image', source: { type: 'file', media_type: src.media_type, path: file } };
      } catch {
        return block; // could not write: keep it inline rather than lose it
      }
    });
    return { ...item, images };
  });
}
