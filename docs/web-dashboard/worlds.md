# Stats per game world

Travian reuses server keys. `ts30.x3.europe` in November 2026 is a new round, not the one from last winter. So every stat belongs to one **world**: a server key plus the time that round started. The bot and the web show the current world by default. Past worlds stay readable through a world picker on the web Stats page and the Push stats tab, and a `world` option on `/stats` and `/push stats`.

## How the bot knows when a world started

1. **Travian lobby (main source).** `https://lobby.legends.travian.com/api/metadata` is public and needs no login. It lists every running world with its URL (`https://ts30.x3.europe.travian.com/`) and its start as a Unix time. The login page of a game server shows no start date, and `map.sql` has none either, so the lobby is the only exact source we found. The bot reads it at start-up, before every map refresh (daily at 00:05 UTC and on stale start-up refreshes), and when an admin sets a server key.
2. **Map reset (fallback).** When the lobby is down or does not list a key, the daily map refresh compares the new population snapshot with the previous one for the same key. If total population falls below a quarter of the previous total and the previous total was at least 1,000, a new round started. The bot records a world that starts at that refresh. A lobby start up to 14 days earlier for the same key later replaces this estimate, so the two sources never make two worlds for one round.
3. **No start known.** Stats on a key with no known start go to the key's "earlier" world. That world also holds everything that happened before the first known start, so no row is ever dropped.

Why not the time the guild set the key? Guilds keep their key across rounds (that is the bug), so that time says nothing about the round.

## Data model

- `worlds` table (schema migration 2): one row per known start, `{ id, serverKey, startedAt, source: "lobby" | "map" }`. The id is `<key>@<YYYY-MM-DD>` of the first start seen and never changes, even when a lobby start corrects a map estimate. Each key also has a virtual `<key>@earlier` world for everything before its first start.
- Stat rows (`defense_stats`, `push_stats` contributions) gain an optional `serverKey`, stamped on every new write. A row's world is the latest world of its key that started at or before the row's `timestamp`. Because the world is computed from key plus time, a world that is detected late (the lobby was down for a day) still gets every row written since its start, with no re-bucketing pass.
- Rows written before this change carry no key. `stats_server_keys` (filled once by schema migration 2) holds each guild's server key at that moment, and those rows use it. If a guild changes its key later, its old rows stay with the old key's worlds.
- Population snapshots already carry a server key and a time, so they need no new field.
- Nothing is dropped or rewritten in place. `export-json` and the rollback image keep working: the old image ignores the extra `serverKey` field, and rows it writes without one fall back to `stats_server_keys`.

## Behaviour

- Reads (`/stats …`, `/push stats …`, web `/stats/*` and `/push-stats*`) take an optional world id and default to the scope's current world: the latest world of the guild's current server key.
- Writes (troop and resource reports, `/stats add`, push edits and transfers) always land in the current world, because they carry today's key and time.
- `/stats reset` removes the current world's defense rows only. Past worlds stay. The "since" date of a world is its last reset, else its start.
- `/lookup` population trends only use snapshots from the current world.
- Labels: `ts31.x3.europe, started Mar 2026`; the earlier world reads `ts31.x3.europe, before Mar 2026`, or `ts31.x3.europe, start unknown` when the key has no known start.
