/**
 * Reads a troop or resource amount as people type it: `1200`, `1,200`, `1 200`,
 * `1.2k`, `500k`, `1,5M`. Returns null for anything else.
 *
 * The server's own parser (`parseTroopCount`) only strips separators, so it reads
 * `1.2k` as 12. The web sends the number this returns, never the raw text.
 */
export function parseAmount(raw: string): number | null {
  const text = raw.trim().toLowerCase().replace(/\s+/g, "");
  if (!text) return null;
  const short = /^(\d+(?:[.,]\d+)?)([km])$/.exec(text);
  if (short) {
    const value = Number(short[1].replace(",", ".")) * (short[2] === "k" ? 1_000 : 1_000_000);
    return Number.isFinite(value) && value >= 1 ? Math.round(value) : null;
  }
  if (!/^\d{1,3}(?:[,.]\d{3})*$|^\d+$/.test(text)) return null;
  const value = Number(text.replace(/[,.]/g, ""));
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}
