#!/usr/bin/env node
// Uses the app the way a phone does, on made-up data, and writes an evidence folder (docs/47, MogSort ux-max skill).
// Every page: loads, no page error, nothing past the right edge, typed text at least 16 px.
// EYE: focus, short screen, swipe, submit and a failed save. It cannot show a real iPhone's keyboard or zoom.
//
//   node scripts/check-phone-use.mjs [--out <dir>] [--picture <png>] [--only eye|swipe] [--base-url <url>]
//
// Without --base-url it starts its own dev server on the made-up database and stops it afterwards.

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { launchBrowser, loadPlaywright } from "./check-responsive-regression.mjs";
import { FIXTURE_DB, installFixture } from "./lib/phone-fixture.mjs";

const PHONE = { width: 390, height: 844 };
const MIN_TEXT_PX = 16;
const PORT = 3979;
export const PAGES = [
  "/", "/today", "/feed", "/review", "/tune", "/practice", "/practice/review", "/strategy-lab", "/scenario", "/drills",
  "/challenges", "/experiences", "/experiences/teach", "/experiences/swipe", "/experiences/swipe-lab", "/experiences/place", "/experiences/manage", "/playbooks", "/playbooks/lab", "/journal", "/memory", "/inbox",
  "/more", "/state", "/development", "/settings/agent", "/eye",
];

const arg = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : null;
};

/** Runs in the page. Element edges are measured because the app shell clips overflow, which hides it from scrollWidth. */
export function measurePage() {
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return box.width > 1 && box.height > 1 && style.visibility !== "hidden" && style.opacity !== "0";
  };
  const name = (el) => `${el.tagName.toLowerCase()}${typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/)[0]}` : ""}`;
  const root = document.querySelector("main") ?? document.body;
  const scrollsOrCrops = (el) => {
    for (let up = el.parentElement; up && up !== root && root.contains(up); up = up.parentElement) {
      if (up.tagName === "svg" || getComputedStyle(up).overflowX !== "visible") return true;
    }
    return false;
  };
  const typed = [...document.querySelectorAll("textarea, select, input")]
    .filter((el) => !["checkbox", "radio", "range", "file", "hidden", "color", "button", "submit"].includes(el.type) && visible(el))
    .map((el) => ({ field: el.name || el.getAttribute("aria-label") || name(el.parentElement) + " " + name(el), px: parseFloat(getComputedStyle(el).fontSize) }));
  return {
    innerWidth, touch: navigator.maxTouchPoints > 0, typed,
    pastRightEdge: [...new Set([...root.querySelectorAll("*")]
      .filter((el) => visible(el) && el.getBoundingClientRect().right > innerWidth + 1 && !scrollsOrCrops(el)).map(name))].slice(0, 8),
  };
}

export function pageFailures(facts, pageErrors) {
  const failures = pageErrors.map((message) => `page error: ${message}`);
  if (facts.innerWidth !== PHONE.width || !facts.touch) failures.push(`not a phone: ${facts.innerWidth} px wide, touch ${facts.touch}`);
  if (facts.pastRightEdge.length) failures.push(`past the right edge: ${facts.pastRightEdge.join(", ")}`);
  for (const { field, px } of facts.typed) if (px < MIN_TEXT_PX) failures.push(`text box "${field}" is ${px} px (iPhone zooms below ${MIN_TEXT_PX})`);
  return failures;
}

async function phonePage(browser, options, act) {
  const context = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2, colorScheme: "dark", serviceWorkers: "block" });
  try {
    const { saved } = await installFixture(context, options);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message.split("\n")[0]));
    return await act({ page, errors, saved, touch: await context.newCDPSession(page) });
  } finally {
    await context.close();
  }
}

/** The run counts only if a page with all three faults is caught. */
async function plantedBadPageFails(browser) {
  return phonePage(browser, {}, async ({ page, errors }) => {
    await page.setContent('<meta name="viewport" content="width=device-width"><main style="overflow:hidden"><textarea style="font-size:12px"></textarea><div style="width:600px">too wide</div></main><script>throw new Error("planted")</script>');
    const failures = pageFailures(await page.evaluate(measurePage), errors).join("\n");
    return /page error/.test(failures) && /right edge/.test(failures) && /12 px/.test(failures);
  });
}

async function drag(page, touch, selector, dx) {
  const target = page.locator(selector).first();
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(250);
  const box = await target.boundingBox();
  const x = box.x + box.width / 2 - dx / 2;
  const y = box.y + box.height / 2;
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= 6; i += 1) await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * i) / 6, y }] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(900);
}

/** True when a finger at the middle of the element would hit it, not a bar lying on top. */
const reachable = (page, selector) => page.locator(selector).first().evaluate((el) => {
  el.scrollIntoView({ block: "center" });
  const box = el.getBoundingClientRect();
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  return el === hit || el.contains(hit);
});

const BOX = ".eye-field textarea";
const PICTURE = ".eye-deck img";
const SUBMIT = ".eye-submit";

export const EYE_JOURNEYS = [
  { slot: "01-ready", act: async ({ page }) => {
    const box = await page.locator(PICTURE).boundingBox();
    // What he is asked to judge must be what he sees first. The app bar and tabs alone take about 170 px.
    const failure = box.y > PHONE.height / 3 ? `the picture starts ${Math.round(box.y)} px down a ${PHONE.height} px screen` : null;
    return { failure, shown_width_px: Math.round(box.width) };
  } },
  { slot: "03-focus-answer", act: async ({ page }) => {
    await page.locator(BOX).first().tap();
    const focused = await page.evaluate(() => document.activeElement?.tagName === "TEXTAREA");
    return { failure: focused ? null : "tapping the text box does not focus it" };
  } },
  { slot: "04-short-height-submit", act: async ({ page }) => {
    await page.setViewportSize({ width: PHONE.width, height: 420 });
    const covered = [];
    for (const selector of [BOX, SUBMIT]) if (!(await reachable(page, selector))) covered.push(selector);
    return { failure: covered.length ? `covered on a short screen: ${covered.join(", ")}` : null };
  } },
  { slot: "05-swipe-from-textbox", act: async ({ page, touch, saved }) => {
    await page.locator(BOX).first().fill("my own words");
    await drag(page, touch, BOX, 160);
    const kept = await page.locator(BOX).first().inputValue();
    return { unintended: saved.length, failure: saved.length ? "a drag inside the text box saved an answer" : kept !== "my own words" ? "a drag inside the text box lost the words" : null };
  } },
  { slot: "05-swipe-from-picture", act: async ({ page, touch, saved }) => {
    await drag(page, touch, PICTURE, 160);
    return { saves: saved.length, failure: saved.length === 1 ? null : `one swipe saved ${saved.length} answers` };
  } },
  { slot: "07-save-failed", options: { failSaves: true }, act: async ({ page }) => {
    await page.locator(BOX).first().fill("my own words");
    await page.locator(".eye-option input").first().check();
    await page.locator(SUBMIT).tap();
    await page.waitForTimeout(900);
    const kept = await page.locator(BOX).first().inputValue();
    const told = await page.locator('[role="alert"]').first().isVisible().catch(() => false);
    return { failure: kept !== "my own words" ? "a failed save lost the words" : told ? null : "a failed save shows no message" };
  } },
];

/** True when the element is on screen as it stands. No scrolling first: scrolling would hide the fault this checks for. */
const onScreen = (page, selector) => page.locator(selector).first().evaluate((el) => {
  const box = el.getBoundingClientRect();
  if (box.width < 1 || box.height < 1 || box.top < 0 || box.bottom > innerHeight) return false;
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  return el === hit || el.contains(hit);
});

const SWIPE_CARD = '.swipe-stack-card[data-state="top"]';
const SWIPE_YES = ".swipe-stack-buttons .yes";

async function swipeReady(page) {
  await page.locator(`${SWIPE_CARD} img`).waitFor();
  // The screen ignores answers in the first 400 ms a card is shown (SWIPE_SETTLE_MS).
  await page.waitForTimeout(700);
}

const swipeAt = async (page, count) => {
  const status = await page.locator(".swipe-stack-head").innerText();
  return new RegExp(`\\b${count} of`).test(status) ? null : `expected card ${count}: ${status}`;
};

export const SWIPE_JOURNEYS = [
  { slot: "08-swipe-ready", act: async ({ page }) => {
    await swipeReady(page);
    const box = await page.locator(`${SWIPE_CARD} img`).boundingBox();
    return { failure: await swipeAt(page, 1), shown_width_px: Math.round(box.width) };
  } },
  { slot: "09-swipe-buttons-on-screen", act: async ({ page }) => {
    await swipeReady(page);
    const box = await page.locator(SWIPE_YES).boundingBox();
    return { save_bottom_px: Math.round(box.y + box.height), failure: await onScreen(page, SWIPE_YES) ? null : `Yes is not usable without scrolling: it ends at y ${Math.round(box.y + box.height)} of a ${PHONE.height} px screen` };
  } },
  { slot: "10-swipe-drag-answers", act: async ({ page, touch }) => {
    await swipeReady(page);
    await drag(page, touch, SWIPE_CARD, 30);
    const early = await swipeAt(page, 1);
    if (early) return { failure: `a small drag answered: ${early}` };
    await drag(page, touch, SWIPE_CARD, 160);
    const right = await swipeAt(page, 2);
    if (right) return { failure: `a drag right did not answer: ${right}` };
    await drag(page, touch, SWIPE_CARD, -160);
    return { failure: await swipeAt(page, 3) };
  } },
  { slot: "11-swipe-drift-on-short-screen", act: async ({ page, touch }) => {
    // Safari with its bars showing. The thumb starts up or down, then goes sideways, as a real one does.
    await page.setViewportSize({ width: PHONE.width, height: 664 });
    const spots = [];
    for (const [card, dx, dy] of [[1, 150, 60], [2, -150, 60], [3, 150, -60], [4, -150, -60]]) {
      await swipeReady(page);
      const box = await page.locator(`${SWIPE_CARD} img`).boundingBox();
      spots.push([box.x, box.y, box.width, box.height].map(Math.round).join(","));
      const x = 195, y = Math.round(box.y + box.height / 2);
      const send = (type, points) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: points });
      await send("touchStart", [{ x, y }]);
      for (let i = 1; i <= 5; i += 1) await send("touchMove", [{ x: x + i, y: y + (dy * i) / 5 }]);
      for (let i = 1; i <= 8; i += 1) await send("touchMove", [{ x: x + (dx * i) / 8, y: y + dy }]);
      await send("touchEnd", []);
      await page.waitForTimeout(300);
      const missed = await swipeAt(page, card + 1);
      if (missed) return { failure: `a drifting swipe was lost: ${missed}` };
    }
    const scrolled = await page.evaluate(() => scrollY);
    return { shown_width_px: Number(spots[0].split(",")[2]), failure: new Set(spots).size > 1 ? `the chart moved between cards: ${spots.join(" / ")}` : scrolled ? `the page scrolled ${scrolled} px` : null };
  } },
];

async function startServer() {
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", String(PORT), "-H", "127.0.0.1"], {
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: FIXTURE_DB, NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture" }, stdio: "ignore", detached: process.platform !== "win32",
  });
  const stop = () => {
    if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid);
  };
  const baseUrl = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 90; i += 1) {
    if (child.exitCode !== null) throw new Error("the dev server stopped before it was ready");
    if (await fetch(baseUrl).then((r) => r.ok, () => false)) return { baseUrl, stop };
    await new Promise((done) => setTimeout(done, 1000));
  }
  stop();
  throw new Error("the dev server did not answer in 90 seconds");
}

async function main() {
  const out = arg("out") ?? join("test-results", "phone-use");
  const picturePath = arg("picture");
  const picture = picturePath ? readFileSync(picturePath) : null;
  mkdirSync(out, { recursive: true });
  const pw = await loadPlaywright();
  const browser = pw && await launchBrowser(pw.chromium);
  if (!browser) process.exit(1);
  const git = (...args) => spawnSync("git", args, { encoding: "utf8" }).stdout.trim();
  // Read before the dev server starts: it rewrites next-env.d.ts, which would look like a local change.
  const version = git("rev-parse", "HEAD") + (git("status", "--porcelain", "--untracked-files=no") ? "+local-changes" : "");
  const server = arg("base-url") ? { baseUrl: arg("base-url").replace(/\/+$/, ""), stop() {} } : await startServer();

  const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const evidence = {
    surface: arg("only") === "swipe" ? "swipe" : "eye", version,
    target: "fixture", rig: null, pages: {}, failures: [], saves_captured: 0, unintended_saves: 0, pictures: [], shots: [],
    unverified: ["iphone-focus-zoom", "iphone-keyboard", "real-thumb-reach"], saw: "", exceptions: [], verdict: "",
  };
  const shoot = async (page, slot) => {
    const bytes = await page.screenshot({ path: join(out, `${slot}.png`) });
    evidence.shots.push({ slot, sha256: sha256(bytes) });
  };
  const report = (label, failures) => {
    console.log(`${failures.length ? "FAIL" : "PASS"} ${label}${failures.length ? `: ${failures.join(" | ")}` : ""}`);
    evidence.failures.push(...failures.map((failure) => `${label}: ${failure}`));
  };

  try {
    const planted = await plantedBadPageFails(browser);
    report("planted bad page is caught", planted ? [] : ["the checks missed a page with known faults"]);

    for (const path of arg("only") === "eye" ? ["/eye"] : arg("only") === "swipe" ? ["/experiences/swipe", "/experiences/swipe-lab", "/experiences/place", "/experiences/manage"] : PAGES) {
      await phonePage(browser, { picture }, async ({ page, errors }) => {
        try {
          await page.goto(server.baseUrl + path, { waitUntil: "domcontentloaded", timeout: 60_000 });
          await page.locator("main").first().waitFor({ timeout: 30_000 });
          await page.waitForTimeout(1200);
          const facts = await page.evaluate(measurePage);
          evidence.rig ??= { innerWidth: facts.innerWidth, touch: facts.touch, planted_bad_page_failed: planted };
          evidence.pages[path] = { min_text_px: facts.typed.length ? Math.min(...facts.typed.map((t) => t.px)) : null, past_right_edge: facts.pastRightEdge };
          report(path, pageFailures(facts, errors));
        } catch (error) {
          report(path, [`did not load: ${error.message.split("\n")[0]}`]);
        }
      });
    }

    for (const { slot, act, options } of arg("only") === "swipe" ? [] : EYE_JOURNEYS) {
      await phonePage(browser, { picture, ...options }, async (use) => {
        try {
          await use.page.goto(`${server.baseUrl}/eye`, { waitUntil: "domcontentloaded" });
          await use.page.locator(".eye-deck-open").first().tap({ timeout: 60_000 });
          await use.page.locator(PICTURE).waitFor();
          await use.page.waitForTimeout(400);
          const result = await act(use);
          evidence.saves_captured += result.saves ?? 0;
          evidence.unintended_saves += result.unintended ?? 0;
          if (result.shown_width_px) evidence.pictures.push({ file: picturePath && basename(picturePath), sha256: picture && sha256(picture), shown_width_px: result.shown_width_px });
          await shoot(use.page, slot);
          const failures = [...(result.failure ? [result.failure] : []), ...pageFailures(await use.page.evaluate(measurePage), use.errors)];
          report(`eye ${slot}`, failures);
          if (picture && slot === "01-ready") {
            await use.page.locator(PICTURE).scrollIntoViewIfNeeded();
            await shoot(use.page, "06-picture-in-card");
          }
        } catch (error) {
          report(`eye ${slot}`, [`could not finish: ${error.message.split("\n")[0]}`]);
        }
      });
    }
    for (const { slot, act } of arg("only") === "eye" ? [] : SWIPE_JOURNEYS) {
      await phonePage(browser, { picture }, async (use) => {
        try {
          await use.page.goto(`${server.baseUrl}/experiences/swipe`, { waitUntil: "domcontentloaded" });
          await use.page.locator(".swipe-stack-head").waitFor({ timeout: 30_000 });
          await use.page.waitForTimeout(400);
          const result = await act(use);
          if (result.shown_width_px) evidence.pictures.push({ file: "swipe trainer card", sha256: null, shown_width_px: result.shown_width_px });
          if (result.save_bottom_px) evidence.pictures.push({ file: `swipe buttons end at y ${result.save_bottom_px}`, sha256: null, shown_width_px: null });
          await shoot(use.page, slot);
          const failures = [...(result.failure ? [result.failure] : []), ...pageFailures(await use.page.evaluate(measurePage), use.errors)];
          report(`swipe ${slot}`, failures);
        } catch (error) {
          report(`swipe ${slot}`, [`could not finish: ${error.message.split("\n")[0]}`]);
        }
      });
    }
    await phonePage(browser, {}, async ({ page }) => {
      await page.goto(`${server.baseUrl}/experiences/teach`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(1500);
      await shoot(page, "02-parent");
    });
  } finally {
    await browser.close();
    server.stop();
    evidence.shots.sort((a, b) => a.slot.localeCompare(b.slot));
    writeFileSync(join(out, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  }
  console.log(`\n${evidence.failures.length ? `${evidence.failures.length} failure(s)` : "All phone checks passed"}. Evidence: ${out}`);
  console.log("Next: open the pictures, then fill in saw and verdict in evidence.json. A script pass is not a verdict.");
  if (evidence.failures.length) process.exitCode = 1;
}

if (process.argv[1]?.endsWith("check-phone-use.mjs")) await main();
