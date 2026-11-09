import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, type TestRuntime } from '../../test/helpers.js';

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});
const setup = () => {
  const rt = makeRuntime();
  runtimes.push(rt);
  return rt;
};

describe('orchestratorModel: the default model of a new orchestrator', () => {
  it('applies the setting when the request has no model; an explicit model wins; other roles and existing agents are untouched', () => {
    const rt = setup();
    const m = rt.manager;
    const before = m.createAgent({ name: 'old', role: 'orchestrator' });
    expect(before.config.model).toBe('claude-sonnet-5-5'); // the setting's default
    m.updateSettings({ orchestratorModel: 'claude-sonnet-5-5' });
    expect(m.createAgent({ name: 'new', role: 'orchestrator' }).config.model).toBe('claude-sonnet-5-5');
    m.updateSettings({ orchestratorModel: 'claude-opus-5-5' });
    expect(m.createAgent({ name: 'new2', role: 'orchestrator' }).config.model).toBe('claude-opus-5-5');
    expect(m.createAgent({ name: 'explicit', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.model).toBe('claude-haiku-5-5');
    expect(m.createAgent({ name: 'wk', role: 'worker' }).config.model).toBe('claude-sonnet-5-5');
    expect(m.getAgent(before.config.id).config.model).toBe('claude-sonnet-5-5');
    m.updateSettings({ orchestratorModel: 'claude-sonnet-5-5' });
    expect(m.getAgent(before.config.id).config.model).toBe('claude-sonnet-5-5');
  });
});

describe('advisorPrompt in the orchestrator prompt', () => {
  it('is added only with orchestratorAdvisor opus and advisorPrompt both on', () => {
    const rt = setup();
    const m = rt.manager;
    const id = m.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-sonnet-5-5' }).config.id;
    const prompt = (): string => (m as unknown as { fullPrompt(rt: unknown): string }).fullPrompt((m as unknown as { mustGet(id: string): unknown }).mustGet(id));
    const MARK = 'ask your advisor once';
    expect(prompt()).not.toContain(MARK);
    m.updateSettings({ advisorPrompt: true });
    expect(prompt()).not.toContain(MARK);
    m.updateSettings({ orchestratorAdvisor: 'opus' });
    expect(prompt()).toContain(MARK);
    m.updateSettings({ advisorPrompt: false });
    expect(prompt()).not.toContain(MARK);
  });
});
