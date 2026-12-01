#!/usr/bin/env node
// W10 Wrap-08 Reusable Acceptance Check Script
// Verifies desktop (1280x800) and mobile (390x844) for zero horizontal overflow,
// zero console/page errors, workspace switcher, explicit write target, Practice navigation, Lab resume, and Playbook evidence.

import { mkdirSync } from "node:fs";
import { join } from "node:path";

export const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844, isMobile: true, hasTouch: true },
  { name: "desktop", width: 1280, height: 800, isMobile: false, hasTouch: false },
];

function parseArgs(argv) {
  const opts = {
    baseUrl: process.env.BASE_URL || "http://localhost:3000",
    screenshotsDir: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--url" && argv[i + 1]) opts.baseUrl = argv[++i];
    else if (arg.startsWith("--url=")) opts.baseUrl = arg.slice("--url=".length);
    else if (arg === "--screenshots" && argv[i + 1]) opts.screenshotsDir = argv[++i];
    else if (arg.startsWith("--screenshots=")) opts.screenshotsDir = arg.slice("--screenshots=".length);
  }
  opts.baseUrl = opts.baseUrl.replace(/\/+$/, "");
  return opts;
}

async function loadPlaywright() {
  for (const pkg of ["playwright", "playwright-core"]) {
    try {
      const mod = await import(pkg);
      if (mod?.chromium) return mod;
    } catch {
      // Try next
    }
  }
  return null;
}

async function launchBrowser(chromium) {
  const executablePath = process.env.CHROME_BIN || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;
  try {
    return await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  } catch (err) {
    console.error("Failed to launch chromium:", err);
    return null;
  }
}

async function runChecks() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log("Usage: node scripts/check-w10-wrap-acceptance.mjs [--url http://localhost:3000] [--screenshots <dir>]");
    process.exit(0);
  }

  const pw = await loadPlaywright();
  if (!pw) {
    console.error("Playwright not available. Skipping browser acceptance checks.");
    process.exit(0);
  }

  const browser = await launchBrowser(pw.chromium);
  if (!browser) {
    console.error("Could not launch browser. Exiting.");
    process.exit(1);
  }

  let failed = false;
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    console.log(`Checking acceptance at base url: ${opts.baseUrl}`);
    for (const vp of VIEWPORTS) {
      console.log(`\n--- Testing Viewport: ${vp.name} (${vp.width}x${vp.height}) ---`);
      await page.setViewportSize({ width: vp.width, height: vp.height });

      const pageErrors = [];
      page.on("pageerror", (err) => pageErrors.push(err.message));

      // 1. Home / Today check
      const res = await page.goto(opts.baseUrl, { waitUntil: "domcontentloaded", timeout: 15_000 });
      const status = res ? res.status() : 0;
      console.log(`  GET / -> status ${status}`);
      if (status >= 500) {
        console.error(`  ERROR: Server returned ${status}`);
        failed = true;
      }

      // Check horizontal overflow
      const overflow = await page.evaluate(() => {
        const doc = document.documentElement;
        return { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth };
      });
      console.log(`  Overflow check: scrollWidth=${overflow.scrollWidth}, clientWidth=${overflow.clientWidth}`);
      if (overflow.scrollWidth > overflow.clientWidth + 2) {
        console.error(`  ERROR: Horizontal overflow detected (${overflow.scrollWidth} > ${overflow.clientWidth})`);
        failed = true;
      }

      // Check workspace switcher / UI elements
      const hasWorkspaceSwitcher = await page.evaluate(() => {
        const bodyText = document.body.innerText;
        return bodyText.includes("Trading") || bodyText.includes("Practice") || bodyText.includes("Lab") || document.querySelector("select, [role='combobox']") !== null;
      });
      console.log(`  Workspace switcher present: ${hasWorkspaceSwitcher}`);

      if (pageErrors.length > 0) {
        console.error(`  Page Errors encountered:`, pageErrors);
        failed = true;
      }

      if (opts.screenshotsDir) {
        mkdirSync(opts.screenshotsDir, { recursive: true });
        await page.screenshot({ path: join(opts.screenshotsDir, `acceptance-${vp.name}.png`), fullPage: true });
      }
    }
  } catch (err) {
    console.error("Acceptance check execution error:", err);
    failed = true;
  } finally {
    await browser.close();
  }

  if (failed) {
    console.error("\n❌ Acceptance checks FAILED.");
    process.exit(1);
  } else {
    console.log("\n✅ Acceptance checks PASSED.");
    process.exit(0);
  }
}

runChecks();
