import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { PROTOCOL_NOTE } from './protocol.js';

/** Plain agents (CONSOLE_PLAIN_AGENTS=1, eval control condition): a bare claude process, no console at all. */

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup(plainAgents: boolean) {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime({ plainAgents });
  runtimes.push(rt);
  const id = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  return { rt, id };
}

const argsOf = (rt: TestRuntime, id: string) => rt.manager.inspect(id).launch!.args;
const stateOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status.state;
const turnEnded = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 100).items.some((i) => i.kind === 'turn_end');

describe('plain agents', () => {
  it('start with no MCP config, no protocol note, no console tools; lean flags and model are unchanged', async () => {
    const { rt, id } = setup(true);
    rt.manager.sendMessage(id, 'hi');
    await until(() => stateOf(rt, id) === 'waiting');
    const args = argsOf(rt, id);
    expect(args).toContain('--strict-mcp-config'); // so nothing else is picked up either
    expect(args).not.toContain('--mcp-config');
    expect(args).not.toContain('--allowedTools');
    expect(args).not.toContain('--permission-prompt-tool');
    expect(args.join(' ')).not.toContain(PROTOCOL_NOTE.slice(0, 40));
    expect(args).toContain('--tools');
    expect(args[args.indexOf('--model') + 1]).toBe('claude-haiku-5-5');
    expect(fs.existsSync(path.join(rt.dataDir, 'agents', id, 'mcp.json'))).toBe(false);
  });

  it('control: without the flag the same agent gets the console server and the note', async () => {
    const { rt, id } = setup(false);
    rt.manager.sendMessage(id, 'hi');
    await until(() => stateOf(rt, id) === 'waiting');
    const args = argsOf(rt, id);
    expect(args).toContain('--mcp-config');
    expect(args[args.indexOf('--append-system-prompt') + 1]).toContain(PROTOCOL_NOTE);
  });

  it('a turn that ends with a question makes no inbox card', async () => {
    const { rt, id } = setup(true);
    rt.manager.sendMessage(id, 'ask');
    await until(() => stateOf(rt, id) === 'waiting' && turnEnded(rt, id));
    await new Promise((r) => setTimeout(r, 150));
    expect(rt.store.listInboxItems({ agentId: id })).toEqual([]);
  });

  it('control: without the flag the same question makes a chat card', async () => {
    const { rt, id } = setup(false);
    rt.manager.sendMessage(id, 'ask');
    await until(() => rt.store.listInboxItems({ agentId: id }).length === 1);
  });
});
