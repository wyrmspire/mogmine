import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

// iOS zooms the page when a text box under 16px is tapped (docs/08). The rule was written on 2026-11-14 and
// EYE, Teaching, Practice Review, Drills and Memory still shipped smaller boxes, so it is checked here.

const root = join(import.meta.dirname, "..", "..");
const files = (dir: string, extension: string): string[] => readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(extension)).map((name) => join(dir, name));

/** Class names used directly on an input, textarea or select. */
function typedClasses(): Set<string> {
  const names = new Set<string>();
  for (const file of [...files("app", ".tsx"), ...files("components", ".tsx")]) {
    for (const [, classes] of readFileSync(join(root, file), "utf8").matchAll(/<(?:input|textarea|select)\b[^>]*?className="([^"]+)"/g)) {
      classes.split(/\s+/).forEach((name) => names.add(name));
    }
  }
  return names;
}

function smallTextBoxes(css: string, classes: Set<string>): string[] {
  const bad: string[] = [];
  for (const [, selectors, body] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const typed = selectors.split(",").map((part) => part.trim()).filter((part) => {
      const subject = part.split(/[\s>+~]+/).at(-1) ?? "";
      if (/::|type="?(?:checkbox|radio|range|file)/.test(subject)) return false;
      return /^(?:input|textarea|select)\b/.test(subject) || (subject.match(/\.[\w-]+/g) ?? []).some((name) => classes.has(name.slice(1)));
    });
    if (!typed.length || typed.includes("button")) continue;
    let size: string | null = null;
    for (const declaration of body.split(";")) {
      const colon = declaration.indexOf(":");
      const property = declaration.slice(0, colon).trim();
      const value = declaration.slice(colon + 1).trim();
      if (property === "font" || property === "font-size") size = value;
    }
    if (size === null) continue;
    const small = /\binherit\b/.test(size) || (!/max\(\s*16px/.test(size)
      && [...size.matchAll(/([\d.]+)(px|rem|em)\b/g)].slice(0, 1).some(([, n, unit]) => Number(n) * (unit === "px" ? 1 : 16) < 16));
    if (small) bad.push(`${typed.join(", ")} { font: ${size} }`);
  }
  return bad;
}

test("every text box Chris can type in is at least 16px", () => {
  const classes = typedClasses();
  const base = "button, input, textarea, select { font: inherit; color: inherit; }";
  const globals = readFileSync(join(root, "app/globals.css"), "utf8");
  assert.ok(globals.includes(base));
  const next = globals.slice(globals.indexOf(base) + base.length, globals.indexOf(base) + base.length + 300);
  assert.ok(next.includes("input, textarea, select { font-size: max(16px, 1em); }"), "globals.css: the 16px rule must follow the base font rule");
  const bad = files("app", ".css").flatMap((file) => smallTextBoxes(readFileSync(join(root, file), "utf8").replace(base, ""), classes)
    .map((rule) => `${file}: ${rule}`));
  assert.deepEqual(bad, []);
});

/** Inline sizes set on the text boxes of one component file. A tag ends at "/>" or, for select and textarea, at its close. */
function smallInlineSizes(source: string): string[] {
  return [...source.matchAll(/<(input|textarea|select)\b([\s\S]*?)(?:\/>|<\/\1>)/g)].flatMap(([, , tag]) =>
    /type="(?:checkbox|radio|range|file)"/.test(tag) ? []
      : [...tag.matchAll(/\b(?:font|fontSize):\s*("[^"]*"|[\d.]+)/g)].map(([, value]) => value.replaceAll('"', ""))
        .filter((value) => value === "inherit" || (!value.startsWith("max(16px") && parseFloat(value) * (value.endsWith("em") ? 16 : 1) < 16)));
}

test("inline styles never shrink a text box", () => {
  const bad = [...files("app", ".tsx"), ...files("components", ".tsx")]
    .flatMap((file) => smallInlineSizes(readFileSync(join(root, file), "utf8")).map((size) => `${file}: ${size}`));
  assert.deepEqual(bad, []);
  assert.deepEqual(smallInlineSizes('<input onChange={(e) => go(e)} style={{ fontSize: "0.75rem" }} /><input style={{ fontSize: 13 }} /><input style={{ font: "inherit" }} />'), ["0.75rem", "13", "inherit"]);
  assert.deepEqual(smallInlineSizes('<input style={{ fontSize: "max(16px, 1rem)" }} /><p style={{ fontSize: 9 }} />'), []);
});

test("the check catches the sizes that shipped before", () => {
  const none = new Set<string>();
  assert.equal(smallTextBoxes(".eye-field textarea { font: inherit; }", none).length, 1);
  assert.equal(smallTextBoxes(".studio-read textarea{font:inherit;font-size:14px}", none).length, 1);
  assert.equal(smallTextBoxes(".drill-playbook select { font-size: 0.875rem; }", none).length, 1);
  assert.equal(smallTextBoxes(".note-input { font-size: 13px; }", new Set(["note-input"])).length, 1);
  assert.deepEqual(smallTextBoxes(".a textarea { font: inherit; font-size: 16px; } .b input { font: 650 max(16px, 1rem) mono; } .c label { font-size: 12px; } .d input[type=\"checkbox\"] { font-size: 9px; }", none), []);
});
