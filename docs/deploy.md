# Deploys

A push to `main` deploys that commit to prod (https://drama.yiin.lt) on its own.

- A GitHub push webhook calls Coolify on yiin.lt, signed with a shared secret. Coolify builds the pushed commit from the Dockerfile.
- Coolify stops the old container before it starts the new one, because the app has "consistent container name" turned on. Two copies of the bot must never run at once: both would log in to Discord and write the same SQLite file in `/app/data`. The image builds while the old container still runs, so the bot is down only for the few seconds between the stop and the new login.
- The bot checkpoints the SQLite WAL when it gets SIGTERM, so the stop leaves a clean database.
- Put `[skip ci]` or `[skip cd]` in every commit message of a push to skip the deploy.

To deploy an older commit by hand (rollback), set the app's `git_commit_sha` to that commit in Coolify and start it. Set it back to `HEAD` afterwards, or later manual starts stay on the old commit.
