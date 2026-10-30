import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { INLINE_IMAGE_CHARS, type NewTranscriptItem, type UserMessageItem } from '@console/shared';
import { ApiError } from '../errors.js';
import { EventParser } from './parser.js';
import { buildUserLine, decodedSize, externalizeImages, parseImages } from './input.js';

// 16x16 red PNG (the one used in the live run)
const RED_PNG = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAF0lEQVR4nGP4z8BAEiJN9aiGUQ1DSgMAkPn/Afnh+ngAAAAASUVORK5CYII=';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]).toString('base64');

const message = (images: UserMessageItem['images']): NewTranscriptItem => ({ kind: 'user_message', ts: 't', text: 'hi', images });

describe('buildUserLine', () => {
  it('keeps the plain string content when there are no images', () => {
    const line = buildUserLine('hello');
    expect(line.endsWith('\n')).toBe(true);
    expect(JSON.parse(line)).toEqual({ type: 'user', message: { role: 'user', content: 'hello' } });
  });

  it('sends images first and the text last, as Anthropic content blocks', () => {
    const line = buildUserLine('what is this?', [{ mediaType: 'image/png', data: RED_PNG }]);
    expect(line.split('\n')).toHaveLength(2); // one JSON object per line
    expect(JSON.parse(line)).toEqual({
      type: 'user',
      message: {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: RED_PNG } },
          { type: 'text', text: 'what is this?' },
        ],
      },
    });
  });

  it('leaves out the text block when the message is only images (the API refuses empty text)', () => {
    const parsed = JSON.parse(buildUserLine('  ', [{ mediaType: 'image/png', data: RED_PNG }]));
    expect(parsed.message.content).toHaveLength(1);
    expect(parsed.message.content[0].type).toBe('image');
  });
});

describe('parseImages', () => {
  it('accepts no images, and a valid one', () => {
    expect(parseImages(undefined)).toEqual([]);
    expect(parseImages([{ mediaType: 'image/png', data: RED_PNG }])).toEqual([{ mediaType: 'image/png', data: RED_PNG }]);
    expect(parseImages([{ mediaType: 'image/jpeg', data: JPEG }])).toHaveLength(1);
  });

  const bad = (value: unknown, re: RegExp) => {
    try {
      parseImages(value);
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError);
      expect((e as ApiError).message).toMatch(re);
      expect((e as ApiError).status).toBe(400);
      return;
    }
    throw new Error('expected a rejection');
  };

  it('refuses a wrong shape, type, encoding or size', () => {
    bad('x', /list/);
    bad([1], /object/);
    bad([{ mediaType: 'image/svg+xml', data: RED_PNG }], /mediaType/);
    bad([{ mediaType: 'image/bmp', data: RED_PNG }], /mediaType/);
    bad([{ mediaType: 'image/png', data: `data:image/png;base64,${RED_PNG}` }], /base64/);
    bad([{ mediaType: 'image/png', data: '' }], /base64/);
    bad([{ mediaType: 'image/png', data: RED_PNG, extra: 1 }], /unknown field/);
    bad(Array.from({ length: 7 }, () => ({ mediaType: 'image/png', data: RED_PNG })), /at most/);
    bad([{ mediaType: 'image/png', data: 'A'.repeat(8 * 1024 * 1024) }], /larger than 5 MB/);
  });

  it('checks the bytes against the declared type, since a bad image would break every later turn', () => {
    bad([{ mediaType: 'image/png', data: Buffer.from('not an image at all, just text').toString('base64') }], /not a PNG/);
    bad([{ mediaType: 'image/jpeg', data: RED_PNG }], /says image\/jpeg but the data is image\/png/);
  });

  it('computes the decoded size', () => {
    expect(decodedSize(RED_PNG)).toBe(Buffer.from(RED_PNG, 'base64').length);
    expect(decodedSize('QQ==')).toBe(1);
  });
});

describe('externalizeImages', () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'img-'));

  it('keeps small images inline and other items untouched', () => {
    const dir = tmp();
    const items: NewTranscriptItem[] = [message([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: RED_PNG } }]), { kind: 'error', ts: 't', message: 'x' }];
    expect(externalizeImages(items, dir)).toEqual(items);
    expect(fs.readdirSync(dir)).toEqual([]);
    fs.rmSync(dir, { recursive: true });
  });

  it('writes large images to a file named by content and keeps a reference', () => {
    const dir = path.join(tmp(), 'images');
    const big = Buffer.alloc(INLINE_IMAGE_CHARS, 7).toString('base64'); // bigger than the inline limit once encoded
    const [out] = externalizeImages([message([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: big } }])], dir);
    const block = (out as UserMessageItem).images?.[0];
    expect(block?.source.type).toBe('file');
    if (block?.source.type !== 'file') throw new Error('unreachable');
    expect(block.source.media_type).toBe('image/png');
    expect(path.dirname(block.source.path)).toBe(dir);
    expect(block.source.path.endsWith('.png')).toBe(true);
    expect(fs.readFileSync(block.source.path).equals(Buffer.from(big, 'base64'))).toBe(true);
    // The same bytes again map to the same file.
    const [again] = externalizeImages([message([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: big } }])], dir);
    expect(JSON.stringify(again)).toBe(JSON.stringify(out));
    expect(fs.readdirSync(dir)).toHaveLength(1);
    fs.rmSync(path.dirname(dir), { recursive: true });
  });
});

describe('parser: replayed user message with images', () => {
  it('turns an echoed image + text message into one user_message with the image block', () => {
    const parser = new EventParser();
    const line = JSON.stringify({
      type: 'user',
      message: {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: RED_PNG } },
          { type: 'text', text: 'What single color is this image?' },
        ],
      },
      isReplay: true,
      parent_tool_use_id: null,
      uuid: 'u1',
      timestamp: '2026-10-30T20:52:48.251Z',
    });
    const out = parser.feed(line, 0);
    expect(out.items).toEqual([
      {
        kind: 'user_message',
        ts: '2026-10-30T20:52:48.251Z',
        text: 'What single color is this image?',
        images: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: RED_PNG } }],
      },
    ]);
  });

  it('keeps an images-only message (empty text)', () => {
    const parser = new EventParser();
    const line = JSON.stringify({
      type: 'user',
      message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: RED_PNG } }] },
      isReplay: true,
    });
    const [item] = parser.feed(line, 0).items;
    expect(item).toMatchObject({ kind: 'user_message', text: '' });
  });
});
