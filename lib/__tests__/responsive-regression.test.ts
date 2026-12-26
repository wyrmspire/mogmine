import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = process.cwd();
const read = (relPath: string) => readFileSync(join(ROOT, relPath), "utf8");

const globalsCss = read("app/globals.css");
const chartPolishCss = read("app/chart-polish.css");
const labCss = read("app/lab.css");
const studioCss = read("app/studio-shell.css");
const practiceReview = read("components/PracticeReviewStudio.tsx");
const runnerScript = read("scripts/check-responsive-regression.mjs");

function extractMediaBlock(css: string, query: string): string {
  const idx = css.indexOf(query);
  assert.notEqual(idx, -1, `Expected media query ${query} in CSS`);
  const start = css.indexOf("{", idx);
  assert.notEqual(start, -1, `Expected opening brace for ${query}`);
  let depth = 0;
  for (let i = start; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(start + 1, i);
    }
  }
  throw new Error(`Unclosed media query block for ${query}`);
}

test("RM-B10: root and page containers guard against horizontal overflow", () => {
  assert.match(globalsCss, /html\s*\{[^}]*overflow-x:\s*(clip|hidden)/);
  assert.match(globalsCss, /\.shell\s*\{[^}]*overflow-x:\s*(clip|hidden)/);
  assert.match(labCss, /\.lab-page\s*\{[^}]*overflow-x:\s*(clip|hidden)/);
});

test("RM-B10: mobile (390x844) vs desktop (>= 1024px) breakpoints govern .two-col, .dock/.topnav, .trade-levels-card, and chart frame clamps", () => {
  const desktopBlock = extractMediaBlock(globalsCss, "@media (min-width: 1024px)");

  // Mobile base hides .topnav and shows .dock; desktop >= 1024px flips them.
  assert.match(globalsCss, /\.topnav\s*\{\s*display:\s*none;\s*\}/);
  assert.match(globalsCss, /\.dock\s*\{[^}]*display:\s*grid;/);
  assert.match(desktopBlock, /\.dock\s*\{\s*display:\s*none;\s*\}/);
  assert.match(desktopBlock, /\.topnav\s*\{[^}]*display:\s*flex;/);

  // .two-col activates 2-column grid at >= 1024px.
  assert.match(desktopBlock, /\.two-col\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:/);

  // .trade-levels-card keeps inset mobile margins and resets inline margin at >= 1024px.
  assert.match(globalsCss, /\.trade-levels-card\s*\{[^}]*margin:\s*10px\s+16px\s+4px;/);
  assert.match(desktopBlock, /\.trade-levels-card\s*\{[^}]*margin-inline:\s*0;/);

  // Chart frame height clamps exist for both mobile (<= 600px) and desktop (>= 1024px).
  assert.match(desktopBlock, /\.chart-frame\s*\{[^}]*height:\s*clamp\(/);
  assert.match(chartPolishCss, /@media\s*\(max-width:\s*600px\)[\s\S]*?\.chart-frame\s*\{[^}]*height:\s*clamp\(/);
});

test("RM-B10 / DS-09: visible :focus-visible outline rules exist and are not shadowed by outline: none", () => {
  assert.match(globalsCss, /:focus-visible\s*\{[^}]*outline:\s*2px\s+solid\s+var\(--text-primary\)/);
  assert.match(globalsCss, /\.skip-link:focus-visible\s*\{[^}]*outline:\s*2px\s+solid\s+var\(--text-primary\)/);
  assert.match(globalsCss, /textarea:focus-visible,\s*input:focus-visible,\s*select:focus-visible\s*\{[^}]*outline:\s*2px\s+solid\s+var\(--text-primary\)/);
  assert.match(globalsCss, /\.switch-hit:focus-visible\s+\.switch\s*\{[^}]*outline:\s*2px\s+solid\s+var\(--text-primary\)/);
  assert.match(globalsCss, /\.challenge-row-link:focus-visible\s*\{[^}]*outline:\s*2px\s+solid\s+var\(--text-primary\)/);
  assert.match(globalsCss, /\.running-option\s+input:focus-visible\s*\+\s*span\s*\{[^}]*outline:\s*2px\s+solid\s+var\(--text-primary\)/);

  // Ensure form input :focus-visible rule appears after the last `outline: none` on inputs/textareas.
  const lastOutlineNoneIdx = Math.max(
    globalsCss.lastIndexOf(".field input, .field select {"),
    globalsCss.lastIndexOf(".price-row input {"),
    globalsCss.lastIndexOf(".inline-form input {"),
    globalsCss.lastIndexOf(".stage-panel textarea {"),
    globalsCss.lastIndexOf(".add-notes-section textarea {"),
  );
  assert.ok(lastOutlineNoneIdx !== -1, "expected base form input/textarea rules");
  const formFocusVisibleIdx = globalsCss.indexOf(".inline-form input:focus-visible");
  assert.ok(formFocusVisibleIdx > lastOutlineNoneIdx, "form input :focus-visible rule must follow base outline: none rules");
});

test("RM-B10: check-responsive-regression.mjs covers 390x844, 1280x900, all 6 canonical routes, and required checks", () => {
  const lines = runnerScript.split(/\r\n|\r|\n/).length - (/(?:\r\n|\r|\n)$/.test(runnerScript) ? 1 : 0);
  assert.ok(lines > 0 && lines <= 220, `scripts/check-responsive-regression.mjs has ${lines} lines (expected <= 220)`);

  // Both canonical viewports from docs/29-responsive-regression-plan.md
  assert.match(runnerScript, /width:\s*390,\s*height:\s*844/);
  assert.match(runnerScript, /width:\s*1280,\s*height:\s*900/);

  // All 6 canonical routes
  for (const route of ["\"/\"", "\"/feed\"", "\"/review\"", "\"/tune\"", "\"/strategy-lab\""]) {
    assert.ok(runnerScript.includes(route), `Expected canonical route ${route} in runner`);
  }
  assert.match(runnerScript, /`\/trades\/\$\{encodeURIComponent\(tradeId\)\}`/);

  // Required checks: horizontal overflow, pageerror, landmarks, screenshots flag, graceful Playwright check
  assert.match(runnerScript, /scrollWidth/);
  assert.match(runnerScript, /innerWidth/);
  assert.match(runnerScript, /pageerror/);
  assert.match(runnerScript, /main/);
  assert.match(runnerScript, /nav/);
  assert.match(runnerScript, /--screenshots/);
  assert.match(runnerScript, /Playwright is not installed/);
});

test("look debt: practice-review chart is mobile-designed, never a sideways desktop chart", () => {
  // Chris 2026-12-16 22:54 CT: a horizontal-scroll chart is not a mobile chart.
  assert.doesNotMatch(studioCss, /\.studio-chart\{min-width:720px\}/);
  assert.doesNotMatch(studioCss, /\.studio-canvas\{overflow-x:auto\}/);
  // The shared renderer writes a fixed pixel width. Without this rule a phone loses the price scale.
  assert.match(studioCss, /\.studio-canvas svg\{display:block;width:100%;height:auto\}/);
  assert.match(practiceReview, /matchMedia\("\(max-width: 759px\)"\)/);
  assert.match(practiceReview, /mobile \? 400 : 1200/);
});
