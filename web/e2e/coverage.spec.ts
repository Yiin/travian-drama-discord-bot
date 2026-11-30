import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { COVERAGE_ROWS, type CoverageRole, type CoverageRow } from "./coverage";
import { DEV, devLogin, GUILD_BASE, MAIN_BASE } from "./helpers";

/**
 * Coverage spec (design "Test plan" item 8, bead travian-drama-discord-bot-iib).
 * Walks every non-excluded row of `web/e2e/coverage.ts` and fails if any row
 * lacks a check or if its web control is missing from the rendered page.
 */

type CheckFn = (page: Page, baseURL: string) => Promise<void>;

const rowById = new Map<string, CoverageRow>(COVERAGE_ROWS.map((r) => [r.id, r]));
const checkedIds = new Set<string>();

async function verifyRow(id: string, fn: () => Promise<void>): Promise<void> {
  const row = rowById.get(id);
  if (!row) throw new Error(`Unknown coverage row id: ${id}`);
  if (row.excluded) throw new Error(`Row ${id} is marked excluded and should not be verified as present`);
  await test.step(`${row.discord} -> ${row.webControl}`, async () => {
    await fn();
  });
  checkedIds.add(id);
}

test.describe.serial("coverage table check", () => {
  const contexts = new Map<CoverageRole, BrowserContext>();
  const pages = new Map<CoverageRole, Page>();

  async function pageFor(browser: Browser, baseURL: string, role: CoverageRole): Promise<Page> {
    let page = pages.get(role);
    if (page) return page;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: "UTC" });
    await devLogin(ctx, baseURL, DEV.users[role]);
    page = await ctx.newPage();
    contexts.set(role, ctx);
    pages.set(role, page);
    return page;
  }

  test.beforeAll(async ({ browser, baseURL }) => {
    const url = baseURL!;
    const ctx = await browser.newContext();
    await devLogin(ctx, url, DEV.users.admin);
    const headers = { Origin: url, "Content-Type": "application/json" };

    // Ensure standalone runs have push stats, defense stats, a history row, and a reminder to inspect.
    const pushStats = (await (await ctx.request.get(`${url}/api${MAIN_BASE}/push-stats`)).json()) as unknown[];
    if (pushStats.length === 0) {
      await ctx.request.post(`${url}/api${MAIN_BASE}/pushes/1/sent`, {
        headers,
        data: { amount: 100_000 },
      });
    }

    const leaderboard = (await (
      await ctx.request.get(`${url}/api${MAIN_BASE}/stats/leaderboard`)
    ).json()) as { entries: unknown[] };
    if (leaderboard.entries.length === 0) {
      await ctx.request.post(`${url}/api${MAIN_BASE}/stats/adjust`, {
        headers,
        data: { coords: "12|-34", troops: 500 },
      });
    }

    const reminders = (await (await ctx.request.get(`${url}/api${GUILD_BASE}/reminders`)).json()) as {
      reminders: unknown[];
    };
    if (reminders.reminders.length === 0) {
      await ctx.request.post(`${url}/api${GUILD_BASE}/reminders`, {
        headers,
        data: {
          text: "Coverage check reminder",
          channelId: "300000000000000001",
          every: 60,
          from: "08:00",
          to: "22:00",
        },
      });
    }

    const history = (await (await ctx.request.get(`${url}/api${MAIN_BASE}/history`)).json()) as unknown[];
    if (history.length === 0) {
      await ctx.request.post(`${url}/api${MAIN_BASE}/stack/1/sent`, {
        headers,
        data: { troops: 100 },
      });
    }

    await ctx.close();
  });

  test.afterAll(async () => {
    for (const ctx of contexts.values()) await ctx.close();
  });

  test("stack queue controls", async ({ browser, baseURL }) => {
    const url = baseURL!;
    const page = await pageFor(browser, url, "manager");

    // Verify home quick buttons too
    await page.goto(`${url}${MAIN_BASE}`);
    await expect(page.getByRole("link", { name: "Request stack" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Call def" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Request push" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Request scout" })).toBeVisible();

    await page.goto(`${url}${MAIN_BASE}/stack`);
    await expect(page.getByRole("heading", { name: "Stack queue" })).toBeVisible();

    await verifyRow("cmd-stack-list", async () => {
      await expect(page.getByRole("button", { name: "Refresh Discord panel" })).toBeVisible();
    });

    await verifyRow("cmd-stack-request", async () => {
      await expect(page.getByRole("button", { name: "Request stack" })).toBeVisible();
    });

    await verifyRow("comp-request-def", async () => {
      await page.getByRole("button", { name: "Request stack" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByLabel("Coordinates")).toBeVisible();
      await expect(dialog.getByLabel("Troops needed")).toBeVisible();
      await expect(dialog.getByLabel("Note")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });

    const firstRow = page.locator("ol[aria-label='Stack queue'] article").first();

    await verifyRow("cmd-stack-sent", async () => {
      await firstRow.getByRole("button", { name: "Report sent" }).click();
      await expect(firstRow.getByLabel("Troops sent")).toBeVisible();
      await expect(firstRow.locator('form button[type="submit"]')).toBeVisible();
    });

    await verifyRow("comp-sent-troops", async () => {
      await firstRow.getByRole("button", { name: "Sent for someone else" }).click();
      await expect(firstRow.getByPlaceholder("Search members or accounts")).toBeVisible();
      await firstRow.getByRole("button", { name: "Close" }).click();
    });

    await verifyRow("comp-stack-panel-edit", async () => {
      await expect(firstRow.getByRole("button", { name: /^More for #/ })).toBeVisible();
    });

    await verifyRow("cmd-stack-move", async () => {
      await expect(firstRow.getByRole("button", { name: /^Reorder #/ })).toBeVisible();
    });

    await verifyRow("comp-stack-up-down", async () => {
      await firstRow.getByRole("button", { name: /^More for #/ }).click();
      await expect(page.getByRole("menuitem", { name: "Move to position…" })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: /Move to (top|end)/ })).toBeVisible();
      await page.keyboard.press("Escape");
    });

    await verifyRow("cmd-stack-edit", async () => {
      await firstRow.getByRole("button", { name: /^More for #/ }).click();
      await expect(page.getByRole("menuitem", { name: "Edit" })).toBeVisible();
      await page.keyboard.press("Escape");
    });

    await verifyRow("comp-stack-edit", async () => {
      await firstRow.getByRole("button", { name: /^More for #/ }).click();
      await page.getByRole("menuitem", { name: "Edit" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByLabel("Troops needed")).toBeVisible();
      await expect(dialog.getByLabel("Troops sent")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });

    await verifyRow("cmd-stack-remove", async () => {
      await firstRow.getByRole("button", { name: /^More for #/ }).click();
      await expect(page.getByRole("menuitem", { name: "Remove" })).toBeVisible();
      await page.keyboard.press("Escape");
    });

    await verifyRow("comp-stack-delete", async () => {
      await firstRow.getByRole("button", { name: /^More for #/ }).click();
      await page.getByRole("menuitem", { name: "Remove" }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog.getByRole("button", { name: "Remove" })).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Cancel" })).toBeVisible();
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
    });
  });

  test("def call controls", async ({ browser, baseURL }) => {
    const url = baseURL!;
    const page = await pageFor(browser, url, "manager");
    await page.goto(`${url}${MAIN_BASE}/def-calls`);
    await expect(page.getByRole("heading", { name: "Def calls" })).toBeVisible();

    await verifyRow("cmd-def-request", async () => {
      await expect(page.getByRole("button", { name: "Call def" })).toBeVisible();
    });

    await verifyRow("comp-defcall-request", async () => {
      await page.getByRole("button", { name: "Call def" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByLabel("Coordinates")).toBeVisible();
      await expect(dialog.getByLabel("Landing time")).toBeVisible();
      await expect(dialog.getByLabel("Troops needed")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });

    // Open seeded def call #1 (has contributor Kestrel)
    const callRow = page.locator("article", { hasText: "Bramble Keep" }).first();
    await callRow.getByRole("button", { name: /Details/i }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();

    await verifyRow("cmd-def-sent", async () => {
      await expect(sheet.getByLabel("Troops sent")).toBeVisible();
      await expect(sheet.getByRole("button", { name: "Report sent" })).toBeVisible();
    });

    await verifyRow("comp-defcall-sent", async () => {
      await sheet.getByRole("button", { name: "Sent for someone else" }).click();
      await expect(sheet.getByPlaceholder("Search members or accounts")).toBeVisible();
    });

    await verifyRow("cmd-def-edit", async () => {
      await expect(sheet.getByRole("button", { name: /Change Kestrel's total/i })).toBeVisible();
    });

    await verifyRow("comp-defcall-edit", async () => {
      await sheet.getByRole("button", { name: /Change Kestrel's total/i }).click();
      await expect(sheet.getByLabel(/New total for Kestrel/)).toBeVisible();
      await sheet.getByRole("button", { name: "Cancel" }).click();
    });

    await verifyRow("cmd-def-close", async () => {
      await expect(sheet.getByRole("button", { name: "Close call" })).toBeVisible();
    });

    await verifyRow("comp-defcall-close", async () => {
      await sheet.getByRole("button", { name: "Close call" }).click();
      const confirm = page.getByRole("alertdialog", { name: /Close def call/i });
      await expect(confirm.getByRole("button", { name: "Close call" })).toBeVisible();
      await confirm.getByRole("button", { name: "Cancel" }).click();
    });

    await page.keyboard.press("Escape");
  });

  test("push and push stats controls", async ({ browser, baseURL }) => {
    const url = baseURL!;
    const mgr = await pageFor(browser, url, "manager");
    await mgr.goto(`${url}${MAIN_BASE}/push`);
    await expect(mgr.getByRole("heading", { name: "Pushes" })).toBeVisible();

    await verifyRow("cmd-push-request", async () => {
      await mgr.getByRole("button", { name: "Request push" }).click();
      const dialog = mgr.getByRole("dialog");
      await expect(dialog.getByLabel("Coordinates")).toBeVisible();
      await expect(dialog.getByLabel("Resources needed")).toBeVisible();
      await mgr.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });

    const pushRow = mgr.locator("article", { hasText: "Capital" }).first();
    await pushRow.getByRole("button", { name: /Details/i }).click();
    const sheet = mgr.getByRole("dialog");
    await expect(sheet).toBeVisible();

    await verifyRow("cmd-push-sent", async () => {
      await expect(sheet.getByLabel("Resources sent")).toBeVisible();
      await expect(sheet.getByRole("button", { name: "Report sent" })).toBeVisible();
    });

    await verifyRow("comp-push-sent", async () => {
      await sheet.getByRole("button", { name: "Sent for someone else" }).click();
      await expect(sheet.getByPlaceholder("Search members or accounts")).toBeVisible();
    });

    await verifyRow("cmd-push-edit", async () => {
      await expect(sheet.getByRole("button", { name: "Edit how much this push needs" })).toBeVisible();
    });

    await verifyRow("comp-push-edit", async () => {
      await sheet.getByRole("button", { name: "Edit how much this push needs" }).click();
      const dlg = mgr.getByRole("dialog", { name: /Edit push/i });
      await expect(dlg.getByLabel("Resources needed")).toBeVisible();
      await dlg.getByRole("button", { name: "Cancel" }).click();
    });

    await verifyRow("comp-push-all-senders", async () => {
      await expect(sheet.getByText("Sent so far")).toBeVisible();
      await expect(sheet.getByText("Bram")).toBeVisible();
    });

    await verifyRow("cmd-push-contributor-edit", async () => {
      await expect(sheet.getByRole("button", { name: /Change Bram's total/i })).toBeVisible();
    });

    await verifyRow("cmd-push-contributor-transfer", async () => {
      await sheet.getByRole("button", { name: "Transfer" }).click();
      const dlg = mgr.getByRole("dialog", { name: "Transfer a contribution" });
      await expect(dlg.getByLabel("From")).toBeVisible();
      await expect(dlg.getByLabel("To")).toBeVisible();
      await dlg.getByRole("button", { name: "Cancel" }).click();
    });

    const pushCloseBtn = sheet.getByRole("button", { name: "Close", exact: true }).last();
    await verifyRow("cmd-push-close", async () => {
      await expect(pushCloseBtn).toBeVisible();
    });

    await verifyRow("comp-push-close", async () => {
      await pushCloseBtn.click();
      const confirm = mgr.getByRole("alertdialog", { name: /Close push/i });
      await expect(confirm.getByRole("button", { name: "Close push" })).toBeVisible();
      await confirm.getByRole("button", { name: "Cancel" }).click();
    });

    await verifyRow("cmd-push-delete", async () => {
      await sheet.getByRole("button", { name: "Delete" }).click();
      const confirm = mgr.getByRole("alertdialog", { name: /Delete push/i });
      await expect(confirm.getByRole("button", { name: "Delete for good" })).toBeVisible();
      await confirm.getByRole("button", { name: "Cancel" }).click();
    });

    await mgr.keyboard.press("Escape");

    // Push stats as admin (shows Set total & Transfer total)
    const admin = await pageFor(browser, url, "admin");
    await admin.goto(`${url}${MAIN_BASE}/push`);
    await admin.getByRole("tab", { name: "Push stats" }).click();

    await verifyRow("cmd-push-stats-leaderboard", async () => {
      await expect(admin.locator("table tbody tr").first()).toBeVisible();
    });

    await verifyRow("cmd-push-stats-player", async () => {
      await admin.locator("table tbody tr").first().click();
      const playerSheet = admin.getByRole("dialog");
      await expect(playerSheet.getByText("By village")).toBeVisible();
    });

    const playerSheet = admin.getByRole("dialog");
    await verifyRow("cmd-push-stats-edit", async () => {
      await expect(playerSheet.getByRole("button", { name: "Set total" })).toBeVisible();
    });

    await verifyRow("cmd-push-stats-transfer", async () => {
      await expect(playerSheet.getByRole("button", { name: "Transfer total" })).toBeVisible();
    });
    await admin.keyboard.press("Escape");
  });

  test("scout controls", async ({ browser, baseURL }) => {
    const url = baseURL!;
    const page = await pageFor(browser, url, "manager");
    await page.goto(`${url}${MAIN_BASE}/scout`);
    await expect(page.getByRole("heading", { name: "Scouts" })).toBeVisible();

    await verifyRow("cmd-scout-request", async () => {
      await page.getByRole("button", { name: "Request scout" }).click();
      const dlg = page.getByRole("dialog");
      await expect(dlg.getByLabel("Coordinates")).toBeVisible();
      await expect(dlg.getByLabel("What to look for")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dlg).toBeHidden();
    });

    const openScout = page.locator("article").first();
    await expect(openScout).toBeVisible();

    await verifyRow("comp-scout-going", async () => {
      await openScout.getByRole("button", { name: /I'm going|Change my time/ }).click();
      const dlg = page.getByRole("dialog");
      await expect(dlg.getByLabel("Scouts land at")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dlg).toBeHidden();
    });

    await verifyRow("cmd-scout-result", async () => {
      await expect(openScout.getByRole("button", { name: "Post result" })).toBeVisible();
    });

    await verifyRow("comp-scout-result", async () => {
      await openScout.getByRole("button", { name: "Post result" }).click();
      const dlg = page.getByRole("dialog");
      await expect(dlg.getByLabel("Report link")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dlg).toBeHidden();
    });
  });

  test("defense stats controls", async ({ browser, baseURL }) => {
    const url = baseURL!;
    const page = await pageFor(browser, url, "admin");
    await page.goto(`${url}${MAIN_BASE}/stats`);
    await expect(page.getByRole("heading", { name: "Stats", exact: true })).toBeVisible();

    await verifyRow("cmd-stats-leaderboard", async () => {
      await expect(page.getByRole("tab", { name: "Leaderboard" })).toHaveAttribute("aria-selected", "true");
      await expect(page.locator("main")).toContainText(/Troops|Leaderboard/);
    });

    await verifyRow("cmd-stats-add", async () => {
      await page.getByRole("button", { name: "Adjust stats" }).click();
      const dlg = page.getByRole("dialog");
      await expect(dlg.getByLabel("Village coordinates")).toBeVisible();
      await expect(dlg.getByLabel("Troops")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dlg).toBeHidden();
    });

    await verifyRow("cmd-stats-reset", async () => {
      await expect(page.getByRole("button", { name: "Reset stats" })).toBeVisible();
    });

    await verifyRow("comp-stats-reset", async () => {
      await page.getByRole("button", { name: "Reset stats" }).click();
      const dlg = page.getByRole("alertdialog");
      await expect(dlg.getByRole("button", { name: "Reset stats" })).toBeVisible();
      await expect(dlg.getByRole("button", { name: "Cancel" })).toBeVisible();
      await dlg.getByRole("button", { name: "Cancel" }).click();
      await expect(dlg).toBeHidden();
    });

    await page.getByRole("tab", { name: "Member" }).click();
    await verifyRow("cmd-stats-me", async () => {
      await expect(page.getByText("Troops sent", { exact: true })).toBeVisible();
    });
    await verifyRow("cmd-stats-user", async () => {
      await expect(page.locator("#stats-member")).toBeVisible();
    });

    await page.getByRole("tab", { name: "Villages" }).click();
    await verifyRow("cmd-stats-stacks", async () => {
      await expect(page.locator("table tbody tr").first()).toBeVisible();
    });
    await verifyRow("cmd-stats-village", async () => {
      await page.locator("table tbody tr").first().click();
      await expect(page.getByText("Troops received")).toBeVisible();
    });

    await page.getByRole("tab", { name: "Players" }).click();
    await verifyRow("cmd-stats-players", async () => {
      await expect(page.getByRole("heading", { name: "Linked accounts" })).toBeVisible();
    });
    await verifyRow("cmd-stats-player", async () => {
      await page.locator("table tbody tr", { hasText: "Kestrel" }).click();
      await expect(page.getByText("Defense received").first()).toBeVisible();
    });
  });

  test("accounts and sitters controls", async ({ browser, baseURL }) => {
    const url = baseURL!;
    const admin = await pageFor(browser, url, "admin");
    await admin.goto(`${url}${GUILD_BASE}/accounts`);
    await expect(admin.getByRole("heading", { name: "Accounts", exact: true })).toBeVisible();

    await verifyRow("cmd-account-link", async () => {
      await expect(admin.getByRole("heading", { name: "Link another member" })).toBeVisible();
      await expect(admin.getByRole("button", { name: "Change" })).toBeVisible();
    });

    await verifyRow("cmd-account-unlink", async () => {
      await expect(admin.getByRole("button", { name: "Unlink" })).toBeVisible();
    });

    await verifyRow("cmd-account-rename", async () => {
      await admin.getByRole("button", { name: "Actions for Kestrel" }).click();
      await expect(admin.getByRole("menuitem", { name: "Rename account" })).toBeVisible();
      await admin.keyboard.press("Escape");
    });

    await verifyRow("cmd-account-reminder", async () => {
      await expect(admin.getByRole("button", { name: "Post account reminder" })).toBeVisible();
    });

    await verifyRow("comp-setup-reminder", async () => {
      await admin.getByRole("button", { name: "Post account reminder" }).click();
      const dlg = admin.getByRole("dialog");
      await expect(dlg.getByRole("button", { name: "Post reminder" })).toBeVisible();
      await admin.keyboard.press("Escape");
      await expect(dlg).toBeHidden();
    });

    // Manager sits for Kestrel -> verifies both sitter set and sitter del
    const mgr = await pageFor(browser, url, "manager");
    await mgr.goto(`${url}${GUILD_BASE}/accounts`);
    await verifyRow("cmd-sitter-set", async () => {
      await expect(mgr.getByLabel("Account to sit")).toBeVisible();
      await expect(mgr.getByRole("button", { name: "Add", exact: true })).toBeVisible();
    });
    await verifyRow("cmd-sitter-del", async () => {
      await expect(mgr.getByRole("button", { name: "Stop sitting Kestrel" })).toBeVisible();
    });

    // Plain (unlinked) user sees Link account dialog on Home + "I do not play" on Accounts
    const plain = await pageFor(browser, url, "plain");
    await plain.goto(`${url}${MAIN_BASE}`);
    await verifyRow("comp-account-link", async () => {
      await plain.getByRole("button", { name: "Link account" }).click();
      const dlg = plain.getByRole("dialog");
      await expect(dlg.getByLabel("In-game account name")).toBeVisible();
      await plain.keyboard.press("Escape");
      await expect(dlg).toBeHidden();
    });

    await plain.goto(`${url}${GUILD_BASE}/accounts`);
    await verifyRow("comp-account-skip", async () => {
      await expect(plain.getByRole("button", { name: "I do not play on this game server" })).toBeVisible();
    });
  });

  test("lookup, history, help, and reminders controls", async ({ browser, baseURL }) => {
    const url = baseURL!;
    const admin = await pageFor(browser, url, "admin");

    // Lookup
    await admin.goto(`${url}${GUILD_BASE}/lookup`);
    await verifyRow("cmd-lookup", async () => {
      const box = admin.getByLabel("Coordinates, player name or profile link");
      await expect(box).toBeVisible();
      await box.fill("12|-34");
      await expect(admin.locator("main")).toContainText("Falcon Peak");
    });

    await verifyRow("comp-lookup-player", async () => {
      const box = admin.getByLabel("Coordinates, player name or profile link");
      await box.fill("Kestrel");
      const resultBtn = admin.locator("main ul button", { hasText: "Kestrel" }).first();
      await expect(resultBtn).toBeVisible();
      await resultBtn.click();
      await expect(admin.getByText(/Population, last/)).toBeVisible();
    });

    // History & Undo
    await admin.goto(`${url}${MAIN_BASE}/history`);
    await verifyRow("cmd-undo", async () => {
      await expect(admin.getByRole("heading", { name: "History", exact: true })).toBeVisible();
      await expect(admin.locator("table tbody tr").first()).toBeVisible();
    });
    await verifyRow("comp-undo", async () => {
      await expect(admin.getByRole("button", { name: "Undo" }).first()).toBeVisible();
    });

    // Help
    await admin.goto(`${url}/help`);
    await verifyRow("cmd-help", async () => {
      await expect(admin.getByRole("heading", { name: "Help", exact: true })).toBeVisible();
      await expect(admin.getByLabel("Search commands")).toBeVisible();
    });
    await verifyRow("comp-help-topic", async () => {
      await expect(admin.getByRole("navigation", { name: "Topics" }).getByRole("link").first()).toBeVisible();
    });

    // Reminders
    await admin.goto(`${url}${GUILD_BASE}/reminders`);
    await verifyRow("cmd-reminder-list", async () => {
      await expect(admin.getByRole("heading", { name: "Reminders", exact: true })).toBeVisible();
      await expect(admin.locator("table tbody tr").first()).toBeVisible();
    });
    await verifyRow("cmd-reminder-add", async () => {
      await admin.getByRole("button", { name: "Add reminder" }).first().click();
      const dlg = admin.getByRole("dialog");
      await expect(dlg.getByLabel("Message")).toBeVisible();
      await expect(dlg.getByLabel("Every (min)")).toBeVisible();
      await admin.keyboard.press("Escape");
      await expect(dlg).toBeHidden();
    });
    await verifyRow("cmd-reminder-delete", async () => {
      await expect(admin.getByRole("button", { name: /^Delete reminder \d+$/ }).first()).toBeVisible();
    });
  });

  test("setup, confeds, permissions, and onboarding fix controls", async ({ browser, baseURL }) => {
    const url = baseURL!;
    const admin = await pageFor(browser, url, "admin");

    // Unconfigured guild ("Other Server") shows "Open setup" banner button for admin
    await admin.goto(`${url}/g/${DEV.otherGuild}/main`);
    await verifyRow("comp-setup-open", async () => {
      await expect(admin.getByRole("link", { name: "Open setup" })).toBeVisible();
    });

    // Non-admin on the unconfigured guild ("Other Server") sees "Ask an admin" banner button
    const mgr = await pageFor(browser, url, "manager");
    await mgr.goto(`${url}/g/${DEV.otherGuild}/main`);
    await verifyRow("comp-setup-ping-admin", async () => {
      await expect(mgr.getByRole("button", { name: "Ask an admin" })).toBeVisible();
    });

    // Admin Setup page on Drama Dev
    await admin.goto(`${url}${GUILD_BASE}/setup`);
    await verifyRow("cmd-setup-panel", async () => {
      await expect(admin.getByRole("heading", { name: "Setup", exact: true })).toBeVisible();
    });
    await verifyRow("cmd-setup-show", async () => {
      await expect(admin.getByText("4 of 4 channels")).toBeVisible();
    });
    await verifyRow("cmd-setup-server", async () => {
      await expect(admin.locator("#setup-server")).toBeVisible();
    });
    await verifyRow("comp-setup-server", async () => {
      await expect(admin.locator("#setup-server")).toHaveValue("ts31.x3.europe");
    });
    await verifyRow("cmd-setup-timezone", async () => {
      await expect(admin.locator("#setup-timezone")).toBeVisible();
    });
    await verifyRow("comp-setup-timezone", async () => {
      await expect(admin.getByLabel("Server time zone")).toBeVisible();
    });
    await verifyRow("cmd-setup-channel", async () => {
      await expect(admin.locator("#main-defense")).toBeVisible();
      await expect(admin.locator("#main-defcalls")).toBeVisible();
      await expect(admin.locator("#main-scout")).toBeVisible();
      await expect(admin.locator("#main-push")).toBeVisible();
    });
    await verifyRow("comp-setup-channel", async () => {
      await expect(admin.locator("#main-defense")).toHaveValue("300000000000000001");
    });
    await verifyRow("cmd-setup-scoutrole", async () => {
      await expect(admin.locator("#main-scout-role")).toBeVisible();
    });
    await verifyRow("comp-setup-scout-role", async () => {
      await expect(admin.getByLabel("Scout role").first()).toBeVisible();
    });
    await verifyRow("comp-setup-finish", async () => {
      await expect(admin.getByRole("button", { name: "Finish setup" }).first()).toBeVisible();
    });
    await verifyRow("cmd-setup-confed-add", async () => {
      await expect(admin.getByRole("heading", { name: "Add a confed" })).toBeVisible();
    });
    await verifyRow("cmd-setup-confed-remove", async () => {
      await expect(admin.getByRole("button", { name: "Remove confed" })).toBeVisible();
    });
    await verifyRow("cmd-permissions-edit", async () => {
      await expect(admin.locator("#perm-request")).toBeVisible();
      await expect(admin.locator("#perm-manage")).toBeVisible();
      await expect(admin.getByRole("button", { name: "Remove Requesters" })).toBeVisible();
    });
    await verifyRow("comp-setup-permission", async () => {
      await expect(admin.getByRole("button", { name: "Remove Officers" })).toBeVisible();
    });

    // Plain member sees read-only permissions
    const plain = await pageFor(browser, url, "plain");
    await plain.goto(`${url}${GUILD_BASE}/setup`);
    await verifyRow("cmd-permissions-show", async () => {
      await expect(plain.getByRole("heading", { name: "Permissions" })).toBeVisible();
      await expect(plain.getByText("Only Administrators can change these")).toBeVisible();
    });
  });

  test("every non-excluded coverage row was verified", () => {
    const active = COVERAGE_ROWS.filter((r) => !r.excluded);
    const missing = active.filter((r) => !checkedIds.has(r.id)).map((r) => `${r.id} (${r.discord})`);
    expect(missing, `Unchecked coverage rows: ${missing.join(", ")}`).toEqual([]);
  });
});
