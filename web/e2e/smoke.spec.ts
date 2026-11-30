import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import {
  captureMobileShot,
  DEV,
  devLogin,
  futureUtcTime,
  GUILD_BASE,
  MAIN_BASE,
  resetReviewDir,
  waitForLive,
  writeReviewGallery,
} from "./helpers";

/**
 * End-to-end smoke suite (design "Test plan" item 7, bead travian-drama-discord-bot-iib).
 * Runs in both `desktop` (1280x800) and `mobile-390` (390x844) projects.
 * Uses a second browser context (`watcher`) to prove live SSE updates across browsers.
 */
test.describe.serial("web dashboard end-to-end smoke", () => {
  test("main flows work end to end with live updates in a second browser context", async ({
    browser,
    baseURL,
  }, testInfo) => {
    test.setTimeout(120_000);
    const url = baseURL!;
    const isMobile = testInfo.project.name === "mobile-390";
    const viewport = isMobile ? { width: 390, height: 844 } : { width: 1280, height: 800 };
    const ctxOpts = {
      viewport,
      isMobile,
      hasTouch: isMobile,
      timezoneId: "UTC",
    };

    // Unique coordinates per project so desktop + mobile-390 never collide on one web:dev instance.
    const coords = isMobile
      ? {
          stack: "0|0",
          stackName: "World Wonder",
          def: "10|20",
          defName: "South Outpost",
          scout: "14|-30",
          scoutName: "Bramble Keep",
        }
      : {
          stack: "10|20",
          stackName: "South Outpost",
          def: "-15|25",
          defName: "West Gate",
          scout: "30|-40",
          scoutName: "Red Bastion",
        };
    const tag = testInfo.project.name;

    if (isMobile) resetReviewDir();

    const snap = async (page: Page, slug: string, label: string) => {
      if (isMobile) await captureMobileShot(page, slug, label);
    };

    // On 390px viewports, Sonner's bottom toast (bottom: 80px, 8s duration) sits directly over
    // the bottom-most row of a list right after creating an item. Wait for it to clear before tapping.
    const clearMobileToast = async (page: Page) => {
      if (!isMobile) return;
      await page.mouse.move(10, 10);
      await page.locator("[data-sonner-toast]").first().waitFor({ state: "hidden", timeout: 12_000 }).catch(() => undefined);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    };

    const actorCtx = await browser.newContext(ctxOpts);
    const watcherCtx = await browser.newContext(ctxOpts);
    const plainCtx = await browser.newContext(ctxOpts);

    try {
      const actor = await actorCtx.newPage();
      const watcher = await watcherCtx.newPage();
      const plain = await plainCtx.newPage();

      // ------------------------------------------------------------------
      // 1. Sign-in screen (anonymous) -> dev login -> Server list -> Home
      // ------------------------------------------------------------------
      await test.step("sign-in page renders and admin sees server list", async () => {
        await actor.goto(`${url}/`);
        await expect(actor.getByRole("link", { name: /Sign in with Discord/i })).toBeVisible();
        await snap(actor, "01-signin", "Sign-in (signed out)");

        // Sign in as admin (member of 2 guilds -> /servers shows both cards without auto-redirect).
        await devLogin(actorCtx, url, DEV.users.admin);
        await actor.goto(`${url}/servers`);
        await expect(actor.getByRole("heading", { name: "Your servers" })).toBeVisible();
        await expect(actor.getByRole("link", { name: /Drama Dev/ })).toBeVisible();
        await expect(actor.getByRole("link", { name: /Other Server/ })).toBeVisible();
        await snap(actor, "02-servers", "Your servers");

        await actor.getByRole("link", { name: /Drama Dev/ }).click();
        await expect(actor).toHaveURL(new RegExp(`${MAIN_BASE}$`));
        await expect(actor.getByRole("heading", { name: "Main" })).toBeVisible();

        // Verify seeded def-call countdowns are sane (Unix seconds, never "in 20767126d" or "Passed").
        const homeText = await actor.locator("main").innerText();
        expect(homeText).not.toMatch(/20767\d+d/);
        expect(homeText).toMatch(/in \d+m/);
        await snap(actor, "03-home", "Server home");
      });

      // Switch actor to manager (linked account: Ivy) and sign watcher in as requester (Kestrel).
      await devLogin(actorCtx, url, DEV.users.manager);
      await devLogin(watcherCtx, url, DEV.users.requester);

      // ------------------------------------------------------------------
      // 2. Stack queue: create -> report sent -> undo (+ live SSE in watcher)
      // ------------------------------------------------------------------
      await test.step("stack request, report sent, and undo update live in second context", async () => {
        await watcher.goto(`${url}${MAIN_BASE}/stack`);
        await waitForLive(watcher);

        await actor.goto(`${url}${MAIN_BASE}/stack`);
        await waitForLive(actor);
        await expect(actor.getByRole("heading", { name: "Stack queue" })).toBeVisible();

        // Create a stack request
        await actor.getByRole("button", { name: "Request stack" }).click();
        const dialog = actor.getByRole("dialog");
        await expect(dialog).toBeVisible();
        await dialog.getByLabel("Coordinates").fill(coords.stack);
        await dialog.getByLabel("Troops needed").fill("5000");
        await dialog.getByLabel("Note").fill(`e2e stack ${tag}`);
        await dialog.getByRole("button", { name: "Request stack" }).click();
        await expect(dialog).toBeHidden();

        const actorRow = actor.locator("article", { hasText: `e2e stack ${tag}` });
        const watcherRow = watcher.locator("article", { hasText: `e2e stack ${tag}` });
        await expect(actorRow).toBeVisible();
        await expect(actorRow).toContainText(coords.stackName);
        await expect(watcherRow).toBeVisible();
        await expect(watcherRow).toContainText(coords.stackName);

        // Report sent on the new stack row
        await clearMobileToast(actor);
        await actorRow.getByRole("button", { name: "Report sent" }).click();
        await actorRow.getByLabel("Troops sent").fill("1200");
        await actorRow.locator('form button[type="submit"]').click();

        await expect(actorRow).toContainText("1,200");
        await expect(watcherRow).toContainText("1,200");
        await snap(actor, "04-stack", "Stack queue");

        // Undo via the confirmation toast's Undo button
        const undoToastBtn = actor.locator("[data-sonner-toast]").getByRole("button", { name: "Undo" }).last();
        await expect(undoToastBtn).toBeVisible();
        await undoToastBtn.click();

        await expect(actorRow).toContainText("0 / 5,000");
        await expect(watcherRow).toContainText("0 / 5,000");
      });

      // ------------------------------------------------------------------
      // 3. Def calls: create -> report sent (+ live SSE in watcher)
      // ------------------------------------------------------------------
      await test.step("def call create and report sent update live in second context", async () => {
        await watcher.goto(`${url}${MAIN_BASE}/def-calls`);
        await waitForLive(watcher);

        await actor.goto(`${url}${MAIN_BASE}/def-calls`);
        await waitForLive(actor);
        await expect(actor.getByRole("heading", { name: "Def calls" })).toBeVisible();

        // Seeded def calls must show real countdowns (guards -m0j regression).
        const initialText = await actor.locator("main").innerText();
        expect(initialText).not.toMatch(/20767\d+d/);
        expect(initialText).toMatch(/in \d+m/);

        // Create a new def call landing 2 hours from now
        await actor.getByRole("button", { name: "Call def" }).click();
        const dialog = actor.getByRole("dialog");
        await expect(dialog).toBeVisible();
        await dialog.getByLabel("Coordinates").fill(coords.def);
        await dialog.getByLabel("Landing time").fill(futureUtcTime(120, true));
        await dialog.getByLabel("Troops needed").fill("15000");
        await dialog.getByLabel("Note").fill(`e2e def ${tag}`);
        await dialog.getByRole("button", { name: "Call def" }).click();
        await expect(dialog).toBeHidden();

        const actorCall = actor.locator("article", { hasText: `e2e def ${tag}` });
        const watcherCall = watcher.locator("article", { hasText: `e2e def ${tag}` });
        await expect(actorCall).toBeVisible();
        await expect(actorCall).toContainText(coords.defName);
        await expect(watcherCall).toBeVisible();

        // Wait for creation toast to clear on 390px before full-page snap and tapping bottom card
        await clearMobileToast(actor);
        await snap(actor, "05-def-calls", "Def calls");

        // Open drawer and report troops sent
        await actorCall.getByRole("button", { name: /Details/i }).click();
        const sheet = actor.getByRole("dialog");
        await expect(sheet).toBeVisible();
        await sheet.getByLabel("Troops sent").fill("3500");
        await sheet.getByRole("button", { name: "Report sent" }).click();

        await expect(sheet).toContainText("3,500");
        await expect(sheet).toContainText("Ivy");
        await expect(watcherCall).toContainText("3,500");
        await snap(actor, "06-def-call-drawer", "Def call drawer");

        // Close sheet
        await actor.keyboard.press("Escape");
        await expect(sheet).toBeHidden();
      });

      // ------------------------------------------------------------------
      // 4. Pushes: report sent (+ live SSE in watcher)
      // ------------------------------------------------------------------
      await test.step("push report updates live in second context", async () => {
        await watcher.goto(`${url}${MAIN_BASE}/push`);
        await waitForLive(watcher);

        await actor.goto(`${url}${MAIN_BASE}/push`);
        await waitForLive(actor);
        await expect(actor.getByRole("heading", { name: "Pushes" })).toBeVisible();

        const actorPush = actor.locator("article", { hasText: "Capital" }).first();
        const watcherPush = watcher.locator("article", { hasText: "Capital" }).first();
        await expect(actorPush).toBeVisible();
        await snap(actor, "07-push", "Pushes");

        // Record current text before reporting 250k so both desktop & mobile-390 can assert the increase
        const beforeText = await actorPush.innerText();
        await actorPush.getByRole("button", { name: /Details/i }).click();
        const sheet = actor.getByRole("dialog");
        await expect(sheet).toBeVisible();
        await sheet.getByLabel("Resources sent").fill("250k");
        await sheet.getByRole("button", { name: "Report sent" }).click();

        await expect(sheet).toContainText("Ivy");
        await expect(async () => {
          const afterWatcher = await watcherPush.innerText();
          expect(afterWatcher).not.toBe(beforeText);
        }).toPass();
        await snap(actor, "08-push-drawer", "Push drawer");

        await actor.keyboard.press("Escape");
        await expect(sheet).toBeHidden();
      });

      // ------------------------------------------------------------------
      // 5. Scouts: create -> I'm going -> Post result (+ live SSE in watcher)
      // ------------------------------------------------------------------
      await test.step("scout going and post result update live in second context", async () => {
        await watcher.goto(`${url}${MAIN_BASE}/scout`);
        await waitForLive(watcher);

        await actor.goto(`${url}${MAIN_BASE}/scout`);
        await waitForLive(actor);
        await expect(actor.getByRole("heading", { name: "Scouts" })).toBeVisible();

        // Create a dedicated scout for this run so the seeded scout remains open too
        await actor.getByRole("button", { name: "Request scout" }).click();
        const newDlg = actor.getByRole("dialog");
        await newDlg.getByLabel("Coordinates").fill(coords.scout);
        await newDlg.getByLabel("What to look for").fill(`e2e scout ${tag}`);
        await newDlg.getByRole("button", { name: "Request scout" }).click();
        await expect(newDlg).toBeHidden();

        const actorCard = actor.locator("article", { hasText: `e2e scout ${tag}` });
        const watcherCard = watcher.locator("article", { hasText: `e2e scout ${tag}` });
        await expect(actorCard).toBeVisible();
        await expect(watcherCard).toBeVisible();

        // I'm going
        await clearMobileToast(actor);
        await actorCard.getByRole("button", { name: "I'm going" }).click();
        const goingDlg = actor.getByRole("dialog");
        await goingDlg.getByLabel("Scouts land at").fill(futureUtcTime(60, false));
        await goingDlg.getByRole("button", { name: "I'm going" }).click();
        await expect(goingDlg).toBeHidden();

        await expect(actorCard).toContainText("manager");
        await expect(watcherCard).toContainText("manager");

        // Post result
        await clearMobileToast(actor);
        await snap(actor, "09-scout", "Scouts (open with going)");
        await actorCard.getByRole("button", { name: "Post result" }).click();
        const resultDlg = actor.getByRole("dialog");
        await resultDlg.getByLabel("Report link").fill("https://ts31.x3.europe.travian.com/report?id=12345");
        await resultDlg.getByRole("button", { name: "Post result" }).click();
        await expect(resultDlg).toBeHidden();

        // Leaves Open tab in both contexts, appears in Done tab with Open report link
        await expect(actorCard).toBeHidden();
        await expect(watcherCard).toBeHidden();
        await actor.getByRole("tab", { name: /Done/ }).click();
        const doneCard = actor.locator("article", { hasText: `e2e scout ${tag}` });
        await expect(doneCard).toBeVisible();
        await expect(doneCard.getByRole("link", { name: "Open report" })).toBeVisible();
      });

      // ------------------------------------------------------------------
      // 6. Stats page renders all tabs cleanly
      // ------------------------------------------------------------------
      await test.step("stats page renders leaderboard, member, villages, and players", async () => {
        await actor.goto(`${url}${MAIN_BASE}/stats`);
        await expect(actor.getByRole("heading", { name: "Stats" })).toBeVisible();
        await expect(actor.getByRole("tab", { name: "Leaderboard" })).toBeVisible();
        // From the def-call report above, manager (Ivy) has troops in stats
        await expect(actor.locator("main")).toContainText("Ivy");
        await snap(actor, "10-stats", "Stats (leaderboard)");

        await actor.getByRole("tab", { name: "Member" }).click();
        await expect(actor.locator("#stats-member")).toBeVisible();

        await actor.getByRole("tab", { name: "Villages" }).click();
        await expect(actor.getByLabel("Village coordinates")).toBeVisible();

        await actor.getByRole("tab", { name: "Players" }).click();
        await expect(actor.getByLabel("Game player name")).toBeVisible();
      });

      // ------------------------------------------------------------------
      // 7. Additional mobile screenshot pages (Accounts, Lookup, History, Reminders, Help)
      // ------------------------------------------------------------------
      if (isMobile) {
        await test.step("capture remaining mobile pages for review", async () => {
          await devLogin(actorCtx, url, DEV.users.admin);

          await actor.goto(`${url}${GUILD_BASE}/accounts`);
          await expect(actor.getByRole("heading", { name: "Accounts", exact: true })).toBeVisible();
          await snap(actor, "11-accounts", "Accounts");

          await actor.goto(`${url}${GUILD_BASE}/lookup?q=${encodeURIComponent("12|-34")}`);
          await expect(actor.getByRole("heading", { name: "Lookup", exact: true })).toBeVisible();
          await expect(actor.locator("main")).toContainText("Falcon Peak");
          await snap(actor, "12-lookup", "Lookup (village)");

          await actor.goto(`${url}${MAIN_BASE}/history`);
          await expect(actor.getByRole("heading", { name: "History", exact: true })).toBeVisible();
          await snap(actor, "13-history", "History");

          await actor.goto(`${url}${GUILD_BASE}/reminders`);
          await expect(actor.getByRole("heading", { name: "Reminders", exact: true })).toBeVisible();
          await snap(actor, "14-reminders", "Reminders");

          await actor.goto(`${url}/help`);
          await expect(actor.getByRole("heading", { name: "Help", exact: true })).toBeVisible();
          await snap(actor, "17-help", "Help");
        });
      }

      // ------------------------------------------------------------------
      // 8. Setup page as admin and as plain member
      // ------------------------------------------------------------------
      await test.step("setup page renders full controls for admin and read-only permissions for plain member", async () => {
        await devLogin(actorCtx, url, DEV.users.admin);
        await actor.goto(`${url}${GUILD_BASE}/setup`);
        await expect(actor.getByRole("heading", { name: "Setup", exact: true })).toBeVisible();
        await expect(actor.locator("#setup-server")).toHaveValue("ts31.x3.europe");
        await expect(actor.locator("#setup-timezone")).toBeVisible();
        await expect(actor.locator("#main-defense")).toBeVisible();
        await expect(actor.locator("#main-scout-role")).toBeVisible();
        await expect(actor.getByRole("heading", { name: "Add a confed" })).toBeVisible();
        await expect(actor.locator("#perm-request")).toBeVisible();
        await expect(actor.locator("#perm-manage")).toBeVisible();
        await snap(actor, "15-setup-admin", "Setup (admin)");

        // Plain member: locked out of setup edits, sees read-only permissions card
        await devLogin(plainCtx, url, DEV.users.plain);
        await plain.goto(`${url}${GUILD_BASE}/setup`);
        await expect(plain.getByText("Setup is for server admins")).toBeVisible();
        await expect(plain.getByRole("heading", { name: "Permissions" })).toBeVisible();
        await expect(plain.getByText("Only Administrators can change these")).toBeVisible();
        await expect(plain.locator("#setup-server")).toHaveCount(0);
        await expect(plain.locator("#perm-request")).toHaveCount(0);
        await expect(plain.locator("#perm-manage")).toHaveCount(0);
        await snap(plain, "16-setup-plain", "Setup (plain member)");
      });

      if (isMobile) writeReviewGallery();
    } finally {
      await Promise.all([actorCtx.close(), watcherCtx.close(), plainCtx.close()]);
    }
  });
});
