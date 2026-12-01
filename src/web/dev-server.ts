/**
 * `npm run web:dev`: the web app with a fake Discord client, a fake member
 * directory, an offline map fixture, and a seeded data dir. Needs no bot token
 * and no OAuth secret. Sign in with `POST /auth/dev-login { "userId": "…" }`.
 *
 * Data lives in `WEB_DEV_DATA` (default `.web-dev/`), never in `data/`.
 */
import fs from "fs";
import path from "path";
import { serve } from "@hono/node-server";
import { setMapDataDir } from "../services/map-data";
import { createWebApp } from "./app";
import {
  createDevClient,
  createDevDirectory,
  DEV,
  seedDevData,
  seedDevMap,
  seedDevRequests,
  seedDevWorlds,
} from "./dev-fixtures";
import { installDevRestStub } from "./dev-rest";
import { DEFAULT_PORT } from "./server";

if (process.env.NODE_ENV === "production") {
  console.error("web:dev refuses to run with NODE_ENV=production.");
  process.exit(1);
}

async function main(): Promise<void> {
  const staticRoot = path.resolve(process.env.WEB_STATIC_DIR ?? "web/dist");
  const dataRoot = path.resolve(process.env.WEB_DEV_DATA ?? ".web-dev");
  fs.mkdirSync(dataRoot, { recursive: true });
  process.chdir(dataRoot);
  setMapDataDir(path.join(dataRoot, "data"));

  seedDevData();
  await seedDevMap();
  seedDevRequests();
  seedDevWorlds();

  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const app = createWebApp({
    client: installDevRestStub(createDevClient()),
    directory: createDevDirectory(),
    isReady: () => true,
    env: { ...process.env, WEB_DEV_LOGIN: "1", WEB_STATIC_DIR: staticRoot },
  });

  serve({ fetch: app.fetch, port }, (info) => {
    console.log(`[web:dev] http://localhost:${info.port}  (data: ${dataRoot})`);
    console.log(`[web:dev] guild ${DEV.guild}; dev users:`);
    for (const [name, id] of Object.entries(DEV.users)) console.log(`  ${name.padEnd(15)} ${id}`);
  });
}

main().catch((error) => {
  console.error("[web:dev] failed to start:", error);
  process.exit(1);
});
