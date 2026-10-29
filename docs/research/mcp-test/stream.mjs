// PART 2.3/2.4 driver: one long-lived `claude -p --input-format stream-json` process fed several user messages.
// node stream.mjs  -> raw/STREAM.jsonl (every stdout line, verbatim) and raw/STREAM.timeline.jsonl (our sends + receive times)
import { spawn } from "node:child_process";
import fs from "node:fs";
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC|AI_AGENT|BAGGAGE)/i.test(k)));
Object.assign(env, { CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: "1" });
const args = ["-p", "--model", "haiku", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--replay-user-messages",
  "--strict-mcp-config", "--mcp-config", "mcp-terse.json", "--tools", "Read,Write,Edit,Bash,Glob,Grep,ToolSearch",
  "--exclude-dynamic-system-prompt-sections", "--system-prompt", "You are a concise agent.", "--setting-sources", "", "--permission-mode", "bypassPermissions"];
const out = fs.createWriteStream("raw/STREAM.jsonl"), tl = fs.createWriteStream("raw/STREAM.timeline.jsonl");
const t0 = Date.now(), log = (o) => tl.write(JSON.stringify({ ms: Date.now() - t0, ...o }) + "\n");
const p = spawn(process.env.CLAUDE_BIN_PATH2 || "claude", args, { env, stdio: ["pipe", "pipe", "pipe"] });
let buf = "", results = 0; const waiters = [];
p.stdout.on("data", (d) => {
  out.write(d); buf += d; let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.type === "system" && e.subtype === "commands_changed") continue;
    log({ recv: e.type + (e.subtype ? "/" + e.subtype : "") + (e.isReplay ? " (replay)" : "") });
    if (e.type === "result") { results++; waiters.splice(0).forEach((w) => w()); }
  }
});
p.stderr.on("data", (d) => fs.appendFileSync("raw/STREAM.err", d));
const send = (text) => { const m = { type: "user", message: { role: "user", content: text } }; log({ send: m }); p.stdin.write(JSON.stringify(m) + "\n"); };
const resultsReached = (n) => new Promise((res) => { const chk = () => (results >= n ? res() : waiters.push(chk)); chk(); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timeout = setTimeout(() => { log({ note: "TIMEOUT kill" }); p.kill(); }, 150000);
send("Remember the secret word PINEAPPLE. Reply with just OK.");
await resultsReached(1);
send("What was the secret word? One word answer.");
await resultsReached(2);
// two messages back-to-back: the second is sent while the first turn is still running
send("Count from 1 to 5, separated by spaces.");
await sleep(300);
send("Now say the word DONE.");
await resultsReached(4).catch(() => {}); 
await Promise.race([resultsReached(4), sleep(25000)]);
await sleep(1500);
const before = results;
send("/compact keep only the goal");
await Promise.race([resultsReached(before + 1), sleep(40000)]);
await sleep(1500);
send("What was the secret word? One word answer.");
await Promise.race([resultsReached(results + 1), sleep(20000)]);
await sleep(1000);
log({ note: "closing stdin", results });
p.stdin.end();
p.on("exit", (c) => { log({ exit: c }); clearTimeout(timeout); });
