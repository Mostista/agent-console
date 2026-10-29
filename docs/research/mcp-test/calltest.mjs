import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
const cases = { terse: ["set_milestones", { milestones: ["a", "b"] }], verbose: ["set_milestones", { milestones: ["a", "b"] }], single: ["console", { action: "milestones", items: ["a", "b"] }] };
for (const [v, [n, a]] of Object.entries(cases)) {
  const c = new Client({ name: "x", version: "1" });
  await c.connect(new StdioClientTransport({ command: "node", args: ["server.mjs"], env: { ...process.env, MCP_VARIANT: v, MCP_CALL_LOG: "raw/calls.log" } }));
  console.log(v, JSON.stringify(await c.callTool({ name: n, arguments: a })));
  await c.close();
}
