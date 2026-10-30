import { describe, expect, it } from 'vitest';
import type { AgentConfig } from '@console/shared';
import { launchSignature } from '../agent/manager.js';
import { parseUpdateSettings } from '../validate.js';
import { PROTOCOL_NOTE, composePrompt } from './protocol.js';

describe('messagePolicy setting', () => {
  it('accepts the three values and nothing else', () => {
    for (const v of ['anyone', 'team', 'orchestrator'] as const) expect(parseUpdateSettings({ messagePolicy: v })).toEqual({ messagePolicy: v });
    expect(() => parseUpdateSettings({ messagePolicy: 'everyone' })).toThrow(/messagePolicy must be one of/);
    expect(() => parseUpdateSettings({ messagePolicy: 1 })).toThrow(/messagePolicy must be one of/);
  });
});

describe('protocol prompt is policy-neutral', () => {
  it('has no policy parameter, so the launch signature cannot depend on the policy', () => {
    const cfg = { model: 'claude-haiku-5-5', effort: 'medium', fallbackModel: null, fastMode: false, mode: 'lean', cwd: null } as unknown as AgentConfig;
    const before = launchSignature(cfg, 'bypassPermissions', composePrompt('', null));
    expect(composePrompt('', null)).toContain(PROTOCOL_NOTE);
    expect(PROTOCOL_NOTE).not.toMatch(/only it or fellow workers/);
    expect(launchSignature(cfg, 'bypassPermissions', composePrompt('', null))).toBe(before);
  });
});
