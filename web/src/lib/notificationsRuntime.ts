/**
 * The browser side of desktop notifications: feeds the pure engine in notifications.ts from the store and the websocket,
 * shows the result with the Notification API and plays the chime. Started once from App.
 */
import { useEffect, useState } from 'react';
import type { ServerMessage } from '@console/shared';
import { useStore } from '../state/store';
import { createEngine, decide, isAway, normalizeNotifications, observeAgents, observeInbox, observeTimeline, observeUsage } from './notifications';
import type { Engine, Notice, NotifyCandidate, NotifyTarget } from './notifications';
import { onServerMessage } from './serverEvents';

// ---------- permission ----------

export type PermissionState = 'unsupported' | 'default' | 'granted' | 'denied';

export function permissionState(): PermissionState {
  if (typeof Notification === 'undefined') return 'unsupported';
  const p = Notification.permission;
  return p === 'granted' || p === 'denied' ? p : 'default';
}

/** Asks the browser. Only ever called from a click on the "Allow desktop notifications" button, never on page load. */
export async function requestPermission(): Promise<PermissionState> {
  if (typeof Notification === 'undefined') return 'unsupported';
  try {
    await Notification.requestPermission();
  } catch {
    /* old browsers take a callback; the state below is still right */
  }
  return permissionState();
}

/** The current permission, kept fresh: the user may change it in the browser's site settings while this page is open. */
export function useNotificationPermission(): [PermissionState, () => Promise<PermissionState>] {
  const [state, setState] = useState<PermissionState>(permissionState);
  useEffect(() => {
    const refresh = () => setState(permissionState());
    let status: PermissionStatus | null = null;
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    void navigator.permissions
      ?.query({ name: 'notifications' })
      .then((s) => {
        status = s;
        s.addEventListener('change', refresh);
      })
      .catch(() => undefined);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      status?.removeEventListener('change', refresh);
    };
  }, []);
  return [
    state,
    async () => {
      const next = await requestPermission();
      setState(next);
      return next;
    },
  ];
}

// ---------- sound ----------

let audio: AudioContext | null = null;

/** A short soft two-note chime made with the Web Audio API (no audio files). Silent if the browser will not start audio yet. */
export function playChime(): void {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio ??= new Ctx();
    const ctx = audio;
    void ctx.resume().catch(() => undefined);
    const start = ctx.currentTime + 0.02;
    // E5 then A5, sine waves with a quick attack and a long soft decay.
    [
      [659.25, 0],
      [880, 0.13],
    ].forEach(([freq, offset]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq!;
      const t = start + offset!;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.09, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.6);
    });
  } catch {
    /* no audio: the notification still shows */
  }
}

// ---------- showing ----------

/** What a click on a notification does: bring the console forward and go to the thing it is about. */
export function openTarget(target: NotifyTarget): void {
  try {
    window.focus();
  } catch {
    /* some browsers refuse; the click already focused the window */
  }
  const s = useStore.getState();
  if (target.kind === 'inbox') s.showInbox();
  else if (target.kind === 'agent') s.showAgent(target.agentId);
}

function show(n: Notice): void {
  if (permissionState() !== 'granted') return;
  try {
    // `silent`: the console plays its own chime (or none), so the system sound must not double it or ignore the sound toggle.
    const note = new Notification(n.title, { body: n.body, tag: n.key, silent: true });
    note.onclick = () => {
      note.close();
      openTarget(n.target);
    };
  } catch {
    /* some environments refuse the constructor */
  }
}

/** Shows what the settings allow. `away` is read now, when the event happens. */
export function deliver(candidates: readonly NotifyCandidate[]): Notice[] {
  if (candidates.length === 0) return [];
  const settings = normalizeNotifications(useStore.getState().settings?.notifications);
  const notices = decide(candidates, settings, isAway({ hidden: document.hidden, focused: document.hasFocus() }));
  for (const n of notices) show(n);
  if (notices.some((n) => n.sound)) playChime();
  return notices;
}

/** The "Send a test" button: shows one notification and plays the chime, whatever the rules say. */
export function sendTest(sound: boolean): void {
  show({ key: `test:${Date.now()}`, kind: 'waiting', title: 'Agent console', body: 'Notifications are working.', target: { kind: 'none' }, sound });
  if (sound) playChime();
}

// ---------- start ----------

/** Subscribes to the store and the websocket stream. Returns a function that stops it. */
export function startNotifications(): () => void {
  const engine: Engine = createEngine(Date.now());
  const state = () => useStore.getState();

  // Look at what is there now so it is remembered (and never notifies); later changes are compared against it.
  observeAgents(engine, state().agents);
  observeInbox(engine, state().inbox, state().agents);
  observeUsage(engine, state().usage);

  const unsubStore = useStore.subscribe((s, prev) => {
    const found: NotifyCandidate[] = [];
    if (s.agents !== prev.agents) found.push(...observeAgents(engine, s.agents));
    if (s.inbox !== prev.inbox) found.push(...observeInbox(engine, s.inbox, s.agents));
    if (s.usage !== prev.usage) found.push(...observeUsage(engine, s.usage));
    deliver(found);
  });

  const unsubEvents = onServerMessage((m: ServerMessage) => {
    if (m.type !== 'timeline.appended') return;
    const s = state();
    deliver(observeTimeline(engine, m.event, normalizeNotifications(s.settings?.notifications), s.agents));
  });

  return () => {
    unsubStore();
    unsubEvents();
  };
}
