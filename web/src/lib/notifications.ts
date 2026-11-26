/**
 * Desktop notifications: which server events become a notification. Pure logic only (no DOM, no timers, no Notification API),
 * so every rule is unit-tested. The runtime that feeds it and shows the result is notificationsRuntime.ts.
 *
 * Shape: `observe*` functions look at one change (the agent list, the inbox, a usage update, a timeline event), compare it with what
 * the engine has already seen and return CANDIDATES (things that are new). `decide` then applies the user's settings
 * (per-event on/off, sound, "only when away") and returns what to show.
 *
 * Dedupe rules: an item or event is only ever a candidate once. Anything that exists the first time the engine looks
 * (page load, or a reconnect that replays the inbox and the agent list) is remembered silently and never notifies.
 */
import { DEFAULT_NOTIFICATIONS } from '@console/shared';
import type { AgentSummary, InboxItem, NotificationRule, NotificationSettings, TimelineEvent, UsageSummary, UsageWindow } from '@console/shared';
import { formatPercent, formatResetClock } from './format';
import { requestPurpose } from './inbox';

export type NotifyKind = 'waiting' | 'finished' | 'anyRequest' | 'errors' | 'milestones';

/** Where a click on the notification takes the user. */
export type NotifyTarget = { kind: 'agent'; agentId: string } | { kind: 'inbox' } | { kind: 'none' };

export interface NotifyCandidate {
  /** Unique per thing that happened. Used as the notification tag and for dedupe. */
  key: string;
  kind: NotifyKind;
  title: string;
  body: string;
  target: NotifyTarget;
}

export interface Notice extends NotifyCandidate {
  sound: boolean;
}

export const BOARD_EVERY_MIN = 1;
export const BOARD_EVERY_MAX = 100;
/** Usage crossing this fraction of the 5-hour or weekly window notifies (once per window). */
const USAGE_WARN = 0.9;
/** Usage must drop below this before a window can warn again (so 89% to 91% jitter does not repeat). */
const USAGE_REARM = 0.85;
/** A reset time that moves forward by more than this means a new window started. */
const NEW_WINDOW_MS = 60 * 60 * 1000;
/** Items created this long before the engine started still count as new (clock rounding between server and page). */
const FRESH_SLACK_MS = 1000;
const BODY_MAX = 120;

// ---------- settings ----------

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

function rule(raw: unknown, fallback: NotificationRule): NotificationRule {
  const r = (raw ?? {}) as Partial<NotificationRule>;
  return { enabled: bool(r.enabled, fallback.enabled), sound: bool(r.sound, fallback.sound) };
}

/** "every X" as a whole number from 1 to 100. Anything else falls back to the default. */
export function clampEvery(value: unknown, fallback = DEFAULT_NOTIFICATIONS.milestones.every): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(BOARD_EVERY_MAX, Math.max(BOARD_EVERY_MIN, Math.round(n)));
}

/** The saved notification settings (or nothing) completed with the defaults, so a missing or partial value never breaks a rule. */
export function normalizeNotifications(raw: Partial<NotificationSettings> | null | undefined): NotificationSettings {
  const d = DEFAULT_NOTIFICATIONS;
  const m = (raw?.milestones ?? {}) as Partial<NotificationSettings['milestones']>;
  return {
    waiting: rule(raw?.waiting, d.waiting),
    finished: rule(raw?.finished, d.finished),
    anyRequest: rule(raw?.anyRequest, d.anyRequest),
    errors: rule(raw?.errors, d.errors),
    milestones: {
      ...rule(m, d.milestones),
      every: clampEvery(m.every, d.milestones.every),
      scope: m.scope === 'agent' || m.scope === 'team' ? m.scope : d.milestones.scope,
    },
    when: raw?.when === 'always' || raw?.when === 'away' ? raw.when : d.when,
  };
}

/** The user is not looking at the console: its tab is hidden or the window does not have focus. */
export function isAway(env: { hidden: boolean; focused: boolean }): boolean {
  return env.hidden || !env.focused;
}

/** Applies the user's settings to candidates: drops the ones switched off (or not wanted while the console is in view) and attaches the sound flag. */
export function decide(candidates: readonly NotifyCandidate[], settings: NotificationSettings, away: boolean): Notice[] {
  if (settings.when === 'away' && !away) return [];
  const out: Notice[] = [];
  for (const c of candidates) {
    const r = settings[c.kind];
    if (r.enabled) out.push({ ...c, sound: r.sound });
  }
  return out;
}

// ---------- text ----------

/** One line, whitespace collapsed, cut at a word boundary near `max` with an ellipsis. */
export function clip(text: string | null | undefined, max = BODY_MAX): string {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

const firstLine = (text: string | null | undefined): string => clip((text ?? '').split('\n').find((l) => l.trim() !== '') ?? '');

// ---------- engine ----------

interface WindowState {
  armed: boolean;
  resetsAt: number | null;
}

export interface Engine {
  startedAt: number;
  /** Keys of things already reported or deliberately skipped (finished agents, inbox items, timeline events). */
  seen: Set<string>;
  knownAgents: Set<string>;
  erroring: Set<string>;
  usage: { fiveHour: WindowState | null; sevenDay: WindowState | null };
  /** The `since` of the sign-out in force at the last look; null when there was none; undefined before the first look at usage. */
  signedOutSince?: string | null;
  /** Board items marked done since the last such notification: one team-wide counter and one per agent. */
  boardSince: { team: number; agent: Record<string, number> };
}

export function createEngine(startedAt: number): Engine {
  return {
    startedAt,
    seen: new Set(),
    knownAgents: new Set(),
    erroring: new Set(),
    usage: { fiveHour: null, sevenDay: null },
    boardSince: { team: 0, agent: {} },
  };
}

const nameOf = (agents: Record<string, AgentSummary>, id: string): string => agents[id]?.config.name ?? 'An agent';

/**
 * Looks at the current agent list. Returns a candidate when an agent finished (its `finished` became set), delivered (a new
 * `delivered`, unless it already went on with its own next round) or crashed (state became 'error') since the last look. Agents
 * seen for the first time are remembered without notifying.
 */
export function observeAgents(engine: Engine, agents: Record<string, AgentSummary>): NotifyCandidate[] {
  const out: NotifyCandidate[] = [];
  for (const agent of Object.values(agents)) {
    const id = agent.config.id;
    const name = agent.config.name;
    const known = engine.knownAgents.has(id);

    if (agent.finished) {
      const key = `finished:${id}:${agent.finished.at}`;
      if (!engine.seen.has(key)) {
        engine.seen.add(key);
        if (known) {
          const outcome = clip(agent.finished.report.outcome);
          out.push({ key, kind: 'finished', title: `${name} finished`, body: outcome || 'Marked as finished.', target: { kind: 'agent', agentId: id } });
        }
      }
    }

    if (agent.delivered) {
      const key = `delivered:${id}:${agent.delivered.at}`;
      if (!engine.seen.has(key)) {
        engine.seen.add(key);
        // Only a delivery the agent rests on: one the console sent it on from (its own next round) is not news. The delivery itself
        // says which it was; what the agent is doing at this moment does not (the last one of a chain is seen while it still works).
        const wentOn = agent.delivered.continued === true;
        if (known && !wentOn) {
          const outcome = clip(agent.delivered.report.outcome);
          out.push({ key, kind: 'finished', title: `${name} delivered`, body: outcome || 'Handed in its report.', target: { kind: 'agent', agentId: id } });
        }
      }
    }

    if (agent.status.state === 'error') {
      if (!engine.erroring.has(id)) {
        engine.erroring.add(id);
        if (known) {
          out.push({
            key: `error:${id}:${agent.status.updatedAt}`,
            kind: 'errors',
            title: `${name} hit an error`,
            body: firstLine(agent.status.error) || 'It stopped unexpectedly.',
            target: { kind: 'agent', agentId: id },
          });
        }
      }
    } else {
      engine.erroring.delete(id);
    }
    engine.knownAgents.add(id);
  }
  for (const id of [...engine.knownAgents]) {
    if (!(id in agents)) {
      engine.knownAgents.delete(id);
      engine.erroring.delete(id);
    }
  }
  return out;
}

/**
 * Looks at every inbox item the page knows. A pending item the engine has not seen, created after it started, is a candidate:
 * 'waiting' when it blocks the agent (a permission prompt), 'anyRequest' otherwise. Console notes ('system') never notify.
 */
export function observeInbox(engine: Engine, inbox: Record<string, InboxItem>, agents: Record<string, AgentSummary>): NotifyCandidate[] {
  const out: NotifyCandidate[] = [];
  for (const item of Object.values(inbox)) {
    const key = `inbox:${item.id}`;
    if (engine.seen.has(key)) continue;
    engine.seen.add(key);
    if (item.status !== 'pending' || item.kind === 'system') continue;
    const created = Date.parse(item.createdAt);
    if (Number.isFinite(created) && created < engine.startedAt - FRESH_SLACK_MS) continue; // already there when the page opened
    const name = nameOf(agents, item.agentId);
    if (item.blocking) {
      out.push({ key, kind: 'waiting', title: `${name} is waiting on you`, body: clip(requestPurpose(item).text) || 'Needs your approval.', target: { kind: 'inbox' } });
    } else {
      const verb = item.kind === 'question' ? 'asks' : item.kind === 'suggestion' ? 'suggests' : 'has a request';
      out.push({ key, kind: 'anyRequest', title: `${name} ${verb}`, body: clip(item.title), target: { kind: 'inbox' } });
    }
  }
  return out;
}

const WINDOWS = [
  ['fiveHour', 'the 5-hour limit'],
  ['sevenDay', 'the weekly limit'],
] as const;

function observeWindow(prev: WindowState | null, win: UsageWindow | null): { next: WindowState | null; fire: boolean } {
  if (!win) return { next: prev, fire: false };
  const resetsAt = Date.parse(win.resetsAt);
  const at = Number.isFinite(resetsAt) ? resetsAt : null;
  if (!prev) return { next: { armed: win.utilization < USAGE_WARN, resetsAt: at }, fire: false }; // first look: already high is not news
  let armed = prev.armed;
  if (win.utilization < USAGE_REARM) armed = true;
  if (at !== null && prev.resetsAt !== null && at - prev.resetsAt > NEW_WINDOW_MS) armed = true;
  const fire = armed && win.utilization >= USAGE_WARN;
  return { next: { armed: fire ? false : armed, resetsAt: at ?? prev.resetsAt }, fire };
}

/**
 * A candidate when the Claude CLI became signed out, once each time it does (keyed on the limit's `since`). A sign-out already
 * in force the first time the engine looks is not news. A lost connection never notifies: the console waits it out by itself.
 */
function observeSignOut(engine: Engine, usage: UsageSummary): NotifyCandidate[] {
  const since = usage.limit?.kind === 'signed_out' ? usage.limit.since : null;
  const first = engine.signedOutSince === undefined;
  const changed = since !== null && since !== engine.signedOutSince;
  engine.signedOutSince = since;
  if (first || !changed) return [];
  const key = `signed_out:${since}`;
  if (engine.seen.has(key)) return [];
  engine.seen.add(key);
  return [{ key, kind: 'errors', title: 'Claude is signed out', body: 'Run claude auth login in a terminal. Everything waits until then.', target: { kind: 'none' } }];
}

/** A candidate when the 5-hour or weekly window crosses 90%, once per window, and when the Claude CLI became signed out. */
export function observeUsage(engine: Engine, usage: UsageSummary | null): NotifyCandidate[] {
  if (!usage) return [];
  const out: NotifyCandidate[] = observeSignOut(engine, usage);
  for (const [field, label] of WINDOWS) {
    const win = usage.windows[field];
    const { next, fire } = observeWindow(engine.usage[field], win);
    engine.usage[field] = next;
    if (fire && win) {
      const reset = formatResetClock(win.resetsAt);
      out.push({
        key: `usage:${field}:${win.resetsAt}`,
        kind: 'errors',
        title: 'Close to your Max plan limit',
        body: `${formatPercent(win.utilization)}% of ${label} used${reset ? `, ${reset}` : ''}.`,
        target: { kind: 'none' },
      });
    }
  }
  return out;
}

/**
 * Counts board-item-done events (timeline kind `milestone`, each counted once, by id) and returns a candidate every `every` of them: team-wide, or per agent.
 * The counters keep running while these notifications are off, so switching them on does not start from zero.
 */
export function observeTimeline(engine: Engine, event: TimelineEvent, settings: NotificationSettings, agents: Record<string, AgentSummary>): NotifyCandidate[] {
  if (event.kind !== 'milestone') return [];
  const key = `timeline:${event.id}`;
  if (engine.seen.has(key)) return [];
  engine.seen.add(key);
  const at = Date.parse(event.at);
  if (Number.isFinite(at) && at < engine.startedAt - 5000) return []; // replayed history, not something that just happened
  const { every, scope } = settings.milestones;
  const since = engine.boardSince;
  const id = event.agentId;
  const n = scope === 'team' ? (since.team += 1) : (since.agent[id] = (since.agent[id] ?? 0) + 1);
  if (n < every) return [];
  if (scope === 'team') since.team = 0;
  else since.agent[id] = 0;
  const name = nameOf(agents, id);
  const count = every === 1 ? 'a board item' : `${every} more board items`;
  return [
    {
      key: `milestones:${event.id}`,
      kind: 'milestones',
      title: scope === 'team' ? (every === 1 ? 'Board item done' : `${count} done`) : `${name} marked ${count} done`,
      body: scope === 'team' ? `${name}: ${clip(event.text)}` : clip(event.text),
      target: { kind: 'agent', agentId: id },
    },
  ];
}
