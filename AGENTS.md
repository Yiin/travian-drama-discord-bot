# Agent Instructions

This project uses **bd** (beads) for issue tracking. Run `bd prime` for full workflow context.

> **Architecture in one line:** Issues live in a local Dolt database
> (`.beads/dolt/`); cross-machine sync uses `bd dolt push/pull` (a
> git-compatible protocol), stored under `refs/dolt/data` on your git
> remote — separate from `refs/heads/*` where your code lives.
> `.beads/issues.jsonl` is a passive export, not the wire protocol.
>
> See [SYNC_CONCEPTS.md](https://github.com/gastownhall/beads/blob/main/docs/SYNC_CONCEPTS.md)
> for the one-screen overview and anti-patterns (don't treat JSONL as the
> source of truth; don't `bd import` during normal operation; don't
> reach for third-party Dolt hosting before trying the default).

## Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work atomically
bd close <id>         # Complete work
bd dolt push          # Push beads data to remote
```

<!-- BEGIN PROJECT GUIDE: mirrors CLAUDE.md, keep in sync -->

## Commands

```bash
npm run dev          # Run bot in development mode (ts-node)
npm run build        # Compile TypeScript to dist/
npm start            # Run compiled bot (production)
npm run migrate      # Run src/migrate-map-data.ts (one-off map data migration)
npm run web:dev      # Web dashboard with a fake Discord client and seeded data, no token
npm run web:install  # Install the web app's own packages (web/, npm)
npm run web:build    # Build the web app into web/dist (the bot serves it)
npm run web:test     # Type-check and test the web app
npm run web:e2e      # Build web/ and run Playwright smoke + coverage suite against web:dev
npm run web:help     # Regenerate web/src/generated/help.json after changing a command
npm test             # Run all vitest tests
npx vitest run path/to/file.test.ts   # Run a single test file
```

This project uses **npm** (not bun) — there is a `package-lock.json` and the Dockerfile relies on `npm ci`. Do not introduce a `bun.lockb`.

## Architecture

Discord bot for Travian: Legends defense, scout, and resource-push coordination using discord.js v14. Two command surfaces dispatch into the same actions layer.

### Two command surfaces, one actions layer

The bot accepts the same operations through two input paths. Both converge on `src/actions/` so business logic lives in one place. There are no text (`!`) commands; the bot does not read message content.

1. **Slash commands** (`src/commands/*.ts`) — the bot registers them globally on `ClientReady` (`registerCommands()` in `src/actions/messages.ts`), so every server that adds the bot gets them with no manual step. Each exports a `Command` (`src/types.ts`: `data` + `execute` + optional `autocomplete`, plus `topic` and `summary` for `/help`). Aggregated in `src/commands/index.ts` via `registerCommand()`. Dispatched from `Events.InteractionCreate` in `src/index.ts`. Commands are grouped by feature with subcommands: `/stack request|sent|edit|remove|move|list`, `/def request|sent|close`, `/push request|sent|edit|close|delete|contributor …|stats …`, `/scout request`, `/account link|unlink|rename|reminder`, `/sitter set|del`, `/lookup`, `/stats leaderboard|me|user|player|village|stacks|players|add|reset`, `/undo`, `/help`, `/setup server|channel|timezone|scoutrole|show|panel|confed add|remove`, `/reminder add|list|delete`, `/permissions add|remove|show`. Build every command with `guildCommand()` from `src/commands/shared.ts` (sets guild-only contexts). Admin-only top-level commands (`/setup`, `/reminder`) carry `setDefaultMemberPermissions(ManageGuild)`; admin subcommands inside mixed groups use `requireAdmin()` at runtime. `/permissions` has no default member permission so a bot owner without Administrator still sees it; its changes are gated in the action. Option names: `note` for free text, `for` when crediting another member, `limit` for a troop cap. Options that pick a request use autocomplete (`stackRequestChoices()`, labels from `src/utils/choices.ts`).
2. **Button + modal interactions** (`src/services/button-handlers/`) — interactive embeds (defense "SEND", scout "going/done", push, stack edit). `src/index.ts` switches on `customId` / prefix to dispatch to handlers. Modal IDs and button ID prefixes are exported as constants from `button-handlers/index.ts`; reuse them rather than hardcoding strings.

Action functions in `src/actions/*.action.ts` (e.g. `executeDefAction`, `executeSentAction`, `executePushRequestAction`) take an `ActionContext` (`{ guildId, scope, config, client, userId, roleIds, isAdministrator }`, always built with `buildActionContext()` or `resolveActionContext()` from `src/actions/context.ts`) plus a typed input, validate, mutate persisted state, update embed messages, record history, and return a discriminated `{ success: true, ... } | { success: false, error }`. When adding a new operation, put the logic here and call it from whichever surfaces should expose it — do not duplicate logic into a command file.

`src/actions/validation.ts` and `src/actions/push-validation.ts` hold the shared pre-flight checks (config present, target resolvable, account linked, coords parseable). Use them; don't re-implement.

### Permissions

`src/actions/permissions.ts` is the only permission logic. Each guild has two role lists in its guild config (`permissions: { request, manage }`):

- `request`: create stack, def-call, push and scout requests. Empty list: everyone.
- `manage`: edit, remove, move, close or delete any request, edit other people's contributions, undo other people's actions. Empty list: admins only.

Administrator or a bot owner (`src/config/owners.ts`) passes both. The requester can always edit and close their own request; anyone can report sent troops or resources and undo their own actions. Actions call `checkPermission(context, "request" | "manage", requesterId?)` or `checkUndoPermission()` and return the error text it gives. Buttons that open a modal run the same check first so nobody fills a form they cannot submit. Only Administrator or a bot owner may change the lists (`executePermissionChangeAction`, used by `/permissions` and the setup panel); Manage Channels is not enough. `isAdmin()` (which accepts Manage Channels) still gates `/setup`, `/reminder` and the stats admin commands. Permission changes are not undoable.

### Confeds

One Discord server can host several confederations. `src/config/scope.ts` is the model:

- A `Scope` is `{ guildId, confedId? }`. A guild with no confeds has one scope, the main confed, `{ guildId }`.
- An admin binds more confeds to Discord categories (`/setup confed add`). Every channel in that category, and every thread in those channels, belongs to that confed. All other channels belong to the main confed.
- `resolveScope(interaction)` picks the scope from the channel the interaction came from. Slash commands use `requireScope()`; buttons and modals call `resolveScope()` or `validateDefenseConfig(await resolveScope(interaction))`. There is no confed option on commands.
- Per scope: stack, def-call, push and scout requests (each with its own `#id` counter), undo history, defense stats and push stats. Guild-wide: server key, timezone, linked accounts, sitters, reminders and permissions.
- `getScopeConfig(scope)` returns the guild config with that confed's four channels and scout role. A confed never inherits the main confed's channels. The main confed keeps its settings at the top of `GuildConfig`; other confeds live in `GuildConfig.confeds`.
- Stores key their data by `scopeKey(scope)`: the plain guild ID for the main confed (so data written before confeds existed needs no migration), `guildId:confedId` for the others.
- `applyChannel()` refuses a confed channel outside its category and a main channel inside a confed category, so a channel's category always tells which confed it serves. Confed panels carry the confed ID in their custom IDs (`setup_channel:defense:c2`).

### Persisted state

Everything lives in `data/` (mounted as a Docker volume in `docker-compose.yml`). The stores are moving from JSON files into one SQLite file, `data/drama.sqlite`, through `node:sqlite` (design: `docs/web-dashboard/design.md`, "Storage: SQLite migration"). `sql.js` is only used as an in-memory parser for Travian's `map.sql`.

- `src/db/index.ts`: `db()`, `docStore<T>(table, keyColumn)` (one JSON document per key) and `transaction(fn)`. Every write emits `{ table, key }` on the change bus in `src/db/changes.ts`.
- `src/db/migrate.ts`: `runMigrations()` runs on start before login. It applies schema migrations (`src/db/schema.ts`) and imports any legacy JSON file it finds in `data/`: back up to `data/backups/pre-sqlite-<time>/`, import, verify by export, then move the file into the backup. A parse error or mismatch stops the bot with every file in place.
- `src/db/legacy-json.ts`: `LEGACY_STORES`, the stores already on SQLite. Add a store here in the same change that converts it; a JSON store not listed here keeps its file.
- Rollback: `node dist/db/export-json.js` writes every converted store back to its JSON file.
- Tests that need old-format data call `seedLegacyJson()` from `src/__tests__/helpers/legacy-data.ts`.

Stores:

- `guild_config` table (was `data/guilds.json`) — per-guild config (channels, scout role, server key, timezone, permission role lists, confeds) via `src/config/guild-config.ts`
- `data/defense-requests.json` — stack queue (`/stack`) requests + per-user troop credits (`src/services/defense-requests.ts`)
- `data/def-calls.json` — defense calls (`/def`), one thread each (`src/services/def-calls.ts`)
- `data/push-requests.json` — active resource-push requests + per-account contributions (`src/services/push-requests.ts`)

Stack, def-call and push requests carry a **stable `id`** from a per-scope `nextId` counter. Every lookup, customId, thread name, action-history entry and user-facing `#41` uses that id; queue position is array order and is shown separately. Records written before ids existed are migrated on first load (`migrateIds()` in each service), which also expires the old undo history via `src/services/history-expiry.ts`.
- `data/action-history.json` — last 50 actions, used by `/undo` (`src/services/action-history.ts`). Every mutating action records an entry so it can be reversed.
- `player_accounts` table (was `data/player-accounts.json`) — Discord user ↔ in-game account mapping (`src/services/player-accounts.ts`)
- `data/stats.json`, `data/population-history.json` — leaderboard / population tracking
- `data/maps/*.db` — SQLite (sql.js) snapshots of Travian map data, one per server

### Map data

`src/services/map-data.ts` downloads `map.sql` from `https://{serverKey}.travian.com/map.sql`, parses INSERT statements into a sql.js DB, and exposes `getVillageAt(serverKey, x, y)` returning village info including `targetMapId` (used to build rally-point links). `src/services/map-scheduler.ts` re-runs this daily for every configured server. `/setup server` triggers an initial download.

### Live panels (Components V2)

Every live message is a Components V2 container (`ContainerBuilder`, `flags: MessageFlags.IsComponentsV2`), never an embed:

- **Stack panel** (`src/services/defense-message.ts`, `buildStackPanel`): one per guild in the stack channel. One `SectionBuilder` per request (text + a `Send` link button), capped at `MAX_STACK_SECTIONS`; the rest render as plain lines so the message stays under Discord's 40-component limit. `updateGlobalMessage()` re-renders it after every change.
- **Def-call card** (`src/services/def-calls-message.ts`, `buildDefCallCard`): one per thread. States: open (gold), fulfilled (green), landed (grey), closed (grey, no buttons). `updateDefCallCard()` edits it in place. The hub message in the def-calls channel (`refreshHubChannel`) shows the open-call count and the Request button.
- **Push card** (`src/services/push-message.ts`, `buildPushCard`, `updatePushCard`): same shape as the def-call card, top `MAX_INLINE_SENDERS` contributors inline.
- **Scout card** (`src/services/scout-message.ts`, `buildScoutCard`): one per scout request, state in `data/scout-requests.json` (`src/services/scout-requests.ts`), never parsed back from the rendered message. `Send scouts` answers privately (`src/services/scout-send-menu.ts`) with links that open the send form from one of the user's villages with that tribe's scout filled in; `getRallyPointLink()` holds the URL rules.

`src/services/panel.ts` (`upsertPanel`) is the only way to post or refresh a channel-level panel: it edits the stored message while it is still the last message in the channel, and otherwise deletes it and posts a fresh one so the panel stays at the bottom. Thread cards are edited in place; a fresh card is posted only when the old one is gone. Audit lines and thread notes go out with `MessageFlags.SuppressNotifications`.

**Closing** a def-call or push archives the thread (`thread.setArchived(true)`) and keeps the data; undo reopens it. `/push delete` (manager) is the only hard delete and is not undoable. `src/services/landing-scheduler.ts` flips a def-call card to "Landed" at its landing time with no message and no ping; it is loaded at `ClientReady` and updated on every def-call create, close, and undo.

**Report modals** (stack, def-call, push) share one shape: an amount field whose Label description shows the current progress, plus an optional `Sent by` user select for crediting someone else.

### Onboarding

`src/services/setup-panel.ts` is the setup surface. On `Events.GuildCreate` the bot posts the welcome panel (a Components V2 container with a `Set server` modal button, four `ChannelSelectMenu` pickers, a `RoleSelectMenu` for the scout role, a `Set timezone` modal button, two multi-select `RoleSelectMenu`s for the `request` and `manage` permissions, and a ✅/⬜ footer) to the system channel, or the first text channel it can write to. `/setup panel` opens the same panel ephemerally; `/setup show` prints the same checklist as text, plus the permission lists. Every picker saves at once and re-renders the panel with `update()`. `Finish setup` (enabled once the server and one channel are set) posts the empty stack panel (`updateGlobalMessage`), the def-call hub (`refreshHubChannel`), and a one-line hint in empty push and scout channels, then swaps the panel for a "Setup complete" view. Server, channel and timezone changes go through `src/actions/setup.action.ts` so slash command and panel say the same thing.

Errors that have a fix carry the fix as a button: `failReply()` / `failEdit()` in `src/actions/messages.ts` add `Link account` (opens the account-link modal; the confirmation then names the command to retry) to the not-linked error, and `Open setup` (admins) or `Ping an admin` (throttled to one per guild per 10 minutes) to the not-set-up error. Use them instead of `{ content: result.error }`.

### Web dashboard (`src/web/`)

The bot process also runs a Hono web server (design: `docs/web-dashboard/design.md`). `startWebServer()` in `src/web/server.ts` listens on `PORT` (default 3000) and answers 503 until the Discord client is ready. It needs no env var to start; sign-in needs `DISCORD_CLIENT_SECRET` (and `WEB_BASE_URL`, `DISCORD_CLIENT_ID` when they differ from the request origin and the bot's app ID).

- `src/web/app.ts` (`createWebApp`) wires middleware and mounts the route modules. Add API routes in `src/web/routes/<area>.ts`, never in `app.ts`: `scoped` routes sit under `/api/g/:guildId/:confed` (`c.var.ctx` is the `ActionContext`), `guild` routes under `/api/g/:guildId` (`c.var.member`). Chain route definitions so their types reach `AppType`.
- Sign-in: Discord OAuth with the `identify` scope (`src/web/auth.ts`); sessions in the `web_sessions` table (`src/web/session.ts`). Members, roles and confed visibility come from the bot client through `MemberDirectory` (`src/web/directory.ts`), so the web context (`src/web/context.ts`) gets the same permission answers as Discord.
- Every mutation must carry this site's `Origin`. Mutations return `actionEnvelope()` from `src/web/result.ts`.
- Live updates: `EventHub` (`src/web/events.ts`) maps change-bus events to query keys and sends them over SSE at `/api/events?guild=`.
- `npm run web:dev` runs the app with a fake Discord client, `FakeMemberDirectory` and seeded data in `.web-dev/` (`src/web/dev-fixtures.ts`). Sign in with `POST /auth/dev-login { userId }`. Tests use the same fixtures.

### Web app (`web/`)

A separate npm package: Vite, React 19, TanStack Router (file routes in `web/src/routes/`), TanStack Query, Tailwind v4. `vite build` writes `web/src/routeTree.gen.ts`; commit it. For local work run `npm run web:dev` with `WEB_BASE_URL=http://localhost:5173` and `npx vite` in `web/` (Vite proxies `/api` and `/auth`); without that origin every mutation gets 403.

- `web/src/lib/api.ts`: the typed `rpc` client (`hc<AppType>`), and `apiGet` / `apiSend` for routes that are not typed yet.
- `web/src/lib/queries.ts`: query keys match the SSE keys, so `useLiveEvents` (`lib/live.ts`) refetches them.
- `web/src/lib/actions.tsx`: `useAction()` runs a mutation and shows the result as a toast, with Undo or the error's fix button. Use it for every mutation.
- `web/src/lib/format.ts` ports `src/utils/format.ts`; `DiscordText` renders the actions' own Discord markdown. Never write new UI text for an action result.
- Pages: each page lane fills its own route file. Request pages read `?new=1` (`validateNewRequest`) to open their request dialog.

#### Running the Playwright E2E suite on a fleet host

The browser suite lives in `web/e2e/` (`smoke.spec.ts` at desktop 1280×800 and mobile 390×844 with live SSE checks across two browser contexts, plus `coverage.spec.ts` walking `web/e2e/coverage.ts`). It builds `web/dist` and launches `src/web/dev-server.ts` against a fresh temp `WEB_DEV_DATA` directory — no Discord token or OAuth secret needed.

On a fleet host (take a `light` lease with `dev-hosts`; in a Spark container run in place):

```bash
npm ci && npm run web:install
npx --no-install --prefix web playwright install chromium < /dev/null
npm run web:e2e
```

If `~/.cache/ms-playwright` is mounted read-only inside a container, install and run with `PLAYWRIGHT_BROWSERS_PATH=/tmp/pw-browsers`. Set `E2E_PORT` if port 3100 is busy. The mobile run writes 390 px review screenshots and an `index.html` gallery to `.review/wd-e2e/` (not committed).

### Travian server key format

Short form only: `ts31.x3.europe`. The full URL is built by `getFullServerUrl()` → `https://{key}.travian.com`. Never store full URLs.

## Adding new functionality

- **New slash command:** add a subcommand to the matching group in `src/commands/`, or create `src/commands/yourcommand.ts` with `guildCommand()`, a `topic` and a `summary`, and call `registerCommand()` in `src/commands/index.ts`; the next bot start registers it. `/help` (`src/services/help.ts`) is generated from the registry, so subcommand descriptions are the help text. If it mutates state, the `execute` handler should be a thin wrapper that builds an `ActionContext`, calls an `executeXxxAction`, and renders the result with `confirmationEdit()`. If it creates or changes a request, call `checkPermission()` in the action.
- **New button/modal:** add ID constants and handler in `src/services/button-handlers/`, export from its `index.ts`, and add a dispatch branch in the `InteractionCreate` listener in `src/index.ts`. Keep message IDs out of state you need later; store it in the matching `data/*.json` file instead.
- **New stored data:** key it by `Scope` (`scopeKey(scope)`) if it belongs to one confed, by guild ID if it is guild-wide. Pass the `Scope` type, not a string, so the compiler catches a mix-up.
- **New undoable action type:** add the type to `ActionType` in `src/services/action-history.ts` and implement reversal in `executeUndoAction` (`src/actions/undo.action.ts`).

## User-facing language

UI strings are in **English**. A vitest (`src/__tests__/no-lithuanian.test.ts`) fails the build on Lithuanian leftovers.

- **Errors and confirmations** live only in `src/actions/messages.ts`. Errors read `⚠️ **What went wrong.** How to fix it.` and name the fix as a clickable command mention via `cmd("stack sent")`. Successes read `✅ What changed. New state.` Slash and modal replies use `confirmation()` / `confirmationEdit()`, which add an **Undo** button (`undo:<actionId>`) and a jump link. Never write a new error string inline.
- **Numbers** are formatted only through `src/utils/format.ts`: `formatTroops()` → `1,200`, `formatResources()` → `500k` / `1.2M`, arrows are `ARROW` (`→`).
- **Replies to the actor are ephemeral.** Public output goes to the live panels and the audit line the panel posts (with `SuppressNotifications`).
- Vocabulary: accounts are **linked / unlinked**, never "associated". The free-text field on a request is a **note**.

<!-- END PROJECT GUIDE -->

## Non-Interactive Shell Commands

**ALWAYS use non-interactive flags** with file operations to avoid hanging on confirmation prompts.

Shell commands like `cp`, `mv`, and `rm` may be aliased to include `-i` (interactive) mode on some systems, causing the agent to hang indefinitely waiting for y/n input.

**Use these forms instead:**
```bash
# Force overwrite without prompting
cp -f source dest           # NOT: cp source dest
mv -f source dest           # NOT: mv source dest
rm -f file                  # NOT: rm file

# For recursive operations
rm -rf directory            # NOT: rm -r directory
cp -rf source dest          # NOT: cp -r source dest
```

**Other commands that may prompt:**
- `scp` - use `-o BatchMode=yes` for non-interactive
- `ssh` - use `-o BatchMode=yes` to fail instead of prompting
- `apt-get` - use `-y` flag
- `brew` - use `HOMEBREW_NO_AUTO_UPDATE=1` env var

<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:970c3bf2 -->
## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full workflow context and commands.

### Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

### Rules

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Run `bd prime` for detailed command reference and session close protocol
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/SYNC_CONCEPTS.md for details and anti-patterns.

## Agent Context Profiles

The managed Beads block is task-tracking guidance, not permission to override repository, user, or orchestrator instructions.

- **Conservative (default)**: Use `bd` for task tracking. Do not run git commits, git pushes, or Dolt remote sync unless explicitly asked. At handoff, report changed files, validation, and suggested next commands.
- **Minimal**: Keep tool instruction files as pointers to `bd prime`; use the same conservative git policy unless active instructions say otherwise.
- **Team-maintainer**: Only when the repository explicitly opts in, agents may close beads, run quality gates, commit, and push as part of session close. A current "do not commit" or "do not push" instruction still wins.

## Session Completion

This protocol applies when ending a Beads implementation workflow. It is subordinate to explicit user, repository, and orchestrator instructions.

1. **File issues for remaining work** - Create beads for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **Handle git/sync by active profile**:
   ```bash
   # Conservative/minimal/default: report status and proposed commands; wait for approval.
   git status

   # Team-maintainer opt-in only, unless current instructions forbid it:
   git pull --rebase
   bd dolt push
   git push
   git status
   ```
5. **Hand off** - Summarize changes, validation, issue status, and any blocked sync/commit/push step

**Critical rules:**
- Explicit user or orchestrator instructions override this Beads block.
- Do not commit or push without clear authority from the active profile or the current user request.
- If a required sync or push is blocked, stop and report the exact command and error.
<!-- END BEADS INTEGRATION -->

<!-- BEGIN BEADS CODEX SETUP: generated by bd setup codex -->
## Beads Issue Tracker

Use Beads (`bd`) for durable task tracking in repositories that include it. Use the `beads` skill at `.agents/skills/beads/SKILL.md` (project install) or `~/.agents/skills/beads/SKILL.md` (global install) for Beads workflow guidance, then use the `bd` CLI for issue operations.

### Quick Reference

```bash
bd ready                # Find available work
bd show <id>            # View issue details
bd update <id> --claim  # Claim work
bd close <id>           # Complete work
bd prime                # Refresh Beads context
```

### Rules

- Use `bd` for all task tracking; do not create markdown TODO lists.
- Run `bd prime` when Beads context is missing or stale. Codex 0.129.0+ can load Beads context automatically through native hooks; use `/hooks` to inspect or toggle them.
- Keep persistent project memory in Beads via `bd remember`; do not create ad hoc memory files.

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/SYNC_CONCEPTS.md for details and anti-patterns.
<!-- END BEADS CODEX SETUP -->
