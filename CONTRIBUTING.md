# Contributing

Thanks for looking. Bug reports, small fixes and larger ideas are all welcome: open an issue first for anything that changes
behaviour, so we can agree on what the console should guarantee before code is written.

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first. It lists what the console guarantees and where each guarantee lives.

## Set up

Node 24 or newer, and Claude Code installed and signed in (`claude` must work in a terminal).

```bash
npm install
npm run setup
npm run dev
```

`npm run dev` serves the app on http://127.0.0.1:5173 with live reload (the server runs on 4318).

## Layout

TypeScript (strict), npm workspaces, ESM everywhere, tests with vitest.

| folder | what it is |
|---|---|
| `shared/` | types and event unions used by every package (consumed from `dist`: run `npm run build -w shared` after editing) |
| `server/` | Fastify, `@fastify/websocket`, `node:sqlite` (no native dependencies); `server/hooks/` are the hook scripts agents run |
| `console-mcp/` | the stdio MCP server that links each agent to the console |
| `web/` | React 18 and Vite |

## Before you open a pull request

```bash
npm run typecheck
npm test
npm run build
```

All three must pass. Run the server suite on its own when the machine is busy (`npm run test -w server`): a few tests have a
five-second time-out. `npm run check:live` drives a real small team through the API and checks the guarantees; it uses your
Claude plan, so run it for changes to how agents are launched, messaged or resumed.

## Rules the code follows

- **Guarantees are enforced by the server, not by prompts.** A behaviour the user relies on (a report is delivered, an
  interrupted turn resumes, a delivery waits for workers) must hold whatever the model does, and has a test. A prompt
  sentence explains a rule; it never is the rule.
- **No switches for behaviour.** A setting exists only when the user has a real choice to make (a model, a folder, a limit).
- **The mockup is the visual language** (`docs/mockups/main-screen.html`, tokens in `web/src/styles/tokens.css`). Amber is
  only for things that need the user.
- **Process safety.** Agents are started with `spawn(file, args)`: no shell. Every `CLAUDE*` and `ANTHROPIC*` variable is
  stripped from the child environment. The console never sets an API key.
- **Explicit model ids** such as `claude-haiku-5-5`, never aliases.
- **Bind every server to 127.0.0.1.** No secrets in the repository; agent tokens are generated at run time and kept outside
  the workspace folder. User-side routes that change something need the per-run UI secret.
- **Tests are required** for parser and state logic. Tests use the fake CLI (`server/test/fake-claude.mjs`) and recorded
  fixtures; only the live check talks to the real CLI.
- **Evidence over claims.** A cost claim needs a baseline run beside it, at least five runs, and a result in tokens.
  `docs/FINDINGS.md` records what the token research found, including what turned out wrong.
- Keep dependencies minimal. Every text file is LF.

## Reporting a problem

The most useful report says what you asked the orchestrator, what you expected, and what the Activity feed and the agent's
Timeline tab showed. Do not attach `data/console.db` as it is: it contains your agents' full transcripts.
