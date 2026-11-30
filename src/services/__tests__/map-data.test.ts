import { EventEmitter } from "events";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from "fs";
import https from "https";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SAMPLE_SQL =
  "INSERT INTO `x_world` VALUES (203,2,200,6,50521,'Capital',855,'PlayerOne',15,'Ally',450,NULL,TRUE,NULL,NULL,NULL);\n";

const originalCwd = process.cwd();
let dir: string;

function mockHttpsSuccess(body: string, statusCode = 200) {
  return vi.spyOn(https, "get").mockImplementation(((_url: unknown, _opts: unknown, cb?: unknown) => {
    const callback = (typeof _opts === "function" ? _opts : cb) as (res: EventEmitter & { statusCode?: number; resume: () => void }) => void;
    const req = new EventEmitter() as EventEmitter & { destroy: (err?: Error) => void };
    req.destroy = (err?: Error) => {
      if (err) req.emit("error", err);
    };
    const res = new EventEmitter() as EventEmitter & { statusCode?: number; resume: () => void };
    res.statusCode = statusCode;
    res.resume = vi.fn();
    queueMicrotask(() => {
      callback(res);
      if (statusCode === 200) {
        res.emit("data", body);
        res.emit("end");
      }
    });
    return req as unknown as ReturnType<typeof https.get>;
  }) as typeof https.get);
}

function mockHttpsFailure(error: Error) {
  return vi.spyOn(https, "get").mockImplementation((() => {
    const req = new EventEmitter() as EventEmitter & { destroy: (err?: Error) => void };
    req.destroy = vi.fn();
    queueMicrotask(() => {
      req.emit("error", error);
    });
    return req as unknown as ReturnType<typeof https.get>;
  }) as typeof https.get);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "drama-map-"));
  mkdirSync(join(dir, "data"));
  process.chdir(dir);
  vi.resetModules();
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
  process.chdir(originalCwd);
});

describe("ensureMapData and updateMapData", () => {
  it("downloads and queries single-label servers like finals", async () => {
    const spy = mockHttpsSuccess(SAMPLE_SQL);
    const mapData = await import("../map-data");

    expect(await mapData.ensureMapData("finals")).toBe(true);
    expect(spy).toHaveBeenCalledWith("https://finals.travian.com/map.sql", expect.any(Object), expect.any(Function));

    const village = await mapData.getVillageAt("finals", 2, 200);
    expect(village?.villageName).toBe("Capital");
    expect(village?.playerName).toBe("PlayerOne");
  });

  it("returns false when no cache exists and download fails", async () => {
    mockHttpsFailure(new Error("getaddrinfo ENOTFOUND missing.travian.com"));
    const mapData = await import("../map-data");

    expect(await mapData.ensureMapData("missing")).toBe(false);
  });

  it("falls back to stale cached DB when refresh fails and throttles retries", async () => {
    const okSpy = mockHttpsSuccess(SAMPLE_SQL);
    const mapData = await import("../map-data");

    // Initial download populates disk + cache
    expect(await mapData.ensureMapData("ts31.x3.europe")).toBe(true);
    expect(okSpy).toHaveBeenCalledTimes(1);

    // Simulate restart with a stale (>24h old) DB on disk and Travian unreachable
    vi.resetModules();
    vi.restoreAllMocks();
    writeFileSync(
      join(dir, "data", "maps", "ts31_x3_europe.meta.json"),
      JSON.stringify({ lastUpdated: Date.now() - 48 * 60 * 60 * 1000 })
    );
    const failSpy = mockHttpsFailure(new Error("getaddrinfo ENOTFOUND ts31.x3.europe.travian.com"));
    const freshMapData = await import("../map-data");

    // First call attempts refresh, fails, falls back to cached DB
    expect(await freshMapData.ensureMapData("ts31.x3.europe")).toBe(true);
    expect(failSpy).toHaveBeenCalledTimes(1);

    // Second call within cooldown uses cached DB without hitting network again
    expect(await freshMapData.ensureMapData("ts31.x3.europe")).toBe(true);
    expect(failSpy).toHaveBeenCalledTimes(1);

    // Cached village data is still queryable
    const village = await freshMapData.getVillageAt("ts31.x3.europe", 2, 200);
    expect(village?.villageName).toBe("Capital");
  });

  it("does not overwrite cached DB when map.sql parses zero villages", async () => {
    mockHttpsSuccess(SAMPLE_SQL);
    const mapData = await import("../map-data");
    expect(await mapData.ensureMapData("finals")).toBe(true);

    // Simulate a maintenance HTML page returning HTTP 200
    vi.restoreAllMocks();
    mockHttpsSuccess("<html><body>Maintenance</body></html>", 200);

    await expect(mapData.updateMapData("finals")).rejects.toThrow("No villages parsed");

    const village = await mapData.getVillageAt("finals", 2, 200);
    expect(village?.villageName).toBe("Capital");
  });

  it("records map download ok and error status on disk", async () => {
    mockHttpsFailure(new Error("getaddrinfo ENOTFOUND dead.travian.com"));
    const mapData = await import("../map-data");
    const mapStatus = await import("../map-status");

    expect(await mapData.ensureMapData("dead")).toBe(false);
    const failed = mapStatus.getMapDownloadStatus("dead");
    expect(failed?.status).toBe("error");
    if (failed?.status === "error") {
      expect(failed.errorKind).toBe("dns");
      expect(failed.errorCode).toBe("ENOTFOUND");
    }

    vi.restoreAllMocks();
    mockHttpsSuccess(SAMPLE_SQL);
    expect(await mapData.ensureMapData("dead")).toBe(true);
    expect(mapStatus.getMapDownloadStatus("dead")?.status).toBe("ok");
  });

  it("uses <cwd>/data/maps by default and redirects when setMapDataDir is called", async () => {
    const mapData = await import("../map-data");
    const defaultMapsDir = join(dir, "data", "maps");
    expect(mapData.getMapsDir()).toBe(defaultMapsDir);

    mockHttpsSuccess(SAMPLE_SQL);
    expect(await mapData.ensureMapData("finals")).toBe(true);
    expect(existsSync(join(defaultMapsDir, "finals.db"))).toBe(true);
    expect(existsSync(join(defaultMapsDir, "finals.meta.json"))).toBe(true);

    const otherRoot = mkdtempSync(join(tmpdir(), "drama-map-override-"));
    const otherDataDir = join(otherRoot, "data");
    mapData.setMapDataDir(otherDataDir);
    try {
      expect(mapData.getMapsDir()).toBe(join(otherDataDir, "maps"));
      // Cache was cleared on redirect, so the DB written to <cwd>/data/maps is not returned here.
      expect(await mapData.getVillageAt("finals", 2, 200)).toBeNull();

      expect(await mapData.ensureMapData("ts31.x3.europe")).toBe(true);
      expect(existsSync(join(otherDataDir, "maps", "ts31_x3_europe.db"))).toBe(true);
      expect(existsSync(join(defaultMapsDir, "ts31_x3_europe.db"))).toBe(false);
    } finally {
      mapData.setMapDataDir(null);
    }

    expect(mapData.getMapsDir()).toBe(defaultMapsDir);
    expect((await mapData.getVillageAt("finals", 2, 200))?.villageName).toBe("Capital");
  });
});
