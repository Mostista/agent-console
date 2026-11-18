import { describe, expect, it } from 'vitest';
import type { WorkState } from '@console/shared';
import type { TeamEntry } from './worker.js';
import { RUNNING_TEAM_STATES, teamState, workState, type WorkInput } from './work-state.js';

// C9: the state the console shows and reports is the real one: queued, paused, interrupted, waiting for a usage limit and waiting
// for an answer are states of their own, never "working".

const base: WorkInput = {
  finished: false,
  state: 'idle',
  paused: false,
  teamPaused: false,
  limited: false,
  interrupted: null,
  waiting: 0,
  worker: false,
  owes: false,
  reports: 0,
  askedParent: false,
  stoppedByUser: false,
  talked: false,
  delivered: false,
};

const cases: Array<[string, Partial<WorkInput>, WorkState, TeamEntry['state']]> = [
  ['never started', {}, 'idle', 'idle'],
  ['a spawned worker whose task waits for a slot', { worker: true, owes: true, waiting: 1 }, 'queued', 'queued'],
  ['starting', { state: 'starting', talked: true, owes: true }, 'starting', 'working'],
  ['working', { state: 'working', talked: true, owes: true }, 'working', 'working'],
  ['working with a message waiting for the config restart', { state: 'working', talked: true, waiting: 1, owes: true }, 'working', 'working'],
  ['a worker that reported, now answering the user', { worker: true, state: 'working', talked: true, reports: 1 }, 'working', 'reported'],
  ['a member never given a task, talking to the user', { worker: true, state: 'working', talked: true }, 'working', 'idle'],
  ['a worker that reported, then paused', { worker: true, state: 'stopped', talked: true, reports: 1, paused: true }, 'paused', 'reported'],
  ['a worker that reported, interrupted while answering the user', { worker: true, state: 'stopped', talked: true, reports: 1, interrupted: 'restart' }, 'interrupted', 'reported'],
  ['between turns, talked before', { state: 'waiting', talked: true }, 'ready', 'idle'],
  ['stopped quietly, talked before', { state: 'stopped', talked: true }, 'ready', 'idle'],
  ['a worker that reported and owes nothing', { worker: true, state: 'waiting', talked: true, reports: 2 }, 'reported', 'reported'],
  ['a reported worker stopped quietly when idle', { worker: true, state: 'stopped', talked: true, reports: 1 }, 'reported', 'reported'],
  ['a worker between turns whose report is on its way', { worker: true, state: 'waiting', talked: true, owes: true, reports: 1 }, 'ready', 'working'],
  ['a worker waiting for its parent', { worker: true, state: 'waiting', talked: true, owes: true, askedParent: true }, 'asking', 'asking'],
  ['asking, but working on the answer already', { worker: true, state: 'working', talked: true, owes: true, askedParent: true }, 'working', 'working'],
  ['paused on its own, mid-turn being stopped', { state: 'working', talked: true, paused: true, owes: true }, 'paused', 'paused'],
  ['paused with the team', { state: 'stopped', talked: true, teamPaused: true, interrupted: 'pause', owes: true }, 'paused', 'paused'],
  ['paused and idle', { paused: true, owes: true }, 'paused', 'paused'],
  ['interrupted by a restart', { state: 'stopped', talked: true, interrupted: 'restart', owes: true }, 'interrupted', 'interrupted'],
  ['interrupted by a stall', { state: 'stopped', talked: true, interrupted: 'stall', worker: true, owes: true }, 'interrupted', 'interrupted'],
  ['interrupted by an API error, retry pending', { state: 'waiting', talked: true, interrupted: 'error', owes: true }, 'interrupted', 'interrupted'],
  ['interrupted by the usage limit', { state: 'stopped', talked: true, interrupted: 'limit', limited: true, owes: true }, 'limit', 'interrupted'],
  ['a message waiting for the usage limit', { limited: true, waiting: 1, worker: true, owes: true }, 'limit', 'queued'],
  ['a limit in force, nothing to do', { limited: true, state: 'waiting', talked: true }, 'ready', 'idle'],
  ['a limit mark whose limit has lifted (continuing)', { interrupted: 'limit', state: 'stopped', talked: true, owes: true }, 'interrupted', 'interrupted'],
  ['stopped by the user', { state: 'stopped', talked: true, stoppedByUser: true, owes: true }, 'stopped', 'failed'],
  ['a worker stopped by the user after a report, owing nothing', { worker: true, state: 'stopped', talked: true, stoppedByUser: true, reports: 1 }, 'stopped', 'reported'],
  ['stopped by the user, with messages held for it', { state: 'stopped', talked: true, stoppedByUser: true, waiting: 2 }, 'stopped', 'idle'],
  ['a worker stopped by the user while owing', { worker: true, state: 'stopped', talked: true, stoppedByUser: true, reports: 1, owes: true }, 'stopped', 'failed'],
  ['error', { state: 'error', talked: true, paused: true }, 'error', 'failed'],
  ['delivered, between turns: waits for the user', { state: 'waiting', talked: true, delivered: true }, 'delivered', 'idle'],
  ['delivered, its process stopped since', { state: 'stopped', talked: true, delivered: true }, 'delivered', 'idle'],
  ['delivered, then a message is waiting for it', { state: 'waiting', talked: true, delivered: true, waiting: 1 }, 'queued', 'idle'],
  ['delivered, working on the next round', { state: 'working', talked: true, delivered: true }, 'working', 'idle'],
  ['delivered, then paused', { state: 'waiting', talked: true, delivered: true, paused: true }, 'paused', 'idle'],
  ['delivered, then stopped by the user', { state: 'stopped', talked: true, delivered: true, stoppedByUser: true }, 'stopped', 'idle'],
  ['a worker never shows delivered', { worker: true, state: 'waiting', talked: true, delivered: true }, 'ready', 'idle'],
  ['finished wins over everything', { finished: true, state: 'error', paused: true, interrupted: 'pause' }, 'finished', 'retired'],
];

describe('workState', () => {
  it.each(cases)('%s', (_name, patch, work, team) => {
    const input = { ...base, ...patch };
    expect(workState(input)).toBe(work);
    expect(teamState(workState(input), input)).toBe(team);
  });

  it('never says working while paused, interrupted, limited or queued', () => {
    for (const state of ['idle', 'starting', 'working', 'waiting', 'stopped'] as const) {
      for (const patch of [{ paused: true }, { teamPaused: true }, { interrupted: 'pause' as const }, { limited: true, waiting: 1 }]) {
        expect(workState({ ...base, talked: true, state, ...patch })).not.toBe('working');
      }
    }
  });

  it('a member that owes a result and somehow shows delivered is answered like ready', () => {
    expect(teamState('delivered', { owes: true, reports: 0, interrupted: null })).toBe(teamState('ready', { owes: true, reports: 0, interrupted: null }));
  });

  it('the states of a member that owes a result', () => {
    expect([...RUNNING_TEAM_STATES].sort()).toEqual(['asking', 'interrupted', 'paused', 'queued', 'working']);
  });
});
