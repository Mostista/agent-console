/**
 * Images and files a person attaches to a chat message.
 *
 * Images travel inside the message as Anthropic image content blocks (base64). Anything else is uploaded into the agent's
 * working folder first (POST /api/agents/:id/attachments) and the message text names it: `[attached: <path>]`.
 */

/** Image types the model accepts. (bmp and svg can be shown in the chat via GET /api/file but are not sent to the model.) */
export const MODEL_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export type ModelImageType = (typeof MODEL_IMAGE_TYPES)[number];

/** The API refuses an image over 5 MB (decoded). */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Images per message. */
export const MAX_IMAGES_PER_MESSAGE = 6;
/** Uploaded file limit. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
/** Images up to this many base64 characters stay inside the stored transcript item; bigger ones are kept as files. */
export const INLINE_IMAGE_CHARS = 256 * 1024;

/** One image of a message being sent: base64 without a data: prefix. */
export interface ImageInput {
  mediaType: ModelImageType;
  data: string;
}

/**
 * An image in a stored user message (`UserMessageItem.images`). Small images carry the base64 data themselves; large ones were
 * saved under data/agents/<id>/images/ and carry that file's absolute path, which GET /api/file?path=<path>&s=<secret> serves.
 */
export type UserImageBlock =
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'image'; source: { type: 'file'; media_type: string; path: string } };

export interface UploadAttachmentResponse {
  /** Absolute path of the saved file inside the agent's working folder. */
  path: string;
  name: string;
  size: number;
}

export interface AgentFileEntry {
  /** Path relative to the agent's working folder, with forward slashes. */
  rel: string;
  /** Absolute path. */
  path: string;
  isDir: boolean;
}

export interface AgentFilesResponse {
  files: AgentFileEntry[];
  /** True when the search stopped at its limits. */
  truncated: boolean;
}

export interface OpenPathRequest {
  path: string;
  reveal?: boolean;
}

/** Image type by file signature, or null. The only trusted way to know what an image is. */
export function sniffImageType(bytes: Uint8Array): ModelImageType | null {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'image/gif';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

/** Why a file the person picked cannot be sent as an image, or null when it can. (Client-side pre-check; the server checks again.) */
export function imageProblem(type: string, size: number): string | null {
  if (!(MODEL_IMAGE_TYPES as readonly string[]).includes(type)) return 'Only PNG, JPEG, GIF and WebP images can be sent.';
  if (size > MAX_IMAGE_BYTES) return `The image is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`;
  return null;
}
