// Anything pinned to the top of the page must sit below the top bar, whose height changes with the screen.
// The Lab tabs and the day headings were pinned at 0, 8 and 56 px, and the bar (64 to 117 px) covered them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";

// The bar itself, the full-height side menu beside it, and a table heading pinned inside its own scrolling box.
const ALLOWED = [".topbar", ".studio-sidebar", ".lab-map thead th"];

test("everything pinned to the top uses the top bar's measured height", () => {
  const wrong: string[] = [];
  let checked = 0;
  for (const file of globSync("app/**/*.css")) {
    const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const top = /(?:^|[;\s])top:\s*([^;]+)/.exec(body)?.[1];
      if (!/position:\s*(?:-webkit-)?sticky/.test(body) || !top || ALLOWED.includes(selector.trim())) continue;
      checked += 1;
      if (!top.includes("--pinned-top")) wrong.push(`${file} ${selector.trim()}: top ${top}`);
    }
  }
  assert.deepEqual(wrong, []);
  assert.ok(checked >= 5, `only ${checked} pinned rules found`);
});
