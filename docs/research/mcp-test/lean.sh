# source me. LEAN_ENV and LEAN_ARGS = recommended lean launch config (terse MCP server by default)
LEAN_ENV=(CLAUDE_CODE_DISABLE_CLAUDE_MDS=1 CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS=1)
LEAN_SP="You are a concise agent. Use the provided MCP tools when asked."
LEAN_ARGS=(--strict-mcp-config --mcp-config "${MCP:-mcp-terse.json}" --tools "Read,Write,Edit,Bash,Glob,Grep,ToolSearch"
  --exclude-dynamic-system-prompt-sections --disable-slash-commands --system-prompt "$LEAN_SP" --setting-sources "" --permission-mode bypassPermissions)
