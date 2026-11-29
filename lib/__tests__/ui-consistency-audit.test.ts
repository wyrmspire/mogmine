import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const ROOT = path.resolve(process.cwd());
const COMPONENTS_DIR = path.join(ROOT, "components");

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf-8");
}

function listComponentFiles(): string[] {
  return fs
    .readdirSync(COMPONENTS_DIR)
    .filter((name) => name.endsWith(".tsx"))
    .sort();
}

/**
 * Extract full JSX opening tags for `<tagName ...>` while respecting `{ ... }` expressions
 * (so `=>` inside `onClick={() => ...}` does not prematurely terminate the tag).
 */
function extractOpeningTags(src: string, tagName: string): string[] {
  const tags: string[] = [];
  const needle = `<${tagName}`;
  let idx = 0;
  while (idx < src.length) {
    const start = src.indexOf(needle, idx);
    if (start === -1) break;
    const afterName = src[start + needle.length];
    if (afterName !== " " && afterName !== "\n" && afterName !== "\r" && afterName !== "\t" && afterName !== ">") {
      idx = start + needle.length;
      continue;
    }
    let pos = start + needle.length;
    let braceDepth = 0;
    let quote: string | null = null;
    while (pos < src.length) {
      const ch = src[pos];
      if (quote) {
        if (ch === "\\" && pos + 1 < src.length) {
          pos += 2;
          continue;
        }
        if (ch === quote) quote = null;
        pos += 1;
        continue;
      }
      if (ch === "\"" || ch === "'" || ch === "`") {
        quote = ch;
      } else if (ch === "{") {
        braceDepth += 1;
      } else if (ch === "}" && braceDepth > 0) {
        braceDepth -= 1;
      } else if (ch === ">" && braceDepth === 0) {
        tags.push(src.slice(start, pos + 1));
        pos += 1;
        break;
      }
      pos += 1;
    }
    idx = pos;
  }
  return tags;
}

const GOLD_HEX_PATTERN = /#(?:d4af37|f7df8e|96731e|dfc99b|ae9665|fbbf24|d97706)\b/gi;
const ANY_HEX_PATTERN = /#[0-9a-f]{3,8}\b/gi;

test("RM-B8: zero hardcoded gold hexes across components/*.tsx outside TuneScreen PRESET_META", () => {
  const violations: string[] = [];
  for (const file of listComponentFiles()) {
    let src = readSource(path.join("components", file));
    if (file === "TuneScreen.tsx") {
      src = src.replace(/const PRESET_META:[\s\S]*?^\};/m, "");
    }
    const matches = src.match(GOLD_HEX_PATTERN);
    if (matches?.length) {
      violations.push(`${file}: ${matches.join(", ")}`);
    }
  }
  assert.deepEqual(violations, [], `Hardcoded gold hexes found outside PRESET_META: ${violations.join("; ")}`);
});

test("RM-B8: audited financial display cards use shared surfaces, tokens, and .num / tabular-nums", () => {
  const cardFiles = [
    "components/AccountCard.tsx",
    "components/PlanCard.tsx",
    "components/PlaybookCard.tsx",
    "components/AccountGuardrailsCard.tsx",
    "components/ChallengeCard.tsx",
    "components/RunningStatsCard.tsx",
  ] as const;

  for (const relPath of cardFiles) {
    const src = readSource(relPath);
    assert.match(src, /\bspecular-card\b/, `${relPath} must use shared .specular-card surface`);
    assert.match(src, /\bnum\b|tabular-nums/, `${relPath} must apply .num or tabular-nums to numeric/date readouts`);
    assert.equal(src.match(ANY_HEX_PATTERN), null, `${relPath} must not hardcode color hexes`);
  }

  const dayChrome = readSource("components/DayReviewChrome.tsx");
  assert.match(dayChrome, /\bbtn-secondary\b/, "DayReviewChrome.tsx must use shared .btn-secondary controls");
  assert.match(dayChrome, /\bbanner\b/, "DayReviewChrome.tsx must use shared .banner surface for status/error");
  assert.match(dayChrome, /\bnum\b/, "DayReviewChrome.tsx must apply .num to session date heading");
  assert.equal(dayChrome.match(ANY_HEX_PATTERN), null, "DayReviewChrome.tsx must not hardcode color hexes");

  const accountCard = readSource("components/AccountCard.tsx");
  assert.match(accountCard, /\btag-chip\b/, "AccountCard.tsx must use .tag-chip for account mode badge");
  assert.match(accountCard, /\bbtn-secondary\b/, "AccountCard.tsx must use .btn-secondary");
  assert.match(accountCard, /\bbtn-ghost\b/, "AccountCard.tsx must use .btn-ghost");

  const planCard = readSource("components/PlanCard.tsx");
  assert.match(planCard, /\btag-chip\b/, "PlanCard.tsx must use .tag-chip for bias badge");
  assert.match(planCard, /\bbtn-secondary\b/, "PlanCard.tsx must use .btn-secondary");
  assert.doesNotMatch(planCard, /\bseal\b/, "PlanCard.tsx must not use .seal.full gold on bias badge");

  const runningStats = readSource("components/RunningStatsCard.tsx");
  assert.match(runningStats, /formatRateWithCount\(/, "RunningStatsCard.tsx must use DS-03 formatRateWithCount");
});

test("RM-B8: audited components enforce >= 44px tap targets on interactive controls", () => {
  const inlineEnforcedFiles = [
    "components/AccountCard.tsx",
    "components/PlanCard.tsx",
    "components/PlaybookCard.tsx",
    "components/DayReviewChrome.tsx",
  ] as const;

  for (const relPath of inlineEnforcedFiles) {
    const src = readSource(relPath);
    for (const tagName of ["button", "Link", "select"] as const) {
      const tags = extractOpeningTags(src, tagName);
      for (const tag of tags) {
        assert.match(
          tag,
          /minHeight:\s*(?:4[4-9]|[5-9]\d|\d{3,})/,
          `${relPath} <${tagName}> must enforce >= 44px minHeight: ${tag.slice(0, 100)}`,
        );
      }
    }
    const roleButtons = extractOpeningTags(src, "div").filter((tag) => /role="button"/.test(tag));
    for (const tag of roleButtons) {
      assert.match(
        tag,
        /minHeight:\s*(?:4[4-9]|[5-9]\d|\d{3,})/,
        `${relPath} role="button" must enforce >= 44px minHeight: ${tag.slice(0, 100)}`,
      );
    }
  }

  const challengeCard = readSource("components/ChallengeCard.tsx");
  assert.match(challengeCard, /minHeight:\s*44/, "ChallengeCard.tsx interactive controls must enforce >= 44px");

  const globalsCss = readSource("app/globals.css");
  assert.match(
    globalsCss,
    /\.running-option span,\s*\.running-breakdown-options button\s*\{[^}]*min-height:\s*44px/,
    "RunningStatsCard.tsx controls must enforce min-height: 44px in globals.css",
  );
});
