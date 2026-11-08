import { describe, expect, it } from 'vitest';
import { CURRENT_MODELS, MODELS, OLDER_MODELS, findModel, supportsFastMode } from './models.js';
import { EFFORT_OPTIONS, PICKER_ROLES, effortLabel, roleName } from './roles.js';

describe('MODELS', () => {
  it('has unique explicit ids and the current family first', () => {
    const ids = MODELS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^claude-[a-z0-9-]+$/);
    expect(CURRENT_MODELS.map((m) => m.id)).toEqual(['claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
    expect(CURRENT_MODELS.length + OLDER_MODELS.length).toBe(MODELS.length);
  });

  it('derives cache prices from the docs multipliers', () => {
    expect(findModel('claude-opus-5-5')?.price).toEqual({ input: 4, output: 20, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2 });
    expect(findModel('claude-haiku-5-5')?.price).toEqual({ input: 0.1, output: 0.5, cacheWrite5m: 0.125, cacheWrite1h: 0.2, cacheRead: 0.01 });
    expect(findModel('claude-haiku-5-5')?.longContext?.price.input).toBe(0.5);
    expect(findModel('claude-haiku-5-5')?.contextWindow).toBe(1_000_000);
  });

  it('marks fast mode on Opus 5.5, 5 and 4.8 only', () => {
    expect(MODELS.filter((m) => m.supportsFastMode).map((m) => m.id)).toEqual(['claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8']);
    expect(supportsFastMode('claude-opus-5-5')).toBe(true);
    expect(supportsFastMode('claude-sonnet-5-5')).toBe(false);
    expect(supportsFastMode('claude-custom-x')).toBe(false);
  });
});

describe('roles and effort', () => {
  it('offers four roles and never the governor', () => {
    expect([...PICKER_ROLES]).toEqual(['orchestrator', 'worker', 'reviewer', 'none']);
  });

  it('shows the custom name for role none', () => {
    expect(roleName({ role: 'none', customRole: 'Scribe' })).toBe('Scribe');
    expect(roleName({ role: 'none', customRole: '  ' })).toBe('No role');
    expect(roleName({ role: 'reviewer', customRole: null })).toBe('Reviewer');
  });

  it('has five effort levels, hints only on the top two', () => {
    expect(EFFORT_OPTIONS.map((o) => o.id)).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(EFFORT_OPTIONS.find((o) => o.id === 'xhigh')?.label).toBe('extra high');
    expect(EFFORT_OPTIONS.filter((o) => o.hint).map((o) => o.id)).toEqual(['xhigh', 'max']);
  });

  it('labels a missing effort as the default (medium)', () => {
    expect(effortLabel(null)).toBe('default (medium)');
    expect(effortLabel('xhigh')).toBe('extra high');
  });
});
