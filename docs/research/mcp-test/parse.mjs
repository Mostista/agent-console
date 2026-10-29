// node parse.mjs raw/*.jsonl  -> table of input-side usage per run
// FIRST_* = usage of the first main-loop assistant event (parent_tool_use_id == null)
// LAST_*  = usage of the last main-loop assistant event; RES_* = result.usage (summed over all API calls of the run)
import fs from "node:fs";
const sum = (x) => (x.input_tokens || 0) + (x.cache_creation_input_tokens || 0) + (x.cache_read_input_tokens || 0);
const rows = [];
for (const f of process.argv.slice(2)) {
  const evs = fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const init = evs.find((e) => e.type === "system" && e.subtype === "init");
  const res = evs.filter((e) => e.type === "result").pop();
  const main = evs.filter((e) => e.type === "assistant" && !e.parent_tool_use_id);
  const a1 = main[0]?.message?.usage || {}, aN = main[main.length - 1]?.message?.usage || {};
  const u = res?.usage || {};
  rows.push({
    run: f.replace(/^raw\//, "").replace(/\.jsonl$/, ""),
    tools: init?.tools?.length, model: (init?.model || "").replace("claude-", ""),
    f_in: a1.input_tokens, f_cc: a1.cache_creation_input_tokens, f_cr: a1.cache_read_input_tokens, F_SUM: sum(a1),
    l_SUM: sum(aN),
    r_in: u.input_tokens, r_cc: u.cache_creation_input_tokens, r_cr: u.cache_read_input_tokens, R_SUM: sum(u),
    out: u.output_tokens, turns: res?.num_turns, cost: res?.total_cost_usd, err: res?.is_error ? "ERR" : "",
  });
}
console.table(rows);
if (process.env.JSON) fs.writeFileSync(process.env.JSON, JSON.stringify(rows, null, 1));
