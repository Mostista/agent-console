# agent console: rules for builder agents

Local web app (127.0.0.1 only) that runs a team of Claude agents as real `claude` CLI processes on the user's Max plan.
Read `docs/BUILD-PLAN.md` first (architecture in section 2). Build only the phase you were given.

## Stack and layout

TypeScript (strict) npm-workspaces monorepo, Node 24, ESM everywhere, tests with vitest.

- `shared/` types and event unions used by all packages (consumed from `dist`, so rebuild after editing: `npm run build -w shared`)
- `server/` Fastify + `@fastify/websocket` + `node:sqlite` (no native deps), port 4318
- `console-mcp/` stdio MCP server (`@modelcontextprotocol/sdk`), the agents' link to the dashboard
- `web/` React 18 + Vite, port 5173, proxies `/api` and `/ws` to 4318
- `assets/sprites.json` + `web/public/sprites/` Kenney Tiny Dungeon (CC0); `data/` holds the SQLite file (git-ignored)

## Commands

- `npm run dev` server (tsx watch) + web (vite) + shared watch
- `npm run typecheck`, `npm test`, `npm run build`: all must pass before you finish
- Single package: `npm run test -w server`

## Rules

- **The mockup is the visual spec** (`docs/mockups/main-screen.html`). Match it, using the tokens in `web/src/styles/tokens.css`. If something isn't covered, log it in `docs/DESIGN-QUESTIONS.md` and use the closest mockup pattern. Don't invent UI.
- **Process safety.** Spawn `claude.exe` directly with `spawn(file, args)`: no shell, no `shell: true` (a shell drops empty-string args like `--setting-sources ""`). Strip every `CLAUDE*` and `ANTHROPIC*` variable from the child env, then add only the lean-mode vars the plan lists. Never set an API key. Never use `--bare`.
- **Explicit model ids** such as `claude-haiku-5-5`, never aliases (`haiku` resolves to 4.5). The `[claude-code:unrecognized_model]` stderr line for Haiku 5.5 is harmless: ignore it.
- **Live CLI tests** use `claude-haiku-5-5` and trivial prompts, about 20 runs max per phase. Everything else is tested against recorded fixtures.
- **Bind every server to 127.0.0.1**, never 0.0.0.0. No secrets in the repo; agent tokens are generated at runtime. Agent tokens are written only to `data/agents/<id>/mcp.json` (outside the shared workspace dir). User-side routes need the per-run UI secret (`GET /api/session`, sent as `x-console-secret`); an agent's console token never works there.
- **Tests are required** for parser and state logic (event parsing, dedupe by `message.id`, context and token accounting, handoff, inbox). Prefer pure functions that are easy to test.
- Event shapes live in `shared/src/cli-events.ts` and follow `docs/research/mcp-overhead.md`. Don't guess shapes; check the research or capture a real run.
- Don't edit `docs/research/` or `docs/BUILD-PLAN.md` unless told to. Keep dependencies minimal.
