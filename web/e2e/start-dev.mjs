import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
const port = process.env.E2E_PORT ?? "3100";
const baseUrl = `http://localhost:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "drama-e2e-"));

const child = spawn(
  path.join(repoRoot, "node_modules/.bin/ts-node"),
  [path.join(repoRoot, "src/web/dev-server.ts")],
  {
    cwd: repoRoot,
    stdio: "inherit",
    env: {
      ...process.env,
      PORT: port,
      WEB_BASE_URL: baseUrl,
      WEB_DEV_DATA: dataDir,
      WEB_STATIC_DIR: path.join(repoRoot, "web/dist"),
      NODE_ENV: "development",
    },
  },
);

let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  fs.rmSync(dataDir, { recursive: true, force: true });
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    child.kill(sig);
    cleanup();
    process.exit(0);
  });
}

child.on("exit", (code) => {
  cleanup();
  process.exit(code ?? 0);
});
