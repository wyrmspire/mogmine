// RM-M4 / DS-09: Accessibility interaction audit across Today cockpit, Trade Detail, Review,
// Feed, Tools (ArchiveStatusCard, StoragePersistRow, SampleDataControls), and Strategy Lab.
// Source-contract tests in the style of a11y-core-screens.test.ts and shield-and-a11y-finish.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const ROOT = process.cwd();

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf-8");
}

function extractOpeningTags(src: string, tagName: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tagName}(?=[\\s>/])`, "g");
  let match: RegExpExecArray | null;
  while ((match = re.exec(src))) {
    let i = match.index + match[0].length;
    let brace = 0;
    let quote: string | null = null;
    while (i < src.length) {
      const ch = src[i];
      if (quote) {
        if (ch === "\\") {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else {
        if (ch === '"' || ch === "'" || ch === "`") quote = ch;
        else if (ch === "{") brace++;
        else if (ch === "}") brace = Math.max(0, brace - 1);
        else if (ch === ">" && brace === 0) {
          out.push(src.slice(match.index, i + 1));
          break;
        }
      }
      i++;
    }
  }
  return out;
}

const TODAY_COCKPIT_FILES = [
  "components/TodayDecisionCockpit.tsx",
  "components/NextActionsCard.tsx",
  "components/SessionSummaryCard.tsx",
  "components/CurrentFocusCard.tsx",
  "components/TodayScreen.tsx",
] as const;

const TRADE_DETAIL_FILES = ["components/TradeDetail.tsx"] as const;
const REVIEW_FILES = ["components/ReviewScreen.tsx", "components/ReviewCard.tsx", "components/ReviewQueueSummary.tsx"] as const;
const FEED_FILES = ["components/FeedScreen.tsx", "components/TradeRow.tsx"] as const;
const TOOLS_FILES = [
  "components/ArchiveStatusCard.tsx",
  "components/StoragePersistRow.tsx",
  "components/SampleDataControls.tsx",
] as const;

const STRATEGY_LAB_FILES = fs
  .readdirSync(path.join(ROOT, "components"))
  .filter((name) => name.startsWith("StrategyLab") && name.endsWith(".tsx"))
  .sort()
  .map((name) => `components/${name}`);

const ALL_AUDITED_FILES: readonly string[] = [
  ...TODAY_COCKPIT_FILES,
  ...TRADE_DETAIL_FILES,
  ...REVIEW_FILES,
  ...FEED_FILES,
  ...TOOLS_FILES,
  ...STRATEGY_LAB_FILES,
];

test("DS-09: zero pointer-only <div onClick> or <span onClick> across audited surfaces", () => {
  for (const file of ALL_AUDITED_FILES) {
    const src = readSource(file);
    const nonInteractiveClicks = [
      ...extractOpeningTags(src, "div"),
      ...extractOpeningTags(src, "span"),
    ].filter((tag) => {
      if (!/\bonClick\b/.test(tag)) return false;
      const hasKeyboardRole = /\brole=/.test(tag);
      const hasKeyboardHandler = /\bonKeyDown\b|\bonKeyUp\b/.test(tag);
      return !(hasKeyboardRole && hasKeyboardHandler);
    });
    assert.deepEqual(
      nonInteractiveClicks,
      [],
      `${file} must not attach pointer-only onClick to <div> or <span>`,
    );
  }
});

test("DS-09: every <button> declares an explicit type attribute across audited surfaces", () => {
  for (const file of ALL_AUDITED_FILES) {
    const src = readSource(file);
    const buttons = extractOpeningTags(src, "button");
    const missingType = buttons.filter((tag) => !/\btype="(?:button|submit)"/.test(tag));
    assert.deepEqual(missingType, [], `${file} has <button> without explicit type`);

    // Real <form> submits (Enter submits): the Mark editor and the Lab project-name form.
    if (file !== "components/StrategyLabMark.tsx" && file !== "components/StrategyLabProjectBar.tsx") {
      const nonButtonTypes = buttons.filter((tag) => !/\btype="button"/.test(tag));
      assert.deepEqual(nonButtonTypes, [], `${file} action buttons must use type="button"`);
    }
  }
});

test("DS-09: landmark <section> and role=\"region\" containers are labelled", () => {
  for (const file of ALL_AUDITED_FILES) {
    const src = readSource(file);
    const regions = extractOpeningTags(src, "[a-zA-Z]+").filter((tag) => /\brole="region"/.test(tag));
    const unlabelledRegions = regions.filter((tag) => !/\baria-label(?:ledby)?=/.test(tag));
    assert.deepEqual(unlabelledRegions, [], `${file} has role="region" without aria-label or aria-labelledby`);

    if (file === "components/TradeDetail.tsx") continue;
    const sections = extractOpeningTags(src, "section");
    const unlabelledSections = sections.filter((tag) => !/\baria-label(?:ledby)?=/.test(tag));
    assert.deepEqual(unlabelledSections, [], `${file} has <section> without aria-label or aria-labelledby`);
  }
});

test("DS-09: Today cockpit cards enforce landmarks, status roles, disclosures, and 44px targets", () => {
  const cockpit = readSource("components/TodayDecisionCockpit.tsx");
  assert.match(cockpit, /role="region"\s+aria-label="Today decision cockpit"/);

  const nextActions = readSource("components/NextActionsCard.tsx");
  assert.match(nextActions, /aria-expanded=\{expanded\}/);
  assert.match(nextActions, /aria-controls=\{expanded \? "next-actions-more-list" : undefined\}/);
  assert.match(nextActions, /minHeight: 44/);
  assert.match(nextActions, /aria-hidden="true">→/);

  const summary = readSource("components/SessionSummaryCard.tsx");
  assert.match(summary, /aria-labelledby="session-summary-title"/);
  assert.match(summary, /role="alert"/);
  assert.match(summary, /role="status"/);
  assert.doesNotMatch(summary, /#[0-9a-fA-F]{3,8}/);

  const focus = readSource("components/CurrentFocusCard.tsx");
  assert.match(focus, /aria-labelledby="current-focus-title"/);
  assert.ok((focus.match(/minHeight: 44, minWidth: 44/g) ?? []).length >= 2);
});

test("DS-09: Tools cards (ArchiveStatusCard, StoragePersistRow, SampleDataControls) enforce status roles and 44px controls", () => {
  const archive = readSource("components/ArchiveStatusCard.tsx");
  assert.match(archive, /aria-label="Market archive status"/);
  assert.match(archive, /role="alert"/);
  assert.match(archive, /role="status"/);
  assert.match(archive, /minHeight: 44, minWidth: 44/);
  assert.match(archive, /aria-label="Retry loading archive status"/);

  const storage = readSource("components/StoragePersistRow.tsx");
  assert.match(storage, /aria-label="Browser storage persistence"/);
  assert.match(storage, /role="status"/);
  assert.match(storage, /minHeight: 44, minWidth: 44/);

  const sample = readSource("components/SampleDataControls.tsx");
  assert.match(sample, /aria-label="Sample and demo data controls"/);
  assert.match(sample, /role="switch"/);
  assert.ok((sample.match(/minHeight: 44, minWidth: 44/g) ?? []).length >= 4);
});

test("DS-09: expandable toggles use aria-expanded on Today, Trade Detail, and Strategy Lab", () => {
  assert.match(readSource("components/NextActionsCard.tsx"), /aria-expanded=\{expanded\}/);
  const detail = readSource("components/TradeDetail.tsx");
  assert.match(detail, /aria-expanded=\{viewOpen\}/);
  assert.match(detail, /aria-expanded=\{hindsightOpen\}/);
  assert.match(readSource("components/StrategyLabContextCard.tsx"), /aria-expanded=\{open\}/);
  assert.match(readSource("components/StrategyLabMatches.tsx"), /aria-expanded=\{expanded\}/);
});

test("DS-09: primary interactive controls enforce >= 44px targets via inline styles or CSS classes", () => {
  const inline44Files = [
    "components/NextActionsCard.tsx",
    "components/CurrentFocusCard.tsx",
    "components/TodayScreen.tsx",
    "components/ReviewScreen.tsx",
    "components/FeedScreen.tsx",
    "components/ArchiveStatusCard.tsx",
    "components/StoragePersistRow.tsx",
    "components/SampleDataControls.tsx",
  ];
  for (const file of inline44Files) {
    assert.match(readSource(file), /minHeight:\s*44/, `${file} must enforce minHeight: 44 on primary controls`);
  }

  const globalsCss = readSource("app/globals.css");
  assert.match(globalsCss, /\.btn-primary,\s*\.btn-secondary,\s*\.btn-ghost\s*\{[^}]*min-height:\s*46px/);
  assert.match(globalsCss, /\.timeframes button,\s*\.tool-button\s*\{[^}]*min-height:\s*44px;\s*min-width:\s*44px/);
  assert.match(globalsCss, /\.pager button\s*\{\s*min-height:\s*44px;\s*min-width:\s*44px/);
  assert.match(globalsCss, /\.trade-row\s*\{[^}]*min-height:\s*76px/);

  const labCss = readSource("app/strategy-lab/strategy-lab.css");
  assert.match(labCss, /\.sl-btn\s*\{[^}]*min-height:\s*44px;\s*min-width:\s*44px/);
  assert.match(labCss, /\.sl-seg button\s*\{[^}]*min-height:\s*44px/);
  assert.match(labCss, /\.sl-info-btn\s*\{[^}]*min-width:\s*44px;\s*min-height:\s*44px/);
});
