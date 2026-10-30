import { describe, expect, it } from 'vitest';
import { findRecipient, messageDenial, routeRequest, type RoutingAgent } from './routing.js';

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
});

describe('messageDenial', () => {
  it('anyone may message their own orchestrator', () => {
    for (const s of [w1, rev, none]) expect(messageDenial(s, orch)).toBeNull();
  });
  it('an orchestrator may message anyone, a reviewer too', () => {
    for (const r of [w1, w3, loner, rev, orch2]) expect(messageDenial(orch, r)).toBeNull();
    for (const r of [w1, w3, loner, orch]) expect(messageDenial(rev, r)).toBeNull();
  });
  it('workers may message other workers only under the same orchestrator', () => {
    expect(messageDenial(w1, w2)).toBeNull();
    expect(messageDenial(w1, w3)).toMatch(/not allowed/);
    expect(messageDenial(loner, w1)).toMatch(/no orchestrator/);
  });
  it('workers may not message another orchestrator, a reviewer or a none agent', () => {
    expect(messageDenial(w1, orch2)).toMatch(/not allowed/);
    expect(messageDenial(w1, rev)).toMatch(/not allowed/);
    expect(messageDenial(w1, none)).toMatch(/not allowed/);
    expect(messageDenial(none, w1)).toMatch(/not allowed/);
  });
  it('nobody messages themselves', () => {
    expect(messageDenial(orch, orch)).toMatch(/yourself/);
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
