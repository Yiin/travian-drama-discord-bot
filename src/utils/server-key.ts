const HOSTNAME_LABEL = "[a-z0-9](?:[a-z0-9-]*[a-z0-9])?";
const SERVER_KEY_RE = new RegExp(`^${HOSTNAME_LABEL}(?:\\.${HOSTNAME_LABEL})*$`);
const RESERVED_KEYS = new Set(["www", "travian"]);

/**
 * Normalize a server key by removing protocol, path/query, and trailing
 * `.travian.com` (or accidental `.travian`) suffix.
 */
export function normalizeServerKey(input: string): string {
  let key = input.trim().toLowerCase();

  // Remove protocol if present
  key = key.replace(/^https?:\/\//, "");

  // Drop any path, query string, or fragment (e.g. /dorf1.php, /map.sql)
  key = key.replace(/[/?#].*$/, "");

  // Remove .travian.com (or accidental .travian) suffix if present
  key = key.replace(/\.travian(?:\.com)?$/, "");

  return key;
}

/**
 * Validate a server key format.
 * Accepts multi-label keys (e.g. ts31.x3.europe, ts5.x1.international)
 * as well as single-label Travian subdomains (e.g. finals).
 */
export function isValidServerKey(key: string): boolean {
  if (!SERVER_KEY_RE.test(key)) return false;
  if (RESERVED_KEYS.has(key)) return false;
  if (/\.(?:com|net|org)$/.test(key)) return false;
  return true;
}
