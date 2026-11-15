import path from 'node:path';
import type {
  AgentPosition,
  InboxDecision,
  NotificationRule,
  NotificationSettings,
  InboxStatus,
  AgentMode,
  AgentRole,
  CreateAgentRequest,
  EffortLevel,
  ImageInput,
  PermissionMode,
  TokenTools,
  UpdateAgentRequest,
  UpdateSettingsRequest,
  WorkerCap,
} from '@console/shared';
import {
  BRIEF_LIMIT_MAX,
  BRIEF_LIMIT_MIN,
  GATE_COMMAND_MAX,
  GATE_MODES,
  MAX_CUSTOM_ROLE,
  MESSAGE_POLICIES,
  ORCHESTRATOR_ADVISORS,
  EVALUATOR_MODES,
  ORCHESTRATOR_CACHE_TTLS,
  ORCHESTRATOR_MODELS,
  WORKER_EFFORTS,
  WORKER_CAPS,
  REPO_DIGEST_MODES,
  WORKER_MODEL_MODES,
  ORCHESTRATOR_EFFORTS,
  ORCHESTRATOR_TOOLS,
  OWNERSHIP_MODES,
  PICKER_ROLES,
  WEEKLY_CUTOFF_MAX,
  WEEKLY_CUTOFF_MIN,
  WORKER_CACHE_TTLS,
  WORKER_MAX_TURNS_MAX,
  WORKER_MAX_TURNS_MIN,
} from '@console/shared';
import { parseImages } from './agent/input.js';
import { badRequest } from './errors.js';

/** Roles a request may set. 'governor' is internal (phase 5) and not accepted from the API. */
const ROLES: readonly AgentRole[] = PICKER_ROLES;
const EFFORTS: readonly EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const MODES: readonly AgentMode[] = ['off', 'lean', 'ultra'];
const INBOX_STATUSES: readonly InboxStatus[] = ['pending', 'accepted', 'vetoed', 'approved', 'denied', 'expired'];
const PERMISSION_MODES: readonly PermissionMode[] = ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'];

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

/** What PATCH /api/agents/:id accepts: the config fields plus the UI-only graph position (null clears it). */
export type AgentPatch = UpdateAgentRequest & { position?: AgentPosition | null };

/** Coordinates beyond this are rejected: a drag cannot get there, a bug or a hostile client can. */
const MAX_COORDINATE = 1_000_000;

function position(value: unknown): AgentPosition | null {
  if (value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw badRequest('position must be {x, y} or null');
  const v = value as Body;
  rejectUnknown(v, ['x', 'y']);
  for (const k of ['x', 'y'] as const) {
    const n = v[k];
    if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > MAX_COORDINATE) throw badRequest(`position.${k} must be a finite number`);
  }
  return { x: v.x as number, y: v.y as number };
}

const AGENT_FIELDS = ['name', 'role', 'customRole', 'model', 'effort', 'fallbackModel', 'fastMode', 'mode', 'handoffThreshold', 'sprite', 'systemPrompt', 'reportsTo', 'external'] as const;
const PATCH_FIELDS = [...AGENT_FIELDS.filter((k) => k !== 'role' && k !== 'external'), 'position'] as const;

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
  if (b.external !== undefined) {
    if (typeof b.external !== 'boolean') throw badRequest('external must be true or false');
    out.external = b.external;
  }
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

export function parseUpdateAgent(body: unknown, sprites: readonly string[]): AgentPatch {
  const b = asBody(body);
  rejectUnknown(b, PATCH_FIELDS);
  const out: AgentPatch = agentFields(b, sprites, true);
  if (b.position !== undefined) out.position = position(b.position);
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

const DECISIONS: readonly InboxDecision[] = ['accept', 'veto', 'approve', 'deny'];

export function parseResolve(body: unknown): { decision: InboxDecision; comment: string | null; answer: string | null } {
  const b = asBody(body);
  rejectUnknown(b, ['decision', 'comment', 'answer']);
  const decision = oneOf('decision', b.decision, DECISIONS);
  if (b.comment !== undefined && b.comment !== null && typeof b.comment !== 'string') throw badRequest('comment must be a string');
  if (b.answer !== undefined && b.answer !== null && typeof b.answer !== 'string') throw badRequest('answer must be a string');
  return {
    decision,
    comment: typeof b.comment === 'string' && b.comment.trim() !== '' ? b.comment.trim().slice(0, 2000) : null,
    answer: typeof b.answer === 'string' && b.answer.trim() !== '' ? b.answer.trim() : null,
  };
}

export function parseInboxQuery(query: unknown): { status?: InboxStatus; snapshot?: boolean } {
  const q = (typeof query === 'object' && query !== null ? query : {}) as Record<string, unknown>;
  // ?snapshot=1: what the websocket hello sends (pending items and the last handled ones) instead of the whole history.
  if (q.snapshot === '1') return { snapshot: true };
  if (q.status === undefined || q.status === '') return {};
  return { status: oneOf('status', q.status, INBOX_STATUSES) };
}

const RULE_KEYS = ['enabled', 'sound'] as const;
const NOTIFICATION_KEYS = ['waiting', 'finished', 'anyRequest', 'errors', 'milestones', 'when'] as const;

function flag(field: string, value: unknown): boolean {
  if (typeof value !== 'boolean') throw badRequest(`${field} must be true or false`);
  return value;
}

function rule(field: string, value: unknown, extra: readonly string[] = []): NotificationRule {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw badRequest(`${field} must be an object`);
  const v = value as Body;
  rejectUnknown(v, [...RULE_KEYS, ...extra]);
  return { enabled: flag(`${field}.enabled`, v.enabled), sound: flag(`${field}.sound`, v.sound) };
}

/** Strict: the whole object, exactly the keys of NotificationSettings, booleans where booleans belong, every 1..100, known scope and when. */
export function parseNotifications(value: unknown): NotificationSettings {
  const b = asBody(value);
  rejectUnknown(b, NOTIFICATION_KEYS);
  for (const k of NOTIFICATION_KEYS) if (b[k] === undefined) throw badRequest(`notifications.${k} is required`);
  const milestones = rule('notifications.milestones', b.milestones, ['every', 'scope']);
  return {
    waiting: rule('notifications.waiting', b.waiting),
    finished: rule('notifications.finished', b.finished),
    anyRequest: rule('notifications.anyRequest', b.anyRequest),
    errors: rule('notifications.errors', b.errors),
    milestones: {
      ...milestones,
      every: integer('notifications.milestones.every', (b.milestones as Body).every, 1, 100),
      scope: oneOf('notifications.milestones.scope', (b.milestones as Body).scope, ['team', 'agent'] as const),
    },
    when: oneOf('notifications.when', b.when, ['away', 'always'] as const),
  };
}

/** The on/off switches of the team features (docs/efficiency-plan.md section 4). */
const TEAM_SETTING_KEYS = ['teamActions', 'autoRevive', 'rosterReminders'] as const;

/** Cycle 2 on/off switches (docs/cycle2-plan.md section 2). */
const CYCLE2_FLAG_KEYS = ['boardAuto', 'textFirstChecks', 'briefSchema', 'reviewWorkers', 'testWriter', 'stallRule', 'claimGuard', 'teamShapes', 'finishWaits', 'reviewerRuns', 'advisorPrompt', 'scalingRules', 'redFirstCheck', 'doneEvidence', 'finishNudge', 'workerWriteHint', 'workerCheckHint', 'briefReports', 'verifyOnce', 'lateRetire', 'reportBatch', 'briefAttach', 'leanTeam', 'longBashFix', 'workerLeanCode'] as const;

/** tokenTools must name both switches, so a PATCH replaces the whole object. */
function parseTokenTools(value: unknown): TokenTools {
  const b = asBody(value);
  rejectUnknown(b, ['caveman', 'rtk']);
  for (const k of ['caveman', 'rtk'] as const) if (typeof b[k] !== 'boolean') throw badRequest(`tokenTools.${k} must be true or false`);
  return { caveman: b.caveman as boolean, rtk: b.rtk as boolean };
}

export function parseUpdateSettings(body: unknown): UpdateSettingsRequest {
  const b = asBody(body);
  rejectUnknown(b, ['permissionMode', 'messagePolicy', 'workspaceDir', 'maxConcurrentAgents', 'notifications', 'weeklyCutoff', 'orchestratorTools', 'workerCacheTtl', 'workerMaxTurns', 'tokenTools', 'orchestratorCacheTtl', 'orchestratorEffort', 'orchestratorAdvisor', 'briefLimit', 'gate', 'gateCommand', 'ownership', 'orchestratorModel', 'evaluator', 'workerEffort', 'workerCap', 'repoDigest', 'workerModel', ...CYCLE2_FLAG_KEYS, ...TEAM_SETTING_KEYS]);
  const out: UpdateSettingsRequest = {};
  if (b.permissionMode !== undefined) out.permissionMode = oneOf('permissionMode', b.permissionMode, PERMISSION_MODES);
  if (b.messagePolicy !== undefined) out.messagePolicy = oneOf('messagePolicy', b.messagePolicy, MESSAGE_POLICIES);
  if (b.workspaceDir !== undefined) {
    const dir = text('workspaceDir', b.workspaceDir, 1, 500);
    if (!path.isAbsolute(dir)) throw badRequest('workspaceDir must be an absolute path');
    out.workspaceDir = path.normalize(dir);
  }
  if (b.maxConcurrentAgents !== undefined) out.maxConcurrentAgents = integer('maxConcurrentAgents', b.maxConcurrentAgents, 1, 32);
  if (b.notifications !== undefined) out.notifications = parseNotifications(b.notifications);
  if (b.weeklyCutoff !== undefined) {
    const v = b.weeklyCutoff;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < WEEKLY_CUTOFF_MIN || v > WEEKLY_CUTOFF_MAX) {
      throw badRequest(`weeklyCutoff must be a number between ${WEEKLY_CUTOFF_MIN} and ${WEEKLY_CUTOFF_MAX}`);
    }
    out.weeklyCutoff = Math.round(v * 100) / 100;
  }
  for (const key of TEAM_SETTING_KEYS) {
    const v = b[key];
    if (v === undefined) continue;
    if (typeof v !== 'boolean') throw badRequest(`${key} must be true or false`);
    out[key] = v;
  }
  if (b.orchestratorTools !== undefined) out.orchestratorTools = oneOf('orchestratorTools', b.orchestratorTools, ORCHESTRATOR_TOOLS);
  if (b.workerCacheTtl !== undefined) out.workerCacheTtl = oneOf('workerCacheTtl', b.workerCacheTtl, WORKER_CACHE_TTLS);
  if (b.workerMaxTurns !== undefined) {
    const n = b.workerMaxTurns;
    if (typeof n !== 'number' || !Number.isInteger(n) || (n !== 0 && (n < WORKER_MAX_TURNS_MIN || n > WORKER_MAX_TURNS_MAX))) {
      throw badRequest(`workerMaxTurns must be 0 (off) or an integer from ${WORKER_MAX_TURNS_MIN} to ${WORKER_MAX_TURNS_MAX}`);
    }
    out.workerMaxTurns = n;
  }
  if (b.tokenTools !== undefined) out.tokenTools = parseTokenTools(b.tokenTools);
  if (b.orchestratorCacheTtl !== undefined) out.orchestratorCacheTtl = oneOf('orchestratorCacheTtl', b.orchestratorCacheTtl, ORCHESTRATOR_CACHE_TTLS);
  if (b.orchestratorEffort !== undefined) out.orchestratorEffort = oneOf('orchestratorEffort', b.orchestratorEffort, ORCHESTRATOR_EFFORTS);
  if (b.orchestratorAdvisor !== undefined) out.orchestratorAdvisor = oneOf('orchestratorAdvisor', b.orchestratorAdvisor, ORCHESTRATOR_ADVISORS);
  if (b.orchestratorModel !== undefined) out.orchestratorModel = oneOf('orchestratorModel', b.orchestratorModel, ORCHESTRATOR_MODELS);
  if (b.evaluator !== undefined) out.evaluator = oneOf('evaluator', b.evaluator, EVALUATOR_MODES);
  if (b.workerEffort !== undefined) out.workerEffort = oneOf('workerEffort', b.workerEffort, WORKER_EFFORTS);
  if (b.repoDigest !== undefined) out.repoDigest = oneOf('repoDigest', b.repoDigest, REPO_DIGEST_MODES);
  if (b.workerModel !== undefined) out.workerModel = oneOf('workerModel', b.workerModel, WORKER_MODEL_MODES);
  if (b.workerCap !== undefined) {
    const n = b.workerCap;
    if (typeof n !== 'number' || !WORKER_CAPS.some((c) => c === n)) throw badRequest(`workerCap must be one of ${WORKER_CAPS.join(', ')}`);
    out.workerCap = n as WorkerCap;
  }
  if (b.gate !== undefined) out.gate =oneOf('gate', b.gate, GATE_MODES);
  if (b.ownership !== undefined) out.ownership = oneOf('ownership', b.ownership, OWNERSHIP_MODES);
  if (b.gateCommand !== undefined) out.gateCommand = text('gateCommand', b.gateCommand, 0, GATE_COMMAND_MAX);
  if (b.briefLimit !== undefined) {
    const n = b.briefLimit;
    if (typeof n !== 'number' || !Number.isInteger(n) || (n !== 0 && (n < BRIEF_LIMIT_MIN || n > BRIEF_LIMIT_MAX))) {
      throw badRequest(`briefLimit must be 0 (off) or an integer from ${BRIEF_LIMIT_MIN} to ${BRIEF_LIMIT_MAX}`);
    }
    out.briefLimit = n;
  }
  for (const key of CYCLE2_FLAG_KEYS) {
    const v = b[key];
    if (v === undefined) continue;
    if (typeof v !== 'boolean') throw badRequest(`${key} must be true or false`);
    out[key] = v;
  }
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

/** GET /api/messages?a=<id>&b=<id>&limit=50 (limit 1-200, default 50). `b` is optional: without it, everything `a` sent or received. */
export function parseMessagesQuery(query: unknown): { a: string; b: string | null; limit: number } {
  const q = (typeof query === 'object' && query !== null ? query : {}) as Record<string, unknown>;
  if (typeof q.a !== 'string' || q.a === '') throw badRequest('a (an agent id) is required');
  if (q.b !== undefined && (typeof q.b !== 'string' || q.b === '')) throw badRequest('b must be an agent id');
  return { a: q.a, b: typeof q.b === 'string' ? q.b : null, limit: limitParam(q.limit, 50, 200) };
}

/** GET /api/agents/:id/timeline?limit=200 (limit 1-500, default 200). */
export function parseTimelineQuery(query: unknown): { limit: number } {
  const q = (typeof query === 'object' && query !== null ? query : {}) as Record<string, unknown>;
  return { limit: limitParam(q.limit, 200, 500) };
}

function limitParam(raw: unknown, fallback: number, max: number): number {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max) throw badRequest(`limit must be an integer between 1 and ${max}`);
  return n;
}
