#!/usr/bin/env node
// Responsive visual & layout regression runner (RM-B10, docs/29-responsive-regression-plan.md).
// Checks mobile (390x844) and desktop (1280x900) across the 6 canonical surfaces for zero horizontal
// overflow, zero uncaught pageerror events, and visible main/nav landmarks.

import { mkdirSync } from "node:fs";
import { join } from "node:path";

export const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844, isMobile: true, hasTouch: true },
  { name: "desktop", width: 1280, height: 900, isMobile: false, hasTouch: false },
];

export const DEFAULT_TRADE_ID = "mes-opening-scalp";

export function buildRoutes(tradeId = DEFAULT_TRADE_ID) {
  return [
    { key: "today", path: "/" },
    { key: "feed", path: "/feed" },
    { key: "review", path: "/review" },
    { key: "tune", path: "/tune" },
    { key: "strategy-lab", path: "/strategy-lab" },
    { key: "trade-detail", path: `/trades/${encodeURIComponent(tradeId)}` },
  ];
}

function parseArgs(argv) {
  const opts = {
    baseUrl: process.env.BASE_URL || "http://127.0.0.1:3000",
    screenshotsDir: null,
    tradeId: DEFAULT_TRADE_ID,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--base-url" && argv[i + 1]) opts.baseUrl = argv[++i];
    else if (arg.startsWith("--base-url=")) opts.baseUrl = arg.slice("--base-url=".length);
    else if (arg === "--screenshots" && argv[i + 1]) opts.screenshotsDir = argv[++i];
    else if (arg.startsWith("--screenshots=")) opts.screenshotsDir = arg.slice("--screenshots=".length);
    else if (arg === "--trade-id" && argv[i + 1]) opts.tradeId = argv[++i];
    else if (arg.startsWith("--trade-id=")) opts.tradeId = arg.slice("--trade-id=".length);
  }
  opts.baseUrl = opts.baseUrl.replace(/\/+$/, "");
  return opts;
}

export async function loadPlaywright() {
  for (const pkg of ["playwright", "playwright-core"]) {
    try {
      const mod = await import(pkg);
      if (mod?.chromium) return mod;
    } catch {
      // Try next candidate package.
    }
  }
  console.error(
    "Playwright is not installed in this environment. Install it with `npm install --no-save playwright` and run `npx playwright install chromium`, or set CHROME_BIN with playwright-core.",
  );
  return null;
}

export async function launchBrowser(chromium) {
  const executablePath = process.env.CHROME_BIN || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;
  try {
    return await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  } catch (err) {
    const detail = err instanceof Error ? err.message.split("\n")[0] : String(err);
    console.error(
      `Chromium browser binary is unavailable (${detail}). Run \`npx playwright install chromium\` or set CHROME_BIN to a Chromium/Chrome executable.`,
    );
    return null;
  }
}

async function checkRoute(page, baseUrl, viewport, route, screenshotsDir) {
  const pageErrors = [];
  const onPageError = (err) => pageErrors.push(err instanceof Error ? err.message : String(err));
  page.on("pageerror", onPageError);

  try {
    const url = `${baseUrl}${route.path}`;
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await page.waitForSelector('main, [role="main"]', { state: "visible", timeout: 10_000 });
    await page.waitForTimeout(250);

    const status = response ? response.status() : 0;
    const metrics = await page.evaluate(() => {
      const doc = document.documentElement;
      const isVisible = (el) => {
        if (!el) return false;
        const style = window.getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const mains = [...document.querySelectorAll('main, [role="main"]')];
      const navs = [...document.querySelectorAll('nav, [role="navigation"]')];
      return {
        scrollWidth: doc.scrollWidth,
        innerWidth: window.innerWidth,
        mainVisible: mains.some(isVisible),
        navVisible: navs.some(isVisible),
      };
    });

    if (screenshotsDir) {
      await page.screenshot({
        path: join(screenshotsDir, `${viewport.name}-${route.key}.png`),
        fullPage: false,
      });
    }

    const failures = [];
    if (status >= 400) failures.push(`HTTP ${status}`);
    if (pageErrors.length > 0) failures.push(`pageerror: ${pageErrors.join("; ")}`);
    if (metrics.scrollWidth > metrics.innerWidth) {
      failures.push(`horizontal overflow: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`);
    }
    if (!metrics.mainVisible) failures.push("main landmark not visible");
    if (!metrics.navVisible) failures.push("nav landmark not visible");

    return { ok: failures.length === 0, failures, metrics };
  } catch (err) {
    const msg = err instanceof Error ? err.message.split("\n")[0] : String(err);
    return { ok: false, failures: [`navigation/check failed: ${msg}`], metrics: null };
  } finally {
    page.off("pageerror", onPageError);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      "Usage: node scripts/check-responsive-regression.mjs [--base-url http://127.0.0.1:3000] [--screenshots <dir>] [--trade-id mes-opening-scalp]",
    );
    return;
  }

  const pw = await loadPlaywright();
  if (!pw) process.exit(1);

  const browser = await launchBrowser(pw.chromium);
  if (!browser) process.exit(1);

  if (opts.screenshotsDir) mkdirSync(opts.screenshotsDir, { recursive: true });
  const routes = buildRoutes(opts.tradeId);
  const failures = [];

  try {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        isMobile: viewport.isMobile,
        hasTouch: viewport.hasTouch,
        deviceScaleFactor: 1,
        colorScheme: "dark",
      });
      const page = await context.newPage();

      for (const route of routes) {
        const res = await checkRoute(page, opts.baseUrl, viewport, route, opts.screenshotsDir);
        const tag = `[${viewport.name} ${viewport.width}x${viewport.height}] ${route.path}`;
        if (res.ok) {
          console.log(`PASS ${tag} (scrollWidth=${res.metrics.scrollWidth} <= ${res.metrics.innerWidth})`);
        } else {
          console.error(`FAIL ${tag}: ${res.failures.join(" | ")}`);
          failures.push(`${tag}: ${res.failures.join(" | ")}`);
        }
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }

  if (failures.length > 0) {
    console.error(`\nResponsive regression failed (${failures.length} check(s)).`);
    process.exit(1);
  }
  console.log(`\nResponsive regression passed (${VIEWPORTS.length * routes.length} checks).`);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("check-responsive-regression.mjs")) {
  await main();
}
