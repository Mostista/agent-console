import { describe, expect, it } from 'vitest';
import { findRecipient, isFamily, messageDenial, routeRequest, type RoutingAgent } from './routing.js';

describe('isFamily: a parent and its own worker', () => {
  const boss = { id: 'boss', name: 'boss', role: 'orchestrator' as const, reportsTo: null };
  const spawned = { id: 'w1', name: 'scout', role: 'worker' as const, reportsTo: 'boss', spawnedBy: 'boss' };
  const assigned = { id: 'w2', name: 'tester', role: 'worker' as const, reportsTo: 'boss' };
  const loner = { id: 'w3', name: 'loner', role: 'worker' as const, reportsTo: null };
  const other = { id: 'lead', name: 'lead', role: 'orchestrator' as const, reportsTo: null };

  it('is true both ways for a spawned worker and for one the user made report to the orchestrator', () => {
    expect(isFamily(boss, spawned)).toBe(true);
    expect(isFamily(spawned, boss)).toBe(true);
    expect(isFamily(boss, assigned)).toBe(true);
    expect(isFamily(assigned, boss)).toBe(true);
  });

  it('is false for siblings, strangers, other orchestrators and an agent with itself', () => {
    expect(isFamily(spawned, assigned)).toBe(false);
    expect(isFamily(boss, loner)).toBe(false);
    expect(isFamily(boss, other)).toBe(false);
    expect(isFamily(other, spawned)).toBe(false);
    expect(isFamily(boss, boss)).toBe(false);
  });
});

const a = (id: string, role: RoutingAgent['role'], reportsTo: string | null = null, name = id): RoutingAgent => ({ id, name, role, reportsTo });
const orch = a('o1', 'orchestrator', null, 'boss');
const orch2 = a('o2', 'orchestrator');
const w1 = a('w1', 'worker', 'o1', 'scraper');
const w2 = a('w2', 'worker', 'o1', 'tester');
const w3 = a('w3', 'worker', 'o2', 'other');
const loner = a('w4', 'worker');
const rev = a('r1', 'reviewer', 'o1', 'reviewer');
const none = a('n1', 'none', 'o1', 'scribe');
const all = [orch, orch2, w1, w2, w3, loner, rev, none];

describe('routeRequest', () => {
  it('a worker that reports to an orchestrator goes to that orchestrator', () => {
    expect(routeRequest(w1, all)).toEqual({ to: 'orchestrator', orchestrator: orch });
  });
  it('everyone else goes to the user', () => {
    for (const sender of [orch, loner, rev, none, a('g', 'governor', 'o1')]) expect(routeRequest(sender, all)).toEqual({ to: 'user' });
  });
  it('a worker whose orchestrator is gone or not an orchestrator goes to the user', () => {
    expect(routeRequest(a('w9', 'worker', 'ghost'), all)).toEqual({ to: 'user' });
    expect(routeRequest(a('w9', 'worker', 'w2'), all)).toEqual({ to: 'user' });
  });
  it('a spawned worker goes to its parent, whatever the parent is (docs/autonomy-plan.md T3)', () => {
    const spawned = (parent: string, reportsTo: string | null = parent): RoutingAgent => ({ ...a('s1', 'worker', reportsTo, 'scout'), spawnedBy: parent });
    expect(routeRequest(spawned('w2'), all)).toEqual({ to: 'parent', parent: w2 }); // a plain worker as the parent
    expect(routeRequest(spawned('o1'), all)).toEqual({ to: 'parent', parent: orch }); // an orchestrator as the parent: still "parent"
    expect(routeRequest(spawned('r1'), all)).toEqual({ to: 'parent', parent: rev });
  });
  it('a spawned worker whose parent is gone falls back to the usual rules', () => {
    const orphan: RoutingAgent = { ...a('s1', 'worker', 'o1', 'scout'), spawnedBy: 'gone' };
    expect(routeRequest(orphan, all)).toEqual({ to: 'orchestrator', orchestrator: orch }); // reportsTo still names an orchestrator
    expect(routeRequest({ ...orphan, reportsTo: 'gone' }, all)).toEqual({ to: 'user' });
    expect(routeRequest({ ...orphan, spawnedBy: 's1', reportsTo: null }, all)).toEqual({ to: 'user' }); // never to itself
  });
});

describe('messageDenial', () => {
  type Policy = 'anyone' | 'team' | 'orchestrator';
  const ghost = a('w5', 'worker', 'gone', 'orphan');
  const people = [orch, orch2, w1, w2, w3, loner, rev, none, ghost];
  const by = (n: string) => people.find((p) => p.id === n)!;

  // sender -> recipient ids that are ALLOWED (everything else is denied), per policy
  const allowed: Record<Policy, Record<string, string[]>> = {
    anyone: Object.fromEntries(people.map((p) => [p.id, people.filter((q) => q.id !== p.id).map((q) => q.id)])),
    team: {
      o1: ['o2', 'w1', 'w2', 'r1', 'n1'], // its own team, other orchestrators, reviewers
      o2: ['o1', 'w3', 'r1'],
      w1: ['o1', 'w2', 'r1', 'n1'], // boss + siblings + reviewers
      w2: ['o1', 'w1', 'r1', 'n1'],
      w3: ['o2', 'r1'],
      w4: ['r1'],
      r1: people.filter((q) => q.id !== 'r1').map((q) => q.id), // reviewers message anyone
      n1: ['o1', 'w1', 'w2', 'r1'],
      w5: ['r1'],
    },
    orchestrator: {
      o1: ['w1', 'w2', 'r1', 'n1'],
      o2: ['w3'],
      w1: ['o1'],
      w2: ['o1'],
      w3: ['o2'],
      w4: [],
      r1: ['o1'],
      n1: ['o1'],
      w5: [],
    },
  };

  for (const policy of ['anyone', 'team', 'orchestrator'] as const) {
    describe(policy, () => {
      for (const sender of people) {
        for (const recipient of people) {
          if (sender.id === recipient.id) continue;
          const ok = allowed[policy][sender.id]!.includes(recipient.id);
          it(`${sender.id} (${sender.role}) -> ${recipient.id} (${recipient.role}): ${ok ? 'allowed' : 'denied'}`, () => {
            const res = messageDenial(by(sender.id), by(recipient.id), policy, people);
            if (ok) expect(res).toBeNull();
            else expect(res).toMatch(/^error: not allowed/);
          });
        }
      }
    });
  }

  it('nobody messages themselves, under any policy', () => {
    for (const policy of ['anyone', 'team', 'orchestrator'] as const) expect(messageDenial(orch, orch, policy, all)).toMatch(/yourself/);
  });
  it('an unlinked agent (or one whose orchestrator is gone) is told to ask the user to set Reports to', () => {
    for (const policy of ['team', 'orchestrator'] as const) {
      expect(messageDenial(loner, w1, policy, people)).toMatch(/Reports to/);
      expect(messageDenial(ghost, w1, policy, people)).toMatch(/Reports to/);
    }
  });
  it('a linked agent is not told to link itself', () => {
    expect(messageDenial(w1, w3, 'team', people)).not.toMatch(/Reports to/);
    expect(messageDenial(w1, w2, 'orchestrator', people)).toMatch(/only your orchestrator/);
  });
});

describe('findRecipient', () => {
  it('finds by id, then by case-insensitive name', () => {
    expect(findRecipient('w1', all)).toBe(w1);
    expect(findRecipient('  TESTER ', all)).toBe(w2);
  });
  it('errors for unknown or ambiguous names', () => {
    expect(findRecipient('nobody', all)).toMatch(/no agent/);
    expect(findRecipient('', all)).toMatch(/empty/);
    expect(findRecipient('twin', [a('1', 'worker', null, 'twin'), a('2', 'worker', null, 'Twin')])).toMatch(/several/);
  });
});
