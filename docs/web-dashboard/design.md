# Web dashboard design

Status: design, 2026-11-30. Epic `travian-drama-discord-bot-9w8`, design bead `-5sg`.

## What we are building

A website at https://drama.yiin.lt. A player signs in with Discord and sees every server they share with the bot, with their roles there. They can do everything the bot does: stack queue, def calls, pushes, scouts, accounts and sitters, lookup, stats, undo, reminders, and setup and permissions for admins. The web uses the same permission rules and the same data as the bot. A change on the web shows up in the Discord panels at once, and a change in Discord shows up on the web at once.

The web is a second surface on the existing actions layer, not a second app. Every Discord server keeps working exactly as before, through and after the rollout.

## Decisions

| # | Decision | Reason |
|---|---|---|
| D1 | The web server runs inside the bot process, in the same container and the same Coolify app. | The actions need the live `discord.js` client to update panels and threads. The stores have one writer. Two processes would need IPC or a lock on every write, and the web would lose the gateway cache of guilds, channels and roles. |
| D2 | Move all JSON stores into one SQLite file, `data/drama.sqlite`, through the built-in `node:sqlite` (`DatabaseSync`). Each store keeps its exported functions and their synchronous signatures. | The owner asked for a clean migration. Today every read parses a whole JSON file and every write rewrites it with no temp file, so a crash mid-write loses the file. The web adds many reads. SQLite gives atomic writes, WAL for crash safety, and reads of one scope instead of one file. `node:sqlite` is synchronous like the stores and needs no native build on `node:24-alpine`. Fallback if `node:sqlite` fails under vitest or alpine: `better-sqlite3` with the same API shape. |
| D3 | Tables hold one JSON document per key (the same key the JSON file used: guild ID, scope key, user ID), not a normalized schema. | It keeps the exact semantics (array order is the queue position, nested contributors, embedded undo snapshots). Each store change is a swap of its load and save functions, which a lane can prove with the existing tests. A store can move fields into columns later when a query needs it. Nothing on the web needs SQL across guilds. |
| D4 | Backend: Hono on `@hono/node-server`, `zod` validation, Server-Sent Events for live updates. Frontend: React 19, Vite, TanStack Router, TanStack Query, TanStack Table, shadcn/ui (Radix and Tailwind v4), Recharts for charts, lucide icons. The SPA lives in `web/` with its own `package.json` and `package-lock.json` (npm), and the bot serves the built files. | Hono is small, typed, and its RPC client (`hc<AppType>`) gives the frontend typed calls with no codegen, so API and UI lanes share one contract. SSE is one-way, reconnects by itself, and passes through Caddy. shadcn/ui gives accessible components we own. TanStack Table gives sorting, filtering and column control for every table. |
| D5 | Sign-in through Discord OAuth2 with the `identify` scope only. The bot decides which servers and roles a user has, through its own client (`guild.members.fetch(userId)` over REST, cached 60 s). No user access token is kept. | The bot already knows its servers. A REST member fetch needs no privileged intent, so the bot keeps its current intents. Roles come from the same place as in Discord, so `checkPermission()` gets the same input. A user who joins a server or gets a role sees it within 60 s with no re-login; a kicked member loses access at once. `shortcut: one member fetch per bot server per user per minute on the server list; when the bot is in more than 50 servers, add the guilds scope to narrow the list first.` |
| D6 | Sessions: random 256-bit ID in a `__Host-drama_session` cookie (HttpOnly, Secure, SameSite=Lax, Path=/, 30 days, sliding). Session rows live in the `web_sessions` table. CSRF: every mutation is a POST/PATCH/DELETE with a JSON body, and Hono's `csrf()` middleware rejects an `Origin` other than `WEB_BASE_URL`. OAuth `state` is a random value in a short-lived `__Host-drama_oauth` cookie. | Server-side sessions can be revoked and survive restarts on the same volume. SameSite=Lax plus an Origin check stops cross-site posts without a token dance. |
| D7 | The web picks the confed explicitly: every server page has a confed switcher, and URLs carry it (`/g/:guildId/:confed`, `confed` = `main` or `c2`). A user sees a confed only when they can view its category (or, for the main confed, at least one of its configured channels). | Discord derives the confed from the channel; the web has no channel. Hiding a confed the member cannot see in Discord keeps private confed categories private. |
| D8 | All Discord side effects stay in the actions layer. Every mutation that lives in a command file, button handler or service today moves into an `execute*Action` first. | The web must update the same panels, threads, audit lines and timers as Discord. One code path is the only way to keep them equal. |
| D9 | Live updates come from the store layer: every SQLite write emits a `{ store, key }` change event on an in-process bus. The SSE hub maps it to a guild and scope and tells subscribed browsers which queries to refetch. | One hook point catches every writer: web actions, Discord actions, button handlers and schedulers. No action has to remember to emit. |
| D10 | Deploy as the existing Coolify app `vsc4wcsgsosc0400gk84ckok`. Set its domain to `http://drama.yiin.lt` (Caddy adds TLS), keep port 3000, add a health check on `/healthz`. DNS needs no change: `*.yiin.lt` already resolves to the VPS. | One process (D1) means one app. The data volume (`/app/data`) stays where it is. |
| D11 | Dev and test login: `POST /auth/dev-login { userId }` exists only when `WEB_DEV_LOGIN=1` and `NODE_ENV !== "production"`. The member lookup sits behind a `MemberDirectory` interface with a Discord implementation and a fake. | Every lane except the final live-login check can build and test without the OAuth secret (bead `-gem`). |
| D12 | Admin gates move into actions. `ActionContext` gains `memberPermissions: bigint` (guild-level permission bits). New helpers in `src/actions/permissions.ts`: `checkConfigAdmin(context)` (same rule as `isAdmin()`: Administrator, Manage Channels, or bot owner) and `checkCommandDefault(context, "setup")` (the command's `setDefaultMemberPermissions`, today Manage Guild for `/setup` and `/reminder`). | `/setup`, `/reminder` and the stats admin commands check admin in the command file today, so a web route calling the action would skip it. Moving the check into the action makes both surfaces give the same answer. Discord's per-server command permission overrides (Server Settings → Integrations) are not mirrored; the web uses the default. |

## Architecture

```
                 Browser (React SPA, drama.yiin.lt)
                   |  fetch /api/* (cookie)        ^  EventSource /api/events
                   v                               |
  Caddy (TLS) --> Node process in the Coolify container (port 3000)
                   |
                   |-- Hono web server (src/web/)
                   |     auth routes, session middleware, /api routes, SSE hub, static web/dist
                   |     builds ActionContext from session + MemberDirectory
                   |                                   |
                   |-- discord.js client (src/index.ts) |  slash commands, buttons, modals
                   |     builds ActionContext from interaction
                   |                 \                 /
                   |                  v               v
                   |              src/actions/*.action.ts   (validation, checkPermission,
                   |                  |                       store writes, history, panels)
                   |                  v
                   |              src/services/* stores ----> src/db/ (node:sqlite, data/drama.sqlite)
                   |                  |                             |
                   |                  |                             '--> change bus --> SSE hub
                   |                  v
                   |              panel / card / thread updates through the same discord.js client
                   |
                   '-- schedulers (landing, reminders, scouts, maps) write through the same stores
```

Both surfaces build an `ActionContext` and call the same `execute*Action`. The web never writes a store directly.

## Actions layer refactor

Goal: every operation that changes state is an `execute*Action(context, input)` in `src/actions/`. Command files, button handlers and the setup panel become thin adapters: parse input, build context, call the action, render the result.

Changes:

1. `ActionContext` gains `memberPermissions: bigint`. `buildActionContext()` fills it from `interaction.memberPermissions?.bitfield ?? 0n`. The web context builder fills it from `member.permissions.bitfield`.
2. New helpers in `src/actions/permissions.ts`: `checkConfigAdmin(context)` and `checkCommandDefault(context, commandName)`. They return error text or `null`, like `checkPermission()`. `isAdmin()` in `src/utils/permissions.ts` stays for the Discord-only `requireAdmin()` reply path until every caller moves, then goes.
3. Every item marked "move to action" in the coverage table below becomes an action. Each new action records history when the operation is undoable today, and returns the usual `{ success: true, ... } | { success: false, error }`.
4. A per-scope async queue, `runInScope(scope, fn)` in `src/actions/queue.ts`, wraps every action call from both surfaces. Actions await Discord calls between reading and writing a store, and the web adds concurrent callers, so two actions on one scope must not interleave.
5. Actions return data the web needs, not only text: each success result already carries IDs; the web refetches state through read endpoints, so no action needs to return full objects.

Read paths also need one home. Add `src/queries/` with pure functions that the web API and the Discord commands share, for example `listStack(scope)`, `listDefCalls(scope, { includeClosed })`, `leaderboard(scope, period)`. Commands like `/stats leaderboard` and `/stack list` keep rendering text, but from these functions.

## Storage: SQLite migration

### Schema

One file, `data/drama.sqlite`, opened with `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5000`. The DB path resolves from `process.cwd()` when first opened, not at import, so the existing tests that `chdir` into a temp dir keep working.

| Table | Key columns | `data` holds | Was |
|---|---|---|---|
| `meta` | `key` | schema version, import log | (new) |
| `guild_config` | `guild_id` | `GuildConfig` | `guilds.json` |
| `stack_queue` | `scope_key` | `GuildDefenseData` | `defense-requests.json` |
| `def_calls` | `scope_key` | `GuildDefCalls` | `def-calls.json` |
| `push_requests` | `scope_key` | `GuildPushData` | `push-requests.json` |
| `scout_requests` | `scope_key` | `GuildScoutData` | `scout-requests.json` |
| `action_history` | `scope_key` | `GuildActionHistory` | `action-history.json` |
| `defense_stats` | `scope_key` | `GuildStats` | `stats.json` |
| `push_stats` | `scope_key` | `GuildPushStats` | `push-stats.json` |
| `player_accounts` | `guild_id` | `GuildPlayerData` | `player-accounts.json` |
| `reminders` | `id` (+ `guild_id` column) | `Reminder`; `meta.reminders_next_id` holds `nextId` | `reminders.json` |
| `scout_notifications` | `message_id`, `going_user_id` | `ScoutNotification` | `scout-notifications.json` |
| `population_history` | `server_key` | `PopulationHistoryData` | `maps/<hash>.population-history.json` |
| `web_sessions` | `id` | `user_id`, `username`, `avatar`, `created_at`, `expires_at` columns | (new) |

Every document table has `data TEXT NOT NULL` (JSON) and `updated_at INTEGER NOT NULL`. Map snapshots (`data/maps/*.db`, `*.meta.json`, `*.sql`) and the map download status (`data/maps/status.json`, `src/services/map-status.ts`) stay files; they are caches rebuilt from Travian, and `status.json` already writes through a temp file.

### Store interface

`src/db/index.ts` exports:

- `db()`: the open `DatabaseSync`, opened lazily.
- `docStore<T>(table, keyColumn)`: returns `{ get(key): T | undefined, getAll(): Map<string, T>, put(key, value: T), delete(key), update(key, fn: (current: T | undefined) => T) }`. `update` runs in one transaction. Every `put`, `delete` and `update` emits `{ table, key }` on the change bus (`src/db/changes.ts`).
- `transaction(fn)`: synchronous transaction for callers that write several tables in one step (undo, account rename).

Each store module replaces its `loadAllData()` / `saveAllData()` pair with `docStore` calls and keeps every exported function and signature. `history-expiry.ts` writes through the same `action_history` doc store, so the second writer of one file goes away. Multi-store flows (`sent.action.ts`, undo, account rename) wrap their synchronous store calls in `transaction()` where no `await` sits between them.

### Migration on start

`src/db/migrate.ts` runs first on start, before the Discord client logs in:

1. Create tables if missing (`CREATE TABLE IF NOT EXISTS`), apply numbered schema migrations from `meta.schema_version`.
2. Find legacy JSON files in `data/` (the 11 files above plus `data/maps/*.population-history.json`). Rule: **a JSON file in its legacy place is the newest truth** (only the old image writes there).
3. If any exist: copy them, and `drama.sqlite` if it exists, into `data/backups/pre-sqlite-<ISO time>/`. Then read each file with its old loader logic (including `migrateIds` and the `notPlaying` default, kept in `src/db/legacy-json.ts`), replace that store's rows in one transaction, and verify: exporting the store back gives a deep-equal object. On a mismatch, roll back the transaction, log, and exit non-zero (Coolify keeps the old container running during a rolling deploy).
4. After a verified import, move each imported JSON file into the backup directory. Write the import to `meta.import_log`.

Rollback: `node dist/db/export-json.js` writes every store back to its legacy JSON file in `data/`. Then deploy the old image; it reads the JSON. If the new image starts again later, step 2 sees those files and re-imports them, so data written during the rollback window survives. The doc stores make this round trip lossless.

Corrupt JSON: today five stores throw and four return empty data. The importer aborts on any parse error and leaves every file in place, so no data is lost silently.

## Auth and permission flow

### Sign-in

1. `GET /auth/login?next=/g/...` sets `__Host-drama_oauth` (state + next, 10 min) and redirects to `https://discord.com/oauth2/authorize?client_id=…&response_type=code&scope=identify&redirect_uri=https://drama.yiin.lt/auth/callback&state=…&prompt=none`.
2. `GET /auth/callback` checks state, exchanges the code (`DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`), reads `/users/@me`, drops the token, creates a `web_sessions` row, sets the session cookie, redirects to `next`.
3. `POST /auth/logout` deletes the row and the cookie.

### Which servers a user sees

`GET /api/me/guilds`: for each guild in `client.guilds.cache`, `MemberDirectory.member(guildId, userId)` (REST fetch, 60 s cache, 404 cached as "not a member"). Return guilds where the user is a member, with the guild icon, name, the member's roles (names and colors from the gateway cache), whether setup is complete, and the confeds the member can view (D7).

### Building the context

`src/web/context.ts`, `buildWebActionContext(session, guildId, confed)`:

1. Member = `MemberDirectory.member(guildId, session.userId)`. No member: 404.
2. Scope = `{ guildId }` for `main`, `{ guildId, confedId }` otherwise. Unknown or hidden confed (D7): 404.
3. Return `{ guildId, scope, config: getScopeConfig(scope), client, userId, roleIds: [...member.roles, guildId], isAdministrator: isBotOwner(userId) || member has Administrator, memberPermissions: member.permissions.bitfield }`.

`roleIds` includes the `@everyone` role (the guild ID), as `memberRoleIds()` does for interactions. The guild owner has every permission bit, as in Discord. The result goes into the same `checkPermission()`, `checkUndoPermission()`, `checkConfigAdmin()` and `checkCommandDefault()`, so the web gives the same answer as Discord.

### UI permission hints

`GET /api/g/:guildId/:confed/me` returns `{ canRequest, canManage, isAdministrator, isConfigAdmin, canSetup }`, computed with the same helpers. The UI hides or disables controls with it. The server still checks every call; the hints are only for UX.

## API surface

All routes sit under `/api`, take and return JSON, and need a session. Scoped routes start with `/api/g/:guildId/:confed`. A mutation returns the action result: `{ ok: true, actionId?, confirm, audit, mentions }` or `{ ok: false, error, fix? }`, where `confirm`, `audit` and `error` are the action's own strings and `mentions` resolves every `<@id>`, `<@&id>` and `<#id>` in them to names. The web renders that Discord markdown with one shared component and turns `</stack sent:…>` command mentions into links to the matching web page.

`S` below means `/api/g/:guildId/:confed`. `G` means `/api/g/:guildId` (guild-wide data).

### Session and servers

| Method and path | Does | Backed by |
|---|---|---|
| `GET /auth/login`, `GET /auth/callback`, `POST /auth/logout` | Discord sign-in and sign-out | `src/web/auth.ts` |
| `POST /auth/dev-login` | test login (D11) | `src/web/auth.ts` |
| `GET /healthz` | 200 when the DB is open and the Discord client is ready, else 503 | `src/web/app.ts` |
| `GET /api/me` | signed-in user | session |
| `GET /api/me/guilds` | servers shared with the bot, roles, setup state, visible confeds | `MemberDirectory`, `getGuildConfig` |
| `GET S/me` | permission hints | `hasPermission`, `checkConfigAdmin`, `checkCommandDefault` |
| `GET S/overview` | open counts, my open items, last 20 activity rows | queries |
| `GET G/members?q=` | member picker: linked accounts first, then a REST member search | `player-accounts`, `MemberDirectory.search` |
| `GET /api/events?guild=` | SSE invalidations | SSE hub |

### Stack queue (`/stack`)

| Method and path | Action |
|---|---|
| `GET S/stack` | query: queue in order, `recentlyCompleted`, village info per row |
| `POST S/stack` `{ coords, troopsNeeded, note }` | `executeStackAction` |
| `POST S/stack/:id/sent` `{ troops, forUserId? }` | `executeSentAction` (`target` = id) |
| `PATCH S/stack/:id` `{ troopsSent?, troopsNeeded?, note? }` | `executeUpdateDefAction` |
| `DELETE S/stack/:id` | `executeDeleteDefAction` |
| `POST S/stack/:id/move` `{ position }` | `executeMoveAction` |
| `POST S/stack/panel` | `executeStackPanelRefreshAction` (new, was `/stack list`) |

### Def calls (`/def`)

| Method and path | Action |
|---|---|
| `GET S/def-calls?status=open\|landed\|closed` | query |
| `GET S/def-calls/:id` | query: call, contributors, thread link |
| `POST S/def-calls` `{ coords, landing, note?, limit? }` | `executeDefCallRequestAction` |
| `POST S/def-calls/:id/sent` `{ troops, forUserId? }` | `executeDefCallSentAction` |
| `PUT S/def-calls/:id/contributions` `{ troops, forUserId? }` | `executeDefCallEditAction` |
| `POST S/def-calls/:id/close` | `executeDefCallCloseAction` |

### Pushes (`/push`)

| Method and path | Action |
|---|---|
| `GET S/pushes?status=open\|closed` | query |
| `GET S/pushes/:id` | query: push, every contributor (replaces "All senders") |
| `POST S/pushes` `{ coords, amount }` | `executePushRequestAction` |
| `POST S/pushes/:id/sent` `{ amount, forUserId? }` | `executePushSentAction` |
| `PATCH S/pushes/:id` `{ amount }` | `executePushEditAction` |
| `POST S/pushes/:id/close` | `executePushCloseAction` |
| `DELETE S/pushes/:id` | `executePushDeleteAction` |
| `PUT S/pushes/:id/contributions/:account` `{ amount }` | `executePushEditContributionAction` |
| `POST S/pushes/:id/transfer` `{ from, to }` | `executePushTransferAction` |
| `GET S/push-stats`, `GET S/push-stats/players/:name` | `getPushLeaderboard`, `getPlayerPushStats` |
| `PUT S/push-stats/players/:name` `{ amount }` | `executePushStatsEditAction` (new) |
| `POST S/push-stats/transfer` `{ from, to }` | `executePushStatsTransferAction` (new) |

### Scouts (`/scout`)

| Method and path | Action |
|---|---|
| `GET S/scouts?status=open\|done` | query |
| `POST S/scouts` `{ coords, note }` | `executeScoutRequestAction` (new: `executeScoutAction` + `sendScoutMessage` in one) |
| `PUT S/scouts/:id/going` `{ time }` | `executeScoutGoingAction` (new, was the going modal) |
| `POST S/scouts/:id/result` `{ link }` | `executeScoutResultAction` (new, was `/scout result` and the result modal) |

### Defense stats (`/stats`)

| Method and path | Action |
|---|---|
| `GET S/stats/leaderboard` | `getLeaderboard` |
| `GET S/stats/users/:userId` (`me` allowed) | `getUserStats` |
| `GET S/stats/players/:name` | `getPlayerByExactName` + `getVillageStats` |
| `GET S/stats/villages` and `GET S/stats/villages/:coords` | `getAllVillageStats`, `getVillageStats` |
| `GET S/stats/contributions?from=&to=` | raw contributions for charts (new query) |
| `POST S/stats/adjust` `{ coords, troops, forUserId? }` | `executeStatsAdjustAction` (gains `checkConfigAdmin`) |
| `POST S/stats/reset` `{ confirm: "reset" }` | `executeStatsResetAction` (new) |

### Accounts and sitters (`/account`, `/sitter`)

| Method and path | Action |
|---|---|
| `GET G/accounts` | `getAllPlayers`, sitters, not-playing list, my account |
| `PUT G/accounts/link` `{ name, userId? }` | `executeAccountLinkAction` (new) |
| `DELETE G/accounts/link?userId=` | `executeAccountUnlinkAction` (new) |
| `POST G/accounts/rename` `{ old, new }` | `executeAccountRenameAction` (new, admin) |
| `POST G/accounts/not-playing` | `executeAccountNotPlayingAction` (new) |
| `POST G/accounts/reminder` | `executeAccountReminderPostAction` (new, admin) |
| `POST G/sitters` `{ names[] }`, `DELETE G/sitters` `{ names[] }` | `executeSitterAddAction`, `executeSitterRemoveAction` (new) |

### Lookup (`/lookup`)

| Method and path | Backed by |
|---|---|
| `GET G/lookup?q=` | `getVillageAt` or `searchPlayersByName` |
| `GET G/players/:id` | `getPlayerById`, `getPlayerHistory` |

### Undo and history (`/undo`)

| Method and path | Action |
|---|---|
| `GET S/history?limit=50` | `getRecentActions` + `getActionDescription`, with `canUndo` per row from `checkUndoPermission` |
| `POST S/history/:actionId/undo` | `executeUndoAction` |

### Admin: setup, confeds, permissions, reminders

| Method and path | Action |
|---|---|
| `GET G/setup` | config, `setupStatus()`, pickable text channels, categories, roles |
| `PUT G/setup/server` `{ key }` | `executeSetupServerAction` (new, wraps `applyServerKey`) |
| `PUT G/setup/timezone` `{ value }` | `executeSetupTimezoneAction` (new, wraps `applyTimezone`) |
| `PUT S/setup/channels/:kind` `{ channelId }` | `executeSetupChannelAction` (new, wraps `applyChannel`) |
| `PUT S/setup/scout-role` `{ roleId \| null }` | `executeSetupScoutRoleAction` (new, wraps `applyScoutRole`) |
| `POST S/setup/finish` | `executeSetupFinishAction` (new, was `postInitialPanels`) |
| `POST G/confeds` `{ name, categoryId }` | `executeConfedAddAction` (new, wraps `applyAddConfed`) |
| `DELETE G/confeds/:confedId` | `executeConfedRemoveAction` (new, wraps `applyRemoveConfed`) |
| `POST G/setup/ping-admin` | `executePingAdminAction` (new, was the ping button) |
| `GET G/permissions` | `permissionRoles` for both lists |
| `PUT G/permissions/:permission` `{ roleIds[] }` | `executePermissionChangeAction` |
| `GET G/reminders` | `getRemindersForGuild`, `getNextFireTime` |
| `POST G/reminders` `{ text, every, from, to, channelId }` | `executeReminderAddAction` (new) |
| `DELETE G/reminders/:id` | `executeReminderDeleteAction` (new) |

Every new action checks the same gate the command used: `checkConfigAdmin` where the command called `requireAdmin`, plus `checkCommandDefault(context, "setup" | "reminder")` for the two commands with `setDefaultMemberPermissions(ManageGuild)`.

A web reminder needs a channel because `/reminder add` takes the channel it runs in. The form offers the guild's text channels.

Mutations have a per-user limit of 30 per minute (in-memory token bucket). Discord rate limits on panel edits stay handled by `discord.js`.

## Live updates

1. The browser opens `EventSource('/api/events?guild=<id>')` for the guild it views.
2. The SSE hub checks membership once per connection (and again every 60 s) and keeps the subscription in memory.
3. Each change event `{ table, key }` from the bus maps to a guild and scope (`parseScopeKey(key)`, or the guild ID for guild-wide tables) and to query keys, for example `stack_queue` → `["stack", guildId, confed]`, `action_history` → `["history", …]` and `["activity", …]`. The hub sends `event: invalidate` with those keys to every subscriber of that guild, at most once per 250 ms per key (coalesced).
4. TanStack Query refetches the queries on screen. A heartbeat comment every 25 s keeps Caddy from closing the stream.

The event carries no data, only "this changed", so the hub never has to filter content by permission; the refetch goes through the normal permission-checked read route.

## UX outline

Principles for every page:

- Mobile first. Players report troops from a phone. Every table turns into a card list below 640 px.
- Dark theme by default (the players live in Discord), light theme on a toggle.
- One shared header: server switcher, confed switcher (hidden when the server has no confeds), live dot (green while the SSE stream is open), user menu.
- Every mutation shows a toast with the action's own confirmation text and an **Undo** button when the result has an `actionId`. Errors show the action's error text; a "Link account" or "Open setup" fix becomes a button that opens the link dialog or the setup page.
- Times show in the server timezone with the viewer's local time on hover, plus a live countdown where a time matters (landing, scout arrival).
- Coordinates always render as a village chip: village name, player, alliance, and a rally-point link (`villageLink()` data), from the same map data the bot uses.
- Controls the user may not use are hidden; managers see row menus that others do not. The server still checks every call.
- Numbers use the same rules as `src/utils/format.ts` (`1,200`, `500k`, `1.2M`). Port the two formatters to `web/src/lib/format.ts` with the same tests.

| Page | Route | Content and controls |
|---|---|---|
| Sign-in | `/` (signed out) | What the site is, one "Sign in with Discord" button. |
| Servers | `/servers` | One card per shared server: icon, name, your top roles, setup state, open stack, def-call, push and scout counts per confed. One server: go straight to it. |
| Server home | `/g/:guild/:confed` | Cards: open stack requests (top 5 with progress bars), open def calls with countdowns, active pushes, open scouts, my linked account. Quick buttons: Request stack, Call def, Request push, Request scout (shown with `canRequest`). Activity feed from action history, with Undo on rows the user may undo. A banner with "Open setup" (admins) or "Ask an admin" when setup is not complete. |
| Stack queue | `/g/:guild/:confed/stack` | Table in queue order: position, village chip, needed, sent, progress bar, requester, note, age. Each row has an inline "Send" form (troops, "Sent by" member picker). Managers and requesters get a row menu: edit needed/sent/note, delete with confirm. Managers drag rows to reorder (each drop calls move). Filters: mine, not full. "Recently completed" below. "Repost panel in Discord" button for managers. |
| Def calls | `/g/:guild/:confed/def-calls` | Tabs Open, Landed, Closed. Table: village chip, landing time with countdown, needed and sent with progress, requester, link to the Discord thread. Row opens a drawer: contributors table (account, troops), "Report sent" form, "Fix my total" (and any total for managers), Close. "Call def" dialog: coords with live village preview, landing time (same formats as `/def request`), note, troop limit. |
| Pushes | `/g/:guild/:confed/push` | Same shape as def calls. Drawer: every contributor with inline amount edit (own account, or any for managers), transfer between accounts (managers), "Report sent", edit amount, close, delete (managers, with a "not undoable" warning). Tab "Push stats": leaderboard, player detail, and for admins "Set player total" and "Transfer player total". |
| Scouts | `/g/:guild/:confed/scout` | Open scouts: village chip, note, requester, who is going with arrival countdowns. "I'm going" (arrival time), "Post result" (report link). Done tab (last 14 days) with report links. "Request scout" dialog. |
| Stats | `/g/:guild/:confed/stats` | Defense leaderboard (sortable table plus a bar chart of the top 15), a contributions-over-time line chart, per-member view (`me` by default), per-village view, players list. Admins: "Adjust stats" dialog (coords, signed troops, member) and "Reset stats" with a typed confirmation. Shows the last reset time. |
| Accounts | `/g/:guild/accounts` | My account card: linked name, sitters for it (add, remove), link or unlink. Table of every linked account: name, members, sitters. "Not playing" list. Linking another member, as `/account link user:` allows. Admins: rename account, "Post account reminder" to a channel. |
| Lookup | `/g/:guild/lookup` | One search box for coordinates or a player name, results as you type. Village card: owner, alliance, population, rally link. Player card: villages table and a 7-day population chart from population history. |
| History | `/g/:guild/:confed/history` | The last 50 actions: time, member, description, state (done, undone, expired). Undo button where `checkUndoPermission` passes. |
| Reminders | `/g/:guild/reminders` (admins) | Table: text, channel, every, window, next fire time. Add form (text, channel, every N minutes, from, to, shown in server time). Delete. |
| Setup | `/g/:guild/setup` (admins) | The same checklist as the setup panel. Server key with autocomplete, timezone picker, per confed: four channel pickers limited to the right category, scout role picker, "Finish setup". Confeds: add (name, category), remove. Permissions: two multi-select role lists with the rule text from `buildPermissionSummary()`; only Administrators can change them, others see them read-only. When the game world is unreachable (`getUnreachableSince()`), the server key row shows the same warning as the setup panel. |
| Help | `/help` | The command reference from the registry (`src/services/help.ts`), with the web page for each command next to it. |

## Coverage table

Every slash command, button, select and modal of the bot, and what replaces it on the web. "Move" means the logic moves into a new action first (D8). Discord keeps every one of these; the web adds a second way in.

### Slash commands

| Discord | Web page and control | Endpoint | Move |
|---|---|---|---|
| `/stack request` | Stack queue → "Request stack"; home quick button | `POST S/stack` | |
| `/stack sent` | Stack queue → row "Send" form | `POST S/stack/:id/sent` | |
| `/stack edit` | Stack queue → row menu → Edit | `PATCH S/stack/:id` | |
| `/stack remove` | Stack queue → row menu → Delete | `DELETE S/stack/:id` | |
| `/stack move` | Stack queue → drag row, or row menu → Move to | `POST S/stack/:id/move` | |
| `/stack list` | Stack queue page itself; "Repost panel in Discord" | `POST S/stack/panel` | yes |
| `/def request` | Def calls → "Call def"; home quick button | `POST S/def-calls` | |
| `/def sent` | Def call drawer → "Report sent" | `POST S/def-calls/:id/sent` | |
| `/def edit` | Def call drawer → "Fix my total" / contributor row edit | `PUT S/def-calls/:id/contributions` | |
| `/def close` | Def call drawer → Close | `POST S/def-calls/:id/close` | |
| `/push request` | Pushes → "Request push"; home quick button | `POST S/pushes` | |
| `/push sent` | Push drawer → "Report sent" | `POST S/pushes/:id/sent` | |
| `/push edit` | Push drawer → Edit amount | `PATCH S/pushes/:id` | |
| `/push close` | Push drawer → Close | `POST S/pushes/:id/close` | |
| `/push delete` | Push drawer → Delete | `DELETE S/pushes/:id` | |
| `/push contributor edit` | Push drawer → contributor row amount edit | `PUT S/pushes/:id/contributions/:account` | |
| `/push contributor transfer` | Push drawer → Transfer | `POST S/pushes/:id/transfer` | |
| `/push stats leaderboard` | Pushes → Push stats tab | `GET S/push-stats` | |
| `/push stats player` | Push stats → player row | `GET S/push-stats/players/:name` | |
| `/push stats edit` | Push stats → "Set player total" (admins) | `PUT S/push-stats/players/:name` | yes |
| `/push stats transfer` | Push stats → "Transfer player total" (admins) | `POST S/push-stats/transfer` | yes |
| `/scout request` | Scouts → "Request scout"; home quick button | `POST S/scouts` | yes (merge two steps) |
| `/scout result` | Scouts → "Post result" | `POST S/scouts/:id/result` | yes |
| `/account link` | Accounts → Link (self or another member) | `PUT G/accounts/link` | yes |
| `/account unlink` | Accounts → Unlink | `DELETE G/accounts/link` | yes |
| `/account rename` | Accounts → row menu → Rename (admins) | `POST G/accounts/rename` | yes |
| `/account reminder` | Accounts → "Post account reminder" (admins) | `POST G/accounts/reminder` | yes |
| `/sitter set` | Accounts → my account → add sitter | `POST G/sitters` | yes |
| `/sitter del` | Accounts → my account → remove sitter | `DELETE G/sitters` | yes |
| `/lookup` | Lookup page | `GET G/lookup`, `GET G/players/:id` | |
| `/stats leaderboard` | Stats → leaderboard | `GET S/stats/leaderboard` | |
| `/stats me` | Stats → member view (default: me) | `GET S/stats/users/me` | |
| `/stats user` | Stats → member view, pick a member | `GET S/stats/users/:userId` | |
| `/stats player` | Stats → players → row | `GET S/stats/players/:name` | |
| `/stats village` | Stats → villages → row, or search coords | `GET S/stats/villages/:coords` | |
| `/stats stacks` | Stats → villages tab | `GET S/stats/villages` | |
| `/stats players` | Stats → players tab | `GET G/accounts` | |
| `/stats add` | Stats → "Adjust stats" (admins) | `POST S/stats/adjust` | admin check moves into the action |
| `/stats reset` | Stats → "Reset stats" with typed confirm (admins) | `POST S/stats/reset` | yes |
| `/undo` | History → Undo; Undo in every toast | `POST S/history/:actionId/undo` | |
| `/help` | Help page | static + registry | |
| `/permissions add`, `/permissions remove` | Setup → Permissions role lists | `PUT G/permissions/:permission` | |
| `/permissions show` | Setup → Permissions (read-only for non-admins) | `GET G/permissions` | |
| `/setup server` | Setup → Server key | `PUT G/setup/server` | yes (wrap `applyServerKey`) |
| `/setup channel` | Setup → channel pickers per confed | `PUT S/setup/channels/:kind` | yes |
| `/setup timezone` | Setup → Timezone | `PUT G/setup/timezone` | yes |
| `/setup scoutrole` | Setup → Scout role picker | `PUT S/setup/scout-role` | yes |
| `/setup show` | Setup → checklist | `GET G/setup` | |
| `/setup panel` | Setup page | `GET G/setup` | |
| `/setup confed add` | Setup → Confeds → Add | `POST G/confeds` | yes |
| `/setup confed remove` | Setup → Confeds → Remove | `DELETE G/confeds/:confedId` | yes |
| `/reminder add` | Reminders → Add | `POST G/reminders` | yes |
| `/reminder list` | Reminders page | `GET G/reminders` | |
| `/reminder delete` | Reminders → Delete | `DELETE G/reminders/:id` | yes |
| `/penis` | Not on the web. It is a joke reply with no data; the web has nothing to show for it. | none | |

### Buttons, selects and modals

| Discord component (customId) | Web replacement | Endpoint | Move |
|---|---|---|---|
| `sent_troops_button`, `sent_troops_modal` (+ `target_select`, `troops_input`, `sent_for_select`) | Stack row "Send" form with member picker | `POST S/stack/:id/sent` | |
| `request_def_button`, `request_def_modal` | "Request stack" dialog | `POST S/stack` | |
| `stack_panel_edit`, `stack_pick_edit` | Stack row menus (no picker needed) | | |
| `stack_up:<id>`, `stack_down:<id>` | Drag to reorder, or Move up / down in the row menu | `POST S/stack/:id/move` | |
| `stack_edit:<id>`, `stack_edit_modal:<id>` | Row menu → Edit dialog | `PATCH S/stack/:id` | |
| `stack_delete:<id>`, `stack_confirm_delete:<id>`, `stack_cancel_delete:<id>` | Row menu → Delete with confirm dialog | `DELETE S/stack/:id` | |
| `defcall_request_button`, `defcall_request_modal` | "Call def" dialog | `POST S/def-calls` | |
| `defcall_sent_button`, `defcall_sent_for_button`, `defcall_sent_modal` (+ `defcall_sent_for_select`) | Drawer "Report sent" with optional member picker | `POST S/def-calls/:id/sent` | |
| `defcall_edit_button`, `defcall_edit_modal` | Drawer "Fix my total" | `PUT S/def-calls/:id/contributions` | |
| `defcall_close_button` | Drawer Close | `POST S/def-calls/:id/close` | |
| `push_sent_button`, `push_sent_modal` (+ `push_sent_for_select`) | Push drawer "Report sent" | `POST S/pushes/:id/sent` | |
| `push_edit_button`, `push_edit_modal` | Push drawer Edit amount | `PATCH S/pushes/:id` | |
| `push_close_button` | Push drawer Close | `POST S/pushes/:id/close` | |
| `push_all_senders_button` | Push drawer shows every contributor | `GET S/pushes/:id` | |
| `scout_going_button`, `scout_going_modal:<msgId>` | Scouts → "I'm going" | `PUT S/scouts/:id/going` | yes |
| `scout_result_button`, `scout_result_modal:<msgId>` (and its "Try again") | Scouts → "Post result" | `POST S/scouts/:id/result` | yes |
| `undo:<actionId>` | Toast Undo; History Undo | `POST S/history/:actionId/undo` | |
| `help:<topic>` | Help page sections | | |
| `account_reminder_add_button`, `account_link:<cmd>`, `account_reminder_modal` | Accounts → Link; the "Link account" fix button on errors opens the same dialog | `PUT G/accounts/link` | yes |
| `account_reminder_skip_button` | Accounts → "I'm not playing" | `POST G/accounts/not-playing` | yes |
| `setup_open_button[:confedId]` | "Open setup" fix button → Setup page | | |
| `setup_ping_admin_button` | "Ask an admin" button on the not-set-up banner | `POST G/setup/ping-admin` | yes |
| `setup_server_button`, `setup_server_modal` | Setup → Server key | `PUT G/setup/server` | yes |
| `setup_channel:<kind>[:confedId]` | Setup → channel pickers | `PUT S/setup/channels/:kind` | yes |
| `setup_scout_role_select[:confedId]` | Setup → Scout role picker | `PUT S/setup/scout-role` | yes |
| `setup_permission:<perm>` | Setup → Permissions role lists | `PUT G/permissions/:permission` | |
| `setup_timezone_button`, `setup_timezone_modal` | Setup → Timezone | `PUT G/setup/timezone` | yes |
| `setup_reminder_button` | Accounts → "Post account reminder" (also linked from Setup) | `POST G/accounts/reminder` | yes |
| `setup_finish_button[:confedId]` | Setup → Finish setup | `POST S/setup/finish` | yes |
| `stats_reset_confirm`, `stats_reset_cancel` | Reset dialog confirm and cancel | `POST S/stats/reset` | yes |
| `lookup_player_select` | Lookup result list | `GET G/players/:id` | |

### Things with no command

| Behavior | Web |
|---|---|
| Welcome panel on `GuildCreate` | Unchanged. The server list shows the server once the user is a member; the setup banner links to Setup. |
| Landing scheduler flips a card to Landed | Def calls page moves the call to the Landed tab live (SSE on `def_calls`). |
| Landing scheduler closes a call whose thread or card is gone | Def calls page moves the call to Closed live (SSE on `def_calls`). The scheduler writes through the store, so the change bus sees it. |
| Map scheduler marks a game world unreachable | Setup page and server home show the warning. No web control needed. |
| Scout arrival ping and auto-done | Scouts page updates live (SSE on `scout_requests`). |
| Reminder firing | Reminders page shows the new next fire time (SSE on `reminders`). |
| Daily map refresh and population snapshot | Lookup shows the new data; no web control needed. |

## Deploy plan

One Coolify app, the existing `vsc4wcsgsosc0400gk84ckok` (D1, D10). It keeps its Dockerfile build pack, its source repo and its `/app/data` volume.

1. **Image.** The Dockerfile gains a `web` stage on `node:24-alpine`: `COPY web/package*.json`, `npm ci`, `COPY web`, then the Vite build into `web/dist`. The runtime stage copies `web/dist` next to `dist/` and adds `EXPOSE 3000` and sets `ENV NODE_ENV=production`. `.dockerignore` adds `web/node_modules` and `web/dist`. The `*.md` rule stays. The bot serves `web/dist` from Hono with an SPA fallback to `index.html`. Hashed assets get `Cache-Control: public, max-age=31536000, immutable`; `index.html` gets `no-cache`.
2. **Port and health.** The bot listens on `PORT` (default `3000`) as soon as it starts. `/healthz` answers `200 {"ok":true}` once the SQLite migration ran and the Discord client is ready, and `503` before that. Coolify: `ports_exposes=3000`, health check path `/healthz`, port `3000`, interval 30 s, start period 60 s (the map download can delay ready).
3. **Domain and TLS.** Set the app domain to `http://drama.yiin.lt`. Coolify's Caddy proxy gets the certificate and redirects HTTP to HTTPS. DNS needs no change, because `*.yiin.lt` already points to the VPS. The `http://` scheme in Coolify is on purpose: with `https://` Coolify expects the container to speak TLS.
4. **Env vars** (names only; values come from the token store with `get-token` and go into Coolify, never into the repo):
   - `DISCORD_TOKEN`: exists today.
   - `DISCORD_CLIENT_ID`: the bot's application ID. It is public, so the code may fall back to `client.application.id`.
   - `DISCORD_CLIENT_SECRET`: from bead `-gem`, stored as `DRAMA_DISCORD_CLIENT_SECRET` in the token store. Without it the site runs, and the sign-in page says "Sign-in is not configured yet".
   - `WEB_BASE_URL=https://drama.yiin.lt`: the OAuth redirect base and the allowed `Origin` for CSRF.
   - `PORT=3000`: optional.
   - `WEB_DEV_LOGIN`: never set in prod. The code also refuses it when `NODE_ENV=production`. The runtime stage of the Dockerfile sets `ENV NODE_ENV=production` (new; nothing reads `NODE_ENV` today).
5. **Deploys.** Push `main`, then start a deployment through the Coolify API (bd memory: prod deploy). Coolify does a rolling start: the old container keeps running until the new one passes the health check. A failed migration exits non-zero, so the new container never goes healthy and the old one stays.
6. **Auto-deploy (bead `-4gc`).** It never fired because the GitHub repo has no webhook to Coolify. The release lane adds the webhook (Coolify's manual GitHub endpoint and secret) only if the owner agrees. Until then deploys stay manual.
7. **Backups.** Every release lane copies `/app/data` out of the container first (`docker cp`) to a dated directory on the host. The migration also keeps its own copy under `data/backups/`.

## Test plan

All tests run with vitest on a fleet host (yiin-lt blocks builds and tests). No test needs the OAuth secret or a live Discord connection.

1. **Existing tests stay green.** Every lane runs the full root suite. Only shared setup helpers may change (for example, a helper that points the DB at a temp dir instead of writing JSON fixtures).
2. **Store round trip.** For each store: a legacy JSON fixture goes through import, then export, and the result is deep-equal to the input. One test per store proves that a write emits a change event with the right key.
3. **Migration safety.** On a temp data dir: a second run changes nothing; a corrupt JSON file aborts with every file left in place and a non-zero exit; a JSON file that reappears after import (a rollback window) is re-imported after a backup; export then re-import is lossless. The release lane also runs the migration on a copy of the prod backup and compares record counts per store.
4. **Action gates.** Each action moved by WD-ACTIONS gets a success test and one test per gate: plain member denied, requester allowed where that applies, `manage` role, Administrator, and Manage Channels for config-admin actions.
5. **Context parity.** One table-driven test builds an `ActionContext` twice for the same member: once from a fake interaction (`buildActionContext()`), once from the web (`buildWebActionContext()` with `FakeMemberDirectory`). Cases: plain member, `request` role, `manage` role, Administrator, Manage Channels only, Manage Guild only, guild owner, bot owner. Both contexts must give the same answer from `checkPermission()`, `checkUndoPermission()`, `checkConfigAdmin()` and `checkCommandDefault()`.
6. **API.** Every endpoint is tested with `app.request()`: 401 without a session, 404 for a guild the user is not in or a hidden confed, the action's own error text when a permission is missing, 403 for a foreign `Origin` on a mutation, and on success the same store state as a direct action call with an interaction-built context.
7. **End to end.** A Playwright smoke run against `web:dev` (fake Discord client, fake member directory, seeded data): dev login, server list, stack request and sent report and undo, def call and report, push report, scout going and result, stats page, setup page as admin and as plain member. A second browser context must see each change live. The same run repeats at 390 px width and saves screenshots.
8. **Coverage check.** The coverage table is kept as data in `web/e2e/coverage.ts`. One spec visits each row's page and fails when its control is missing.
9. **Prod check.** After the web release: `/healthz` is 200 over HTTPS, the OAuth redirect carries the right `redirect_uri`, a slash command still answers in Discord, and an SSE stream stays open through Caddy for 2 minutes. The owner signs in once and confirms the server list and roles.

## Rollout plan

Every phase leaves `main` deployable, and no phase changes what a Discord user sees.

1. **Phase 1: refactor with no behavior change.** WD-DB, WD-STORE-REQ, WD-STORE-AUX and WD-ACTIONS land on `main`. Stores not yet converted keep reading JSON, so `main` works after each lane. Nothing is deployed yet.
2. **Phase 2: storage release.** WD-REL-STORAGE ships the SQLite migration alone. Backup first, a dry run on a copy of prod data, then deploy, then 24 h of watching. Rollback: run `node dist/db/export-json.js` in the container, then deploy the previous commit. The old image reads the JSON files again. Data written during the rollback window comes back on the next start (Migration on start, step 2).
3. **Phase 3: web built behind the scenes.** WD-WEB-CORE, the API lanes and the UI lanes land on `main`. The web server starts with the bot, but the app has no domain yet, so nobody can reach it. Without `DISCORD_CLIENT_SECRET`, sign-in stays off. `main` may be deployed in this phase for bot fixes; the web is dark.
4. **Phase 4: web release.** After WD-E2E and bead `-gem`: WD-REL-WEB sets the env vars and the domain, deploys, and runs the prod check (Test plan item 9).
5. **Phase 5: owner sign-off and cleanup.** The owner signs in and confirms. Two weeks after phase 2 with no rollback, a cleanup bead drops the legacy JSON readers from the startup path. `export-json` stays as the backup tool.

What stays the same for bot users through every phase: slash command names, options and texts; button and modal custom IDs; panel layouts; permission answers; the data in `/app/data`. The only new thing a Discord user can notice is that a change made on the web shows up in the panels.

## Lane plan

Each lane is one bead under epic `travian-drama-discord-bot-9w8`. The bead body is the lane brief: goal, files it owns, acceptance bar and dependencies. Beads carry the label `web-dashboard`; look-and-feel lanes also carry `look-and-feel` and stay on Claude (owner rule); release lanes carry `release` and are the only lanes that deploy.

| Wave | Lane | Bead | Depends on | Look and feel |
|---|---|---|---|---|
| 1 | WD-DB | `-ewa` | nothing | no |
| 1 | WD-ACTIONS | `-ejw` | nothing | no |
| 2 | WD-STORE-REQ | `-i9g` | `-ewa` | no |
| 2 | WD-STORE-AUX | `-j6c` | `-ewa` | no |
| 2 | WD-WEB-CORE | `-7if` | `-ewa` | no |
| 3 | WD-API-REQ | `-jwv` | `-ejw`, `-7if` | no |
| 3 | WD-API-ADMIN | `-0ss` | `-ejw`, `-7if` | no |
| 3 | WD-UI-SHELL | `-l14` | `-7if` | yes |
| 3 | WD-REL-STORAGE | `-z82` | `-ewa`, `-i9g`, `-j6c` | no |
| 4 | WD-UI-REQ | `-fdo` | `-jwv`, `-l14` | yes |
| 4 | WD-UI-ADMIN | `-b8t` | `-0ss`, `-l14` | yes |
| 5 | WD-E2E | `-iib` | `-fdo`, `-b8t` | no |
| 6 | WD-REL-WEB | `-5dw` | `-iib`, `-z82`, `-gem` (owner) | no |

Lanes in one wave run in parallel. A lane may start as soon as its own dependencies land, so WD-STORE-REQ can start before WD-ACTIONS ends. WD-REL-STORAGE starts as soon as the three store lanes land, and it does not wait for any web lane.

File overlap to watch: WD-ACTIONS and WD-STORE-REQ both touch `src/actions/sent.action.ts`, `src/actions/def-call-sent.action.ts` and `src/actions/undo.action.ts` (WD-STORE-REQ only adds `transaction()` around existing calls). The second lane to land rebases on the first.

Related beads:

- `-432` (bug, P2, standalone): undoing a push contribution edit or transfer leaves `/push stats` changed. It was there before this work. Any lane may take it; it touches `src/actions/undo.action.ts`, so run it outside wave 1 or after WD-ACTIONS lands.
- `-4gc` (auto-deploy): now depends on `-5dw`. The web release lane adds the webhook if the owner agrees.
- `-gem` (owner step): register the redirect URI and create the client secret. Only `-5dw` waits on it.
- `-8uo` (per-confed permission roles): not part of this plan. If it lands first, the web gets it for free, because the web calls the same `checkPermission()`.
