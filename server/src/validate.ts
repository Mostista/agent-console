import path from 'node:path';
import type {
  InboxDecision,
  InboxStatus,
  AgentMode,
  AgentRole,
  CreateAgentRequest,
  EffortLevel,
  ImageInput,
  PermissionMode,
  UpdateAgentRequest,
  UpdateSettingsRequest,
} from '@console/shared';
import { MAX_CUSTOM_ROLE, MESSAGE_POLICIES, PICKER_ROLES } from '@console/shared';
import { parseImages } from './agent/input.js';
import { badRequest } from './errors.js';

/** Roles a request may set. 'governor' is internal (phase 5) and not accepted from the API. */
export const ROLES: readonly AgentRole[] = PICKER_ROLES;
export const EFFORTS: readonly EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];
export const MODES: readonly AgentMode[] = ['off', 'lean', 'ultra'];
export const INBOX_STATUSES: readonly InboxStatus[] = ['pending', 'accepted', 'vetoed', 'approved', 'denied', 'expired'];
export const PERMISSION_MODES: readonly PermissionMode[] = ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'];

/** Explicit model ids only: "claude-haiku-5-5" yes, aliases such as "haiku" no (an alias can resolve to an older model). */
const MODEL_ID = /^claude-[a-z0-9][a-z0-9.-]*(\[1m\])?$/;

type Body = Record<string, unknown>;

function asBody(body: unknown): Body {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw badRequest('request body must be a JSON object');
  return body as Body;
}

function rejectUnknown(body: Body, allowed: readonly string[]): void {
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) throw badRequest(`unknown field "${key}" (allowed: ${allowed.join(', ')})`);
  }
}

function oneOf<T extends string>(field: string, value: unknown, options: readonly T[]): T {
  if (typeof value !== 'string' || !options.includes(value as T)) {
    throw badRequest(`${field} must be one of: ${options.join(', ')}`);
  }
  return value as T;
}

function text(field: string, value: unknown, min: number, max: number): string {
  if (typeof value !== 'string') throw badRequest(`${field} must be a string`);
  const v = value.trim();
  if (v.length < min || v.length > max) throw badRequest(`${field} must be ${min}-${max} characters`);
  return v;
}

function integer(field: string, value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw badRequest(`${field} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function model(field: string, value: unknown): string {
  const v = text(field, value, 1, 100);
  if (!MODEL_ID.test(v)) {
    throw badRequest(`${field} must be an explicit model id such as "claude-haiku-5-5", not an alias (got "${v}")`);
  }
  return v;
}

function sprite(value: unknown, sprites: readonly string[]): string {
  return oneOf('sprite', value, sprites);
}

const AGENT_FIELDS = ['name', 'role', 'customRole', 'model', 'effort', 'fallbackModel', 'fastMode', 'mode', 'handoffThreshold', 'sprite', 'systemPrompt', 'reportsTo'] as const;

function agentFields(b: Body, sprites: readonly string[], partial: boolean): UpdateAgentRequest & { role?: AgentRole } {
  const out: UpdateAgentRequest & { role?: AgentRole } = {};
  const has = (k: string) => b[k] !== undefined;
  if (has('name')) out.name = text('name', b.name, 1, 60);
  else if (!partial) throw badRequest('name is required');
  if (has('role')) out.role = oneOf('role', b.role, ROLES);
  if (b.customRole !== undefined) out.customRole = b.customRole === null ? null : text('customRole', b.customRole, 1, MAX_CUSTOM_ROLE);
  if (has('model')) out.model = model('model', b.model);
  if (b.fallbackModel !== undefined) out.fallbackModel = b.fallbackModel === null ? null : model('fallbackModel', b.fallbackModel);
  if (b.fastMode !== undefined) {
    if (typeof b.fastMode !== 'boolean') throw badRequest('fastMode must be true or false');
    out.fastMode = b.fastMode;
  }
  if (has('effort')) out.effort = oneOf('effort', b.effort, EFFORTS);
  if (has('mode')) out.mode = oneOf('mode', b.mode, MODES);
  if (has('handoffThreshold')) out.handoffThreshold = integer('handoffThreshold', b.handoffThreshold, 1000, 2_000_000);
  if (b.reportsTo !== undefined) out.reportsTo = b.reportsTo === null ? null : text('reportsTo', b.reportsTo, 1, 100);
  if (has('sprite')) out.sprite = sprite(b.sprite, sprites);
  if (has('systemPrompt')) {
    if (typeof b.systemPrompt !== 'string' || b.systemPrompt.length > 20000) throw badRequest('systemPrompt must be a string of at most 20000 characters');
    out.systemPrompt = b.systemPrompt;
  }
  return out;
}

export function parseCreateAgent(body: unknown, sprites: readonly string[]): CreateAgentRequest {
  const b = asBody(body);
  rejectUnknown(b, AGENT_FIELDS);
  return agentFields(b, sprites, false) as CreateAgentRequest;
}

export function parseUpdateAgent(body: unknown, sprites: readonly string[]): UpdateAgentRequest {
  const b = asBody(body);
  rejectUnknown(b, AGENT_FIELDS.filter((k) => k !== 'role'));
  const out = agentFields(b, sprites, true);
  if (Object.keys(out).length === 0) throw badRequest('no fields to update');
  return out;
}

export function parseSendMessage(body: unknown): string {
  const b = asBody(body);
  rejectUnknown(b, ['text']);
  if (typeof b.text !== 'string' || b.text.trim() === '') throw badRequest('text must be a non-empty string');
  if (b.text.length > 200_000) throw badRequest('text is too long (max 200000 characters)');
  return b.text;
}

/** The user's chat message: text (may be empty when images are attached) plus optional images. */
export function parseUserMessage(body: unknown): { text: string; images: ImageInput[] } {
  const b = asBody(body);
  rejectUnknown(b, ['text', 'images']);
  const images = parseImages(b.images);
  if (typeof b.text !== 'string') throw badRequest('text must be a string');
  if (images.length === 0 && b.text.trim() === '') throw badRequest('text must be a non-empty string');
  if (b.text.length > 200_000) throw badRequest('text is too long (max 200000 characters)');
  return { text: b.text, images };
}

export const DECISIONS: readonly InboxDecision[] = ['accept', 'veto', 'approve', 'deny'];

export function parseResolve(body: unknown): { decision: InboxDecision; comment: string | null } {
  const b = asBody(body);
  rejectUnknown(b, ['decision', 'comment']);
  const decision = oneOf('decision', b.decision, DECISIONS);
  if (b.comment !== undefined && b.comment !== null && typeof b.comment !== 'string') throw badRequest('comment must be a string');
  return { decision, comment: typeof b.comment === 'string' && b.comment.trim() !== '' ? b.comment.trim().slice(0, 2000) : null };
}

export function parseInboxQuery(query: unknown): { status?: InboxStatus; snapshot?: boolean } {
  const q = (typeof query === 'object' && query !== null ? query : {}) as Record<string, unknown>;
  // ?snapshot=1: what the websocket hello sends (pending items and the last handled ones) instead of the whole history.
  if (q.snapshot === '1') return { snapshot: true };
  if (q.status === undefined || q.status === '') return {};
  return { status: oneOf('status', q.status, INBOX_STATUSES) };
}

export function parseUpdateSettings(body: unknown): UpdateSettingsRequest {
  const b = asBody(body);
  rejectUnknown(b, ['permissionMode', 'messagePolicy', 'workspaceDir', 'maxConcurrentAgents']);
  const out: UpdateSettingsRequest = {};
  if (b.permissionMode !== undefined) out.permissionMode = oneOf('permissionMode', b.permissionMode, PERMISSION_MODES);
  if (b.messagePolicy !== undefined) out.messagePolicy = oneOf('messagePolicy', b.messagePolicy, MESSAGE_POLICIES);
  if (b.workspaceDir !== undefined) {
    const dir = text('workspaceDir', b.workspaceDir, 1, 500);
    if (!path.isAbsolute(dir)) throw badRequest('workspaceDir must be an absolute path');
    out.workspaceDir = path.normalize(dir);
  }
  if (b.maxConcurrentAgents !== undefined) out.maxConcurrentAgents = integer('maxConcurrentAgents', b.maxConcurrentAgents, 1, 32);
  if (Object.keys(out).length === 0) throw badRequest('no fields to update');
  return out;
}

/** `before` (exclusive upper bound on seq) switches to "the last `limit` items below `before`", for loading the newest page and paging upward. */
export function parseTranscriptQuery(query: unknown): { after: number; before: number | null; limit: number } {
  const q = (typeof query === 'object' && query !== null ? query : {}) as Record<string, unknown>;
  const num = (field: string, raw: unknown, fallback: number, min: number, max: number): number => {
    if (raw === undefined || raw === '') return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) throw badRequest(`${field} must be an integer between ${min} and ${max}`);
    return n;
  };
  const before = q.before === undefined || q.before === '' ? null : num('before', q.before, 0, 1, Number.MAX_SAFE_INTEGER);
  return { after: num('after', q.after, 0, 0, Number.MAX_SAFE_INTEGER), before, limit: num('limit', q.limit, 1000, 1, 5000) };
}
