#!/usr/bin/env bash
# PART 1 matrix. Needs a working `claude` login. Each config is run twice (x1, x2). ~24 haiku runs of a trivial prompt.
# run.sh strips every CLAUDE*/ANTHROPIC* env var. Afterwards: node parse.mjs raw/*.jsonl
cd "$(dirname "$0")"
MIN="Read,Write,Edit,Bash,Glob,Grep"
SP="You are a concise agent. Use the console tool for suggestions, milestones, messages and notes."
LEAN_ENV=(CLAUDE_CODE_DISABLE_CLAUDE_MDS=1 CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS=1)
for n in 1 2; do
  ./run.sh A$n --
  ./run.sh B$n -- --strict-mcp-config --mcp-config mcp-none.json
  ./run.sh C$n -- --strict-mcp-config --mcp-config mcp-verbose.json
  ./run.sh D$n -- --strict-mcp-config --mcp-config mcp-terse.json
  ./run.sh E$n -- --strict-mcp-config --mcp-config mcp-single.json
  ./run.sh F$n -- --strict-mcp-config --mcp-config mcp-single.json --tools "$MIN,ToolSearch"
  ./run.sh F0$n -- --strict-mcp-config --mcp-config mcp-single.json --tools ""
  ./run.sh G$n -- --strict-mcp-config --mcp-config mcp-single.json --tools "$MIN,ToolSearch" --system-prompt "$SP"
  ./run.sh H$n -- --strict-mcp-config --mcp-config mcp-single.json --tools "$MIN,ToolSearch" --system-prompt "$SP" --setting-sources ""
  ./run.sh I$n "${LEAN_ENV[@]}" -- --strict-mcp-config --mcp-config mcp-single.json --tools "$MIN,ToolSearch" --exclude-dynamic-system-prompt-sections --disable-slash-commands
  ./run.sh J$n "${LEAN_ENV[@]}" -- --strict-mcp-config --mcp-config mcp-single.json --tools "$MIN,ToolSearch" --exclude-dynamic-system-prompt-sections --disable-slash-commands --system-prompt "$SP" --setting-sources ""
  ./run.sh TSoff$n ENABLE_TOOL_SEARCH=false -- --strict-mcp-config --mcp-config mcp-terse.json
done
node parse.mjs raw/[A-J]*.jsonl raw/TSoff*.jsonl

# --- attribution of the I flags (one run each; the summed token count does not depend on cache state) ---
MINT="$MIN,ToolSearch"
./run.sh Ia1 -- --strict-mcp-config --mcp-config mcp-single.json --tools "$MINT" --disable-slash-commands
./run.sh Ib1 "${LEAN_ENV[@]}" -- --strict-mcp-config --mcp-config mcp-single.json --tools "$MINT"
./run.sh Ic1 -- --strict-mcp-config --mcp-config mcp-single.json --tools "$MINT" --exclude-dynamic-system-prompt-sections
# Lean config + verbose server with tool search disabled (cost of eagerly loading 6 verbose tool schemas)
./run.sh Lv_TSoff1 ENABLE_TOOL_SEARCH=false -- --strict-mcp-config --mcp-config mcp-verbose.json --tools "$MIN"
node parse.mjs raw/Ia1.jsonl raw/Ib1.jsonl raw/Ic1.jsonl raw/Lv_TSoff1.jsonl
./run.sh Ib_mem1 CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 -- --strict-mcp-config --mcp-config mcp-single.json --tools "$MINT"
node parse.mjs raw/Ib_mem1.jsonl
