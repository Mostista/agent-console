import { describe, expect, it } from 'vitest';
import type { AgentConfig } from '@console/shared';
import { launchSignature } from '../agent/manager.js';
import { parseUpdateSettings } from '../validate.js';
import { POLICY_NOTE, PROTOCOL_NOTE, composePrompt } from './protocol.js';

describe('messagePolicy setting', () => {
  it('accepts the three values and nothing else', () => {
    for (const v of ['anyone', 'team', 'orchestrator'] as const) expect(parseUpdateSettings({ messagePolicy: v })).toEqual({ messagePolicy: v });
    expect(() => parseUpdateSettings({ messagePolicy: 'everyone' })).toThrow(/messagePolicy must be one of/);
    expect(() => parseUpdateSettings({ messagePolicy: 1 })).toThrow(/messagePolicy must be one of/);
  });
});

describe('protocol prompt by policy', () => {
  it('differs per policy, so the launch signature changes and agents restart at the next turn boundary', () => {
    const cfg = { model: 'claude-haiku-5-5', effort: 'medium', fallbackModel: null, fastMode: false, mode: 'lean', cwd: null } as unknown as AgentConfig;
    const sigs = (['anyone', 'team', 'orchestrator'] as const).map((p) => launchSignature(cfg, 'bypassPermissions', composePrompt('', null, p)));
    expect(new Set(sigs).size).toBe(3);
  });
  it('defaults to anyone, keeps the shared note and stays short', () => {
    expect(composePrompt('', null)).toBe(`${PROTOCOL_NOTE} ${POLICY_NOTE.anyone}`);
    for (const p of Object.values(POLICY_NOTE)) expect(`${PROTOCOL_NOTE} ${p}`.split(/\s+/).length).toBeLessThan(90);
  });
});
