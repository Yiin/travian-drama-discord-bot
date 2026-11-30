import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type BrowserContext, type Page } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "../..");
export const REVIEW_DIR = path.join(REPO_ROOT, ".review", "wd-e2e");

/** Mirrors `DEV` in `src/web/dev-fixtures.ts`. */
export const DEV = {
  guild: "100000000000000001",
  otherGuild: "100000000000000002",
  confeds: { main: "main", bbctm: "c1" },
  users: {
    plain: "400000000000000001",
    requester: "400000000000000002",
    manager: "400000000000000003",
    admin: "400000000000000004",
    owner: "400000000000000005",
  },
} as const;

export const MAIN_BASE = `/g/${DEV.guild}/main`;
export const GUILD_BASE = `/g/${DEV.guild}`;

/** Signs a browser context in through `POST /auth/dev-login` (design D11). */
export async function devLogin(context: BrowserContext, baseURL: string, userId: string): Promise<void> {
  const res = await context.request.post(`${baseURL}/auth/dev-login`, {
    headers: { Origin: baseURL, "Content-Type": "application/json" },
    data: { userId },
  });
  expect(res.status(), `dev-login failed for ${userId}`).toBe(200);
}

/** Signs out the browser context so subsequent visits are anonymous. */
export async function devLogout(context: BrowserContext, baseURL: string): Promise<void> {
  await context.request.post(`${baseURL}/auth/logout`, {
    headers: { Origin: baseURL },
  });
}

/** Waits until the header LiveDot reports an open SSE stream (`ready` received). */
export async function waitForLive(page: Page): Promise<void> {
  await expect(page.locator('[data-live-status="live"]')).toBeVisible({ timeout: 15_000 });
}

/** Formats `now + offsetMinutes` in UTC as `HH:MM:SS` (or `HH:MM`). */
export function futureUtcTime(offsetMinutes: number, withSeconds = true): string {
  const d = new Date(Date.now() + offsetMinutes * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const base = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return withSeconds ? `${base}:${pad(d.getUTCSeconds())}` : base;
}

export interface CapturedShot {
  file: string;
  label: string;
  route: string;
  scrollWidth: number;
  innerWidth: number;
  overflowPx: number;
}

const capturedShots: CapturedShot[] = [];

export function resetReviewDir(): void {
  fs.mkdirSync(REVIEW_DIR, { recursive: true });
  capturedShots.length = 0;
}

/** Captures a 390 px screenshot into `.review/wd-e2e/` and records horizontal overflow metrics. */
export async function captureMobileShot(page: Page, slug: string, label: string): Promise<CapturedShot> {
  fs.mkdirSync(REVIEW_DIR, { recursive: true });
  const file = `${slug}.png`;
  const fullPath = path.join(REVIEW_DIR, file);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.screenshot({ path: fullPath, fullPage: true });
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    route: window.location.pathname + window.location.search,
  }));
  const shot: CapturedShot = {
    file,
    label,
    route: dims.route,
    scrollWidth: dims.scrollWidth,
    innerWidth: dims.innerWidth,
    overflowPx: Math.max(0, dims.scrollWidth - dims.innerWidth),
  };
  capturedShots.push(shot);
  return shot;
}

/** Writes `.review/wd-e2e/index.html` listing every captured 390 px screenshot. */
export function writeReviewGallery(): void {
  if (capturedShots.length === 0) return;
  fs.mkdirSync(REVIEW_DIR, { recursive: true });
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const cards = capturedShots
    .map(
      (s) => `
      <figure class="card">
        <figcaption>
          <div class="title">${esc(s.label)}</div>
          <div class="meta">
            <code>${esc(s.route)}</code>
            <span class="${s.overflowPx > 0 ? "warn" : "ok"}">${s.overflowPx > 0 ? `overflow +${s.overflowPx}px` : `${s.innerWidth}px ok`}</span>
          </div>
        </figcaption>
        <a href="${esc(s.file)}" target="_blank"><img src="${esc(s.file)}" alt="${esc(s.label)}" loading="lazy" /></a>
      </figure>`,
    )
    .join("\n");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>WD-E2E 390px Review Screenshots</title>
  <style>
    body { margin: 0; padding: 24px; font: 14px/1.5 system-ui, sans-serif; background: #0f1115; color: #eef2f6; }
    h1 { margin: 0 0 8px; font-size: 20px; }
    p { margin: 0 0 24px; color: #9aa4b2; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(390px, 1fr)); gap: 20px; align-items: start; }
    .card { margin: 0; background: #171a21; border: 1px solid #262b36; border-radius: 10px; overflow: hidden; }
    figcaption { padding: 10px 12px; border-bottom: 1px solid #262b36; }
    .title { font-weight: 600; }
    .meta { display: flex; justify-content: space-between; gap: 8px; margin-top: 4px; font-size: 12px; color: #9aa4b2; }
    code { color: #cbd5e1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ok { color: #4ade80; flex-shrink: 0; }
    .warn { color: #f87171; font-weight: 600; flex-shrink: 0; }
    img { display: block; width: 100%; height: auto; }
  </style>
</head>
<body>
  <h1>WD-E2E 390 px Mobile Screenshots</h1>
  <p>${capturedShots.length} screens captured at 390×844 viewport against <code>web:dev</code>.</p>
  <div class="grid">${cards}</div>
</body>
</html>
`;
  fs.writeFileSync(path.join(REVIEW_DIR, "index.html"), html, "utf-8");
  fs.writeFileSync(path.join(REVIEW_DIR, "manifest.json"), JSON.stringify(capturedShots, null, 2), "utf-8");
}
