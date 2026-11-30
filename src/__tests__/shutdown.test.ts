import { EventEmitter } from "events";
import { existsSync, mkdtempSync, mkdirSync, rmSync, statSync } from "fs";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, db, dbPath, docStore } from "../db";
import { createShutdownHandler, installShutdownHandlers } from "../shutdown";
import { createDevClient, createDevDirectory, DEV, seedDevData } from "../web/dev-fixtures";
import { startWebServer, stopWebServer } from "../web/server";

const originalCwd = process.cwd();
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "drama-shutdown-"));
  mkdirSync(join(dir, "data"), { recursive: true });
  process.chdir(dir);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  closeDb();
  process.chdir(originalCwd);
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function walSize(): number {
  const wal = `${dbPath()}-wal`;
  return existsSync(wal) ? statSync(wal).size : 0;
}

describe("shutdown", () => {
  it("stops schedulers, web server, and Discord client, checkpoints the WAL on db close, and exits 0", async () => {
    const store = docStore<{ hello: string }>("guild_config", "guild_id");
    store.put("g-shutdown", { hello: "world" });

    // Confirm writes are sitting in the WAL before shutdown
    expect(walSize()).toBeGreaterThan(0);

    const server = startWebServer(createDevClient(), {
      port: 0,
      directory: createDevDirectory(),
      isReady: () => true,
      env: { NODE_ENV: "test", WEB_STATIC_DIR: "/nonexistent" },
    });
    await new Promise<void>((resolve) => {
      if (server.listening) resolve();
      else server.once("listening", () => resolve());
    });

    const order: string[] = [];
    let exitCode: number | undefined;
    let resolveExit!: () => void;
    const exited = new Promise<void>((resolve) => (resolveExit = resolve));

    const fakeProc = new EventEmitter();
    const uninstall = installShutdownHandlers(
      {
        stopSchedulers: () => order.push("schedulers"),
        stopWebServer: async () => {
          await stopWebServer(server);
          order.push("web");
        },
        destroyClient: async () => {
          order.push("client");
        },
        closeDb: () => {
          closeDb();
          order.push("db");
        },
        exit: (code) => {
          exitCode = code;
          order.push(`exit:${code}`);
          resolveExit();
        },
      },
      fakeProc as unknown as Pick<NodeJS.Process, "on" | "off">
    );

    fakeProc.emit("SIGTERM");
    await exited;
    uninstall();

    expect(exitCode).toBe(0);
    expect(order).toEqual(["schedulers", "web", "client", "db", "exit:0"]);
    expect(server.listening).toBe(false);

    // WAL is empty or removed after shutdown
    expect(walSize()).toBe(0);

    // Written data is folded into drama.sqlite itself
    const check = new DatabaseSync(dbPath(), { readOnly: true });
    try {
      const row = check.prepare("SELECT data FROM guild_config WHERE guild_id = ?").get("g-shutdown") as
        | { data: string }
        | undefined;
      expect(row).toBeDefined();
      expect(JSON.parse(row!.data)).toEqual({ hello: "world" });
    } finally {
      check.close();
    }
  });

  it("handles SIGINT the same as SIGTERM", async () => {
    db().prepare("INSERT INTO meta (key, value) VALUES (?, ?)").run("sigint_key", "ok");
    expect(walSize()).toBeGreaterThan(0);

    let exitCode: number | undefined;
    let resolveExit!: () => void;
    const exited = new Promise<void>((resolve) => (resolveExit = resolve));

    const fakeProc = new EventEmitter();
    const uninstall = installShutdownHandlers(
      {
        stopSchedulers: () => {},
        stopWebServer: async () => {},
        destroyClient: async () => {},
        closeDb,
        exit: (code) => {
          exitCode = code;
          resolveExit();
        },
      },
      fakeProc as unknown as Pick<NodeJS.Process, "on" | "off">
    );

    fakeProc.emit("SIGINT");
    await exited;
    uninstall();

    expect(exitCode).toBe(0);
    expect(walSize()).toBe(0);
  });

  it("exits immediately on a second signal during shutdown", async () => {
    let releaseWeb!: () => void;
    const webPending = new Promise<void>((resolve) => (releaseWeb = resolve));
    const exitCalls: number[] = [];

    const handle = createShutdownHandler({
      stopSchedulers: () => {},
      stopWebServer: () => webPending,
      destroyClient: async () => {},
      closeDb,
      exit: (code) => exitCalls.push(code),
    });

    const first = handle("SIGTERM");
    // Second signal arrives before stopWebServer finishes
    await handle("SIGINT");

    expect(exitCalls).toEqual([1]);

    // Unblock pending promise so no dangling handles remain
    releaseWeb();
    await first;
  });

  it("stops the web server promptly even with an open SSE stream", async () => {
    seedDevData();
    const server = startWebServer(createDevClient(), {
      port: 0,
      directory: createDevDirectory(),
      isReady: () => true,
      env: { NODE_ENV: "test", WEB_DEV_LOGIN: "1", WEB_STATIC_DIR: "/nonexistent" },
    });
    await new Promise<void>((resolve) => {
      if (server.listening) resolve();
      else server.once("listening", () => resolve());
    });

    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    // Sign in and open an SSE stream
    const login = await fetch(`${base}/auth/dev-login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ userId: DEV.users.admin }),
    });
    expect(login.status).toBe(200);
    const cookie = login.headers.getSetCookie()[0].split(";")[0];

    const sse = await fetch(`${base}/api/events?guild=${DEV.guild}`, {
      headers: { Cookie: cookie },
    });
    expect(sse.status).toBe(200);
    const reader = sse.body!.getReader();
    const firstChunk = await reader.read();
    expect(firstChunk.done).toBe(false);

    const startedAt = Date.now();
    await stopWebServer(server, 2_000);
    const elapsedMs = Date.now() - startedAt;

    expect(server.listening).toBe(false);
    expect(elapsedMs).toBeLessThan(1_500);

    // Stream ends cleanly after shutdown
    await reader.cancel().catch(() => {});
  });

  it("still closes the database and exits 0 if client destroy fails or web stop times out", async () => {
    db().prepare("INSERT INTO meta (key, value) VALUES (?, ?)").run("resilient", "yes");
    expect(walSize()).toBeGreaterThan(0);

    const exitCalls: number[] = [];
    const handle = createShutdownHandler({
      stopSchedulers: () => {},
      stopWebServer: () => new Promise(() => {}), // never resolves
      destroyClient: async () => {
        throw new Error("discord error");
      },
      closeDb,
      exit: (code) => exitCalls.push(code),
      timeoutMs: 50,
    });

    await handle("SIGTERM");

    expect(exitCalls).toEqual([0]);
    expect(walSize()).toBe(0);
  });
});
