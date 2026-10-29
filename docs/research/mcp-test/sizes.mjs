import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
for (const v of ["verbose", "terse", "single"]) {
  const c = new Client({ name: "x", version: "1" });
  await c.connect(new StdioClientTransport({ command: "node", args: ["server.mjs"], env: { ...process.env, MCP_VARIANT: v } }));
  const r = await c.listTools();
  console.log(v, "tools=" + r.tools.length, "json_chars=" + JSON.stringify(r.tools).length);
  await c.close();
}
