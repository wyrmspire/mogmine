// Run against a local dev server only. Requires Playwright or playwright-core and CHROME_BIN.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { makeAccount } from "../lib/accounts.ts";
import { VIEWPORTS } from "./check-responsive-regression.mjs";

const require = createRequire(import.meta.url);
const origin = new URL(process.argv[2] || "http://127.0.0.1:3000").origin;
assert(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const account = makeAccount({
  id: "practice", environment: "practice", name: "Synthetic", starting_balance_cents: 5000000,
  target_reps: 100, r_size_cents: 10000, now: "2026-04-14T14:00:00Z",
});
const trade = {
  id: "hl3-demo", symbol: "MES", direction: "LONG", quantity: 1, status: "closed",
  entry_price: 6000, exit_price: 6001, entry_time: "2026-04-14T14:00:00Z", exit_time: "2026-04-14T14:05:00Z",
  playbook_id: "orb-reclaim", playbook_version: 1, note: "Synthetic receipt",
};
let pw;
try { pw = require("playwright"); } catch { pw = require("playwright-core"); }
const browser = await pw.chromium.launch({ executablePath: process.env.CHROME_BIN });
try {
  for (const { name, width, height, isMobile, hasTouch } of VIEWPORTS) {
    const page = await browser.newPage({ viewport: { width, height }, isMobile, hasTouch, serviceWorkers: "block" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      return url.origin === origin && !url.pathname.startsWith("/api/") ? route.continue() : route.abort();
    });
    await page.addInitScript(({ account, trade }) => {
      if (localStorage.getItem("hl3")) return;
      localStorage.setItem("hl3", "1");
      localStorage.setItem("mogmine-prefs-v1", JSON.stringify({ guidesEnabled: false, writeAccountByWorkspace: { practice: account.id } }));
      localStorage.setItem("mogmine-accounts-v1", JSON.stringify({ accounts: [account], checks: [] }));
      localStorage.setItem("mogmine-trades-v3", JSON.stringify([trade]));
    }, { account, trade });
    const sessions = () => page.evaluate(() => JSON.parse(localStorage.getItem("mogmine-practice-sessions-v1") || "[]"));
    const check = async () => {
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), page.url());
      assert.equal((await sessions()).length, 0);
    };
    const binder = page.locator('a[href="/playbooks?setup=orb-reclaim"]:visible');
    const practice = page.getByRole("link", { name: "Practice this setup" });
    await page.goto(origin + "/trades/" + trade.id);
    await binder.waitFor();
    assert((await binder.boundingBox()).height >= 44);
    await check();
    await binder.click();
    await practice.waitFor();
    await page.getByRole("heading", { name: "ORB Reclaim", level: 1 }).waitFor();
    await check();
    await page.goBack();
    await binder.waitFor();
    await page.goForward();
    await practice.waitFor();
    await page.reload();
    await practice.click();
    const date = page.locator('input[type="date"]');
    await date.waitFor();
    await check();
    await date.fill("2026-04-14");
    await page.locator('input[type="time"]').fill("10:00");
    await page.getByRole("button", { name: "Start session", exact: true }).click();
    await page.waitForURL(origin + "/practice");
    await page.reload();
    assert.deepEqual((await sessions()).map(s => [s.playbook_id, s.playbook_version]), [[trade.playbook_id, 1]]);
    await page.goto(origin + "/playbooks?setup=missing");
    await page.getByText("Setup unavailable", { exact: true }).waitFor();
    assert.equal(await practice.count(), 0);
    await page.getByText("All playbooks", { exact: true }).click();
    await page.locator(".binder-tile").first().waitFor();
    await page.locator(".binder-tile").filter({ hasText: "No Setup / Impulse" }).click();
    await page.getByRole("heading", { name: "No Setup / Impulse", level: 1 }).waitFor();
    assert.equal(await practice.count(), 0);
    await page.getByRole("button", { name: "Back to all playbooks in binder" }).click();
    await page.locator(".binder-tile").first().waitFor();
    const original = await page.evaluate(() => JSON.parse(localStorage.getItem("mogmine-trades-v3")).find(t => t.id === "hl3-demo"));
    assert.equal(original.playbook_id, trade.playbook_id);
    assert.equal(original.playbook_version, trade.playbook_version);
    assert.equal(original.note, trade.note);
    assert.deepEqual(errors, []);
    console.log(name, "passed saved trade → Binder → Practice, history, reload and unavailable setup");
    await page.close();
  }
} finally {
  await browser.close();
}
