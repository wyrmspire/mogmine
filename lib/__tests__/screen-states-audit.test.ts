// RM-B9 (DS-11): Named screen states, recovery descriptors, and source-contract audit across core screens.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  RECOVERY_ACTION_KINDS,
  RECOVERY_ACTION_LABELS,
  SCREEN_STATE_DEFAULTS,
  SCREEN_STATE_KINDS,
  isAlertScreenState,
  resolveScreenState,
} from "../screen-states.ts";

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), "utf-8");
}

const HARDCODED_HEX = /#[0-9a-fA-F]{3,8}\b/;

test("RM-B9: every canonical screen state kind defines plain-English copy, ARIA role, and live region", () => {
  for (const kind of SCREEN_STATE_KINDS) {
    const desc = SCREEN_STATE_DEFAULTS[kind];
    assert.equal(desc.kind, kind);
    assert.ok(desc.title.trim().length > 0, `${kind} must define a non-empty title`);
    assert.ok(desc.body.trim().length > 0, `${kind} must define a non-empty body`);
    assert.ok(desc.role === "status" || desc.role === "alert", `${kind} must declare role status or alert`);
    assert.equal(desc.ariaLive, desc.role === "alert" ? "assertive" : "polite", `${kind} ariaLive must match role`);
  }

  assert.equal(isAlertScreenState("error"), true);
  assert.equal(isAlertScreenState("recovery"), true);
  assert.equal(isAlertScreenState("loading"), false);
  assert.equal(isAlertScreenState("empty"), false);
  assert.equal(isAlertScreenState("filtered_empty"), false);
  assert.equal(isAlertScreenState("offline"), false);
  assert.equal(isAlertScreenState("caught_up"), false);
});

test("RM-B9: recovery actions and resolveScreenState preserve defaults and handle overrides", () => {
  for (const action of RECOVERY_ACTION_KINDS) {
    assert.ok(RECOVERY_ACTION_LABELS[action].trim().length > 0, `${action} must have a label`);
  }

  const tools = resolveScreenState("recovery");
  assert.equal(tools.actionKind, "open_tools");
  assert.equal(tools.actionHref, "/tune");
  assert.equal(tools.actionLabel, "Open Tools");

  const custom = resolveScreenState("empty", {
    title: "   ",
    body: "Nothing logged.",
    actionKind: "reset_filters",
  });
  assert.equal(custom.title, SCREEN_STATE_DEFAULTS.empty.title);
  assert.equal(custom.body, "Nothing logged.");
  assert.equal(custom.actionKind, "reset_filters");
  assert.equal(custom.actionLabel, "Clear filters");

  const noAction = resolveScreenState("empty", { actionKind: null });
  assert.equal(noAction.actionKind, undefined);
});

test("RM-B9: NamedScreenState uses design tokens, accessible roles, 44px targets, and zero hardcoded hexes", () => {
  const src = readSource("components/NamedScreenState.tsx");
  assert.match(src, /^"use client";/);
  assert.match(src, /specular-card empty-state/);
  assert.match(src, /banner warn/);
  assert.match(src, /btn-primary/);
  assert.match(src, /btn-secondary/);
  assert.match(src, /minHeight:\s*44,\s*minWidth:\s*44/);
  assert.match(src, /role=\{state\.role\}/);
  assert.match(src, /aria-live=\{state\.ariaLive\}/);
  assert.match(src, /data-screen-state=\{state\.kind\}/);
  assert.match(src, /<h3>\{state\.title\}<\/h3>/);
  assert.match(src, /<p>\{state\.body\}<\/p>/);
  assert.doesNotMatch(src, HARDCODED_HEX);
  assert.ok(src.split("\n").length <= 140, "NamedScreenState.tsx must stay <= 140 lines");
});

test("RM-B9: FeedScreen, DrillScreen, and StrategyLabStates render explicit named states with recovery", () => {
  const feed = readSource("components/FeedScreen.tsx");
  assert.match(feed, /<NamedScreenState[\s\S]*kind="loading"/);
  assert.match(feed, /<NamedScreenState[\s\S]*kind="offline"/);
  assert.match(feed, /<NamedScreenState[\s\S]*kind="error"/);
  assert.match(feed, /<NamedScreenState[\s\S]*kind="recovery"/);
  assert.match(feed, /<NamedScreenState[\s\S]*kind="filtered_empty"[\s\S]*onAction=\{clearFilters\}/);
  assert.match(feed, /<NamedScreenState[\s\S]*kind="empty"[\s\S]*onAction=\{openAddTrade\}/);
  assert.doesNotMatch(feed, HARDCODED_HEX);
  assert.ok(feed.split("\n").length <= 450, "FeedScreen.tsx must stay <= 450 lines");

  const drills = readSource("components/DrillScreen.tsx");
  assert.match(drills, /<NamedScreenState[\s\S]*kind="error"[\s\S]*onAction=\{retryBars\}/);
  assert.match(drills, /<NamedScreenState[\s\S]*kind="loading"/);
  assert.match(drills, /<NamedScreenState[\s\S]*kind="offline"/);
  assert.match(drills, /<NamedScreenState[\s\S]*kind="recovery"/);
  assert.match(drills, /<NamedScreenState[\s\S]*kind="empty"[\s\S]*onAction=\{openAddTrade\}/);
  assert.match(drills, /kind=\{isDone \? "caught_up" : "empty"\}/);
  assert.match(drills, /data-screen-state="empty"><span>No bars before the entry were saved\.<\/span>/);
  assert.doesNotMatch(drills, HARDCODED_HEX);
  assert.ok(drills.split("\n").length <= 450, "DrillScreen.tsx must stay <= 450 lines");

  const slStates = readSource("components/StrategyLabStates.tsx");
  assert.match(slStates, /export function StrategyLabOfflineNotice[\s\S]*kind="offline"/);
  assert.match(slStates, /export function StrategyLabEmptyArchive[\s\S]*kind="empty"[\s\S]*onAction=\{onLoad\}/);
  assert.match(slStates, /export function StrategyLabEmptyRecipes[\s\S]*kind="empty"/);
  assert.match(slStates, /export function StrategyLabFilteredEmpty[\s\S]*kind="filtered_empty"[\s\S]*onAction=\{onReset\}/);
  assert.match(slStates, /export function StrategyLabRunLoading[\s\S]*kind="loading"/);
  assert.match(slStates, /export function StrategyLabRunError[\s\S]*kind="error"[\s\S]*onAction=\{onRetry\}/);
  assert.doesNotMatch(slStates, HARDCODED_HEX);
  assert.ok(slStates.split("\n").length <= 450, "StrategyLabStates.tsx must stay <= 450 lines");
});

test("RM-B9: source-contract audit across Today, Trade Detail, Review, Tools, and Strategy Lab", () => {
  const today = readSource("components/TodayScreen.tsx");
  assert.match(today, /role="status" aria-label="Loading your journal…"/);
  assert.match(today, /className="specular-card empty-state"/);
  assert.match(today, /onClick=\{openAddTrade\}/);

  const detail = readSource("components/TradeDetail.tsx");
  assert.match(detail, /role="status" aria-label="Loading trade…"/);
  assert.match(detail, /className="chart-skeleton" role="status".*Loading candles…/);
  assert.match(detail, /<h3>This trade is not on this device<\/h3>/);
  assert.match(detail, /noCandlesMessage\(/);
  assert.match(detail, /ensureCandles\(trade, true\)/);

  const review = readSource("components/ReviewScreen.tsx");
  assert.match(review, /data-screen-state="loading"/);
  assert.match(review, /data-screen-state="offline"/);
  assert.match(review, /data-screen-state="empty"/);
  assert.match(review, /data-screen-state="caught-up"/);

  const tune = readSource("components/TuneScreen.tsx");
  const archiveCard = readSource("components/ArchiveStatusCard.tsx");
  const recoveryNotice = readSource("components/JournalRecoveryNotice.tsx");
  assert.match(tune, /<JournalRecoveryNotice journal=\{journal\} \/>/);
  assert.match(tune, /<ArchiveStatusCard zone=\{prefs\.timeZone\} \/>/);
  assert.match(tune, /className="banner warn" role="alert"/);
  assert.match(archiveCard, /role="status">Loading archive status…/);
  assert.match(archiveCard, /className="banner warn" role="alert"[\s\S]*onClick=\{retry\}>Retry/);
  assert.match(recoveryNotice, /role=\{recovery\.writesBlocked \? "alert" : "status"\}/);

  const slWorkspace = readSource("components/StrategyLabWorkspace.tsx");
  const slPage = readSource("app/strategy-lab/page.tsx");
  assert.match(slWorkspace, /<StrategyLabRunLoading/);
  assert.match(slWorkspace, /<StrategyLabRunError[\s\S]*onRetry=/);
  assert.match(slPage, /aria-label="Loading Strategy Lab"/);

  // Zero bare spinner-only blocks across all audited screen files.
  const audited = [
    "components/NamedScreenState.tsx",
    "components/TodayScreen.tsx",
    "components/TradeDetail.tsx",
    "components/ReviewScreen.tsx",
    "components/FeedScreen.tsx",
    "components/DrillScreen.tsx",
    "components/TuneScreen.tsx",
    "components/ArchiveStatusCard.tsx",
    "components/StrategyLabStates.tsx",
  ];
  for (const file of audited) {
    const src = readSource(file);
    assert.doesNotMatch(src, /animate-spin/, `${file} must not render bare spinner animations`);
  }
});
