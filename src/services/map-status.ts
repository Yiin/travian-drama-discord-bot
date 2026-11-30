import fs from "fs";
import path from "path";

export type MapDownloadErrorKind =
  | "dns"
  | "timeout"
  | "http"
  | "network"
  | "empty"
  | "unknown";

export type MapDownloadStatus =
  | {
      status: "ok";
      updatedAt: string;
    }
  | {
      status: "error";
      errorKind: MapDownloadErrorKind;
      errorCode: string;
      firstFailedAt: string;
      lastAttemptAt: string;
    };

export type MapStatusStore = Record<string, MapDownloadStatus>;

export interface ClassifiedMapError {
  kind: MapDownloadErrorKind;
  code: string;
}

const DNS_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "EAI_NONAME", "ENODATA", "ESERVFAIL"]);
const TIMEOUT_CODES = new Set(["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT"]);
const NETWORK_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  "EPROTO",
  "CERT_HAS_EXPIRED",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

function getStatusPath(): string {
  return path.join(process.cwd(), "data", "maps", "status.json");
}

function loadStatusStore(): MapStatusStore {
  const filePath = getStatusPath();
  if (!fs.existsSync(filePath)) return {};
  try {
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as MapStatusStore)
      : {};
  } catch {
    return {};
  }
}

function saveStatusStore(store: MapStatusStore): void {
  const filePath = getStatusPath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2));
  fs.renameSync(tmpPath, filePath);
}

/** Classify a map.sql download failure into a short kind + code for status storage and one-line logs. */
export function classifyMapError(error: unknown): ClassifiedMapError {
  const code =
    error && typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : undefined;
  const message = error instanceof Error ? error.message : String(error ?? "");

  if (code && DNS_CODES.has(code)) {
    return { kind: "dns", code };
  }
  const dnsMatch = message.match(/\b(ENOTFOUND|EAI_AGAIN|EAI_NONAME|ENODATA|ESERVFAIL)\b/);
  if (dnsMatch) {
    return { kind: "dns", code: dnsMatch[1] };
  }

  if ((code && TIMEOUT_CODES.has(code)) || /timed out|\bETIMEDOUT\b/i.test(message)) {
    return { kind: "timeout", code: code ?? "TIMEOUT" };
  }

  const httpMatch = message.match(/\bHTTP\s+(\d{3})\b/i);
  if (httpMatch) {
    return { kind: "http", code: `HTTP ${httpMatch[1]}` };
  }

  if (code && NETWORK_CODES.has(code)) {
    return { kind: "network", code };
  }
  const networkMatch = message.match(/\b(ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH)\b/);
  if (networkMatch) {
    return { kind: "network", code: networkMatch[1] };
  }

  if (/No villages parsed/i.test(message)) {
    return { kind: "empty", code: "EMPTY" };
  }

  const fallback = code || message.split("\n")[0].trim().slice(0, 80) || "UNKNOWN";
  return { kind: "unknown", code: fallback };
}

/** Format an ISO timestamp as a UTC calendar date (`YYYY-MM-DD`). */
export function formatStatusDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso.slice(0, 10);
  return parsed.toISOString().slice(0, 10);
}

export function recordMapDownloadSuccess(
  serverKey: string,
  now: Date = new Date(),
): Extract<MapDownloadStatus, { status: "ok" }> {
  const store = loadStatusStore();
  const entry: Extract<MapDownloadStatus, { status: "ok" }> = {
    status: "ok",
    updatedAt: now.toISOString(),
  };
  store[serverKey] = entry;
  saveStatusStore(store);
  return entry;
}

export function recordMapDownloadFailure(
  serverKey: string,
  error: unknown,
  now: Date = new Date(),
): Extract<MapDownloadStatus, { status: "error" }> {
  const store = loadStatusStore();
  const prev = store[serverKey];
  const nowIso = now.toISOString();
  const classified = classifyMapError(error);
  const entry: Extract<MapDownloadStatus, { status: "error" }> = {
    status: "error",
    errorKind: classified.kind,
    errorCode: classified.code,
    firstFailedAt: prev?.status === "error" ? prev.firstFailedAt : nowIso,
    lastAttemptAt: nowIso,
  };
  store[serverKey] = entry;
  saveStatusStore(store);
  return entry;
}

export function getMapDownloadStatus(serverKey: string): MapDownloadStatus | null {
  const store = loadStatusStore();
  return store[serverKey] ?? null;
}

/** Returns the UTC date (`YYYY-MM-DD`) a server started failing, or null if healthy or unknown. */
export function getUnreachableSince(serverKey: string | undefined): string | null {
  if (!serverKey) return null;
  const entry = getMapDownloadStatus(serverKey);
  if (!entry || entry.status !== "error") return null;
  return formatStatusDate(entry.firstFailedAt);
}
