import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { makeAccount } from "../accounts.ts";
import type { TradingAccount } from "../accounts.ts";
import { sanitizePrefs } from "../prefs-sanitize.ts";
import { resolveActiveWriteAccount } from "../workspace-state.ts";

const require = createRequire(import.meta.url);
const { createJiti } = require("jiti");
Object.assign(globalThis, { React: require("react") });
const jiti = createJiti(fileURLToPath(import.meta.url), {
  jsx: true,
  alias: { "@": fileURLToPath(new URL("../..", import.meta.url)) },
});
const { groupDirectoryAccounts } = jiti("../../components/AccountsSection.tsx") as typeof import("../../components/AccountsSection.tsx");
const { AccountClassificationBadge, AccountCampaignProgress } = jiti("../../components/AccountCard.tsx") as typeof import("../../components/AccountCard.tsx");
const { WriteAccountBanner } = jiti("../../components/WriteAccountBanner.tsx") as typeof import("../../components/WriteAccountBanner.tsx");
const { addAccount, getAccountsBackup, resetAccountsForTests, sanitizeAccountsBackup, updateAccount } =
  jiti("../accounts-store.ts") as typeof import("../accounts-store.ts");

const now = "2026-11-25T15:00:00Z";
const make = (id: string, fields: Partial<TradingAccount> = {}) =>
  makeAccount({ id, name: id, starting_balance_cents: 0, now, ...fields });
const trading = make("Trading Combine", { mode: "eval" });
const legacyPractice = make("Legacy campaign", { mode: "replay" });
const campaign = make("Practice Combine", {
  environment: "practice", purpose: "practice", simulated_rules_kind: "eval", target_reps: 100, target_sessions: 12,
});
const completed = make("Finished campaign", { mode: "replay", lifecycle: "completed" });
const passed = make("Passed Eval", { lifecycle: "passed" });
const breached = make("Breached Eval", { lifecycle: "breached" });
const archived = { ...make("Archived Eval"), archived: true };
const accounts = [trading, legacyPractice, campaign, completed, passed, breached, archived];

test("directory separates active Trading, legacy and classified Practice, and all inactive accounts", () => {
  assert.deepEqual(groupDirectoryAccounts(accounts), {
    trading: [trading], practice: [legacyPractice, campaign], inactive: [completed, passed, breached, archived],
  });
  assert.match(renderToStaticMarkup(createElement(AccountClassificationBadge, { account: campaign })), /Practice · Eval/);
  assert.match(renderToStaticMarkup(createElement(AccountClassificationBadge, { account: trading })), /Trading · Eval/);
});

test("Practice progress counts closed reps and distinct sessions and excludes sample and foreign trades", () => {
  const entry = { account_id: campaign.id, is_sample: false, entry_time: now, exit_time: now };
  const trades = [
    entry, entry,
    { ...entry, practice_session_id: "pass-two" },
    { ...entry, practice_session_id: "pass-three", exit_time: null },
    { ...entry, practice_session_id: "sample", is_sample: true },
    { ...entry, account_id: trading.id },
  ];
  const progress = renderToStaticMarkup(createElement(AccountCampaignProgress, { account: campaign, trades }));
  assert.match(progress, /3\/100 repetitions · 3\/12 sessions/);
  assert.equal(renderToStaticMarkup(createElement(AccountCampaignProgress, { account: trading, trades })), "");
});

test("classification fields round-trip through the account store and keep the legacy flags synced", (t) => {
  resetAccountsForTests();
  t.after(() => resetAccountsForTests());
  const fields = {
    name: "Practice", starting_balance_cents: 0, environment: "practice", purpose: "practice", mode: "replay",
    simulated_rules_kind: "eval", lifecycle: "active", target_reps: 12, target_sessions: 4, playbook_ids: ["opening-range"],
  } as const;
  const created = addAccount(fields, now);
  const archive = { archived: true, lifecycle: "archived", target_reps: 20 } as const;
  updateAccount(created.id, archive);
  assert.deepEqual(sanitizeAccountsBackup(getAccountsBackup())?.accounts, [{ ...created, ...fields, ...archive }]);
  assert.equal(resolveActiveWriteAccount("practice", { trading: null, practice: created.id }, getAccountsBackup().accounts), null);
});

test("write choices are independent of a mixed read view and must be explicit even with one account", () => {
  const view = [trading.id, campaign.id];
  const prefs = sanitizePrefs({ accountView: view });
  assert.deepEqual(prefs.accountView, view);
  assert.equal(resolveActiveWriteAccount("trading", prefs.writeAccountByWorkspace, [trading]), null);
  assert.equal(resolveActiveWriteAccount("practice", prefs.writeAccountByWorkspace, [campaign]), null);
  const explicit = { trading: trading.id, practice: campaign.id };
  assert.equal(resolveActiveWriteAccount("trading", explicit, accounts), trading);
  assert.equal(resolveActiveWriteAccount("practice", explicit, accounts), campaign);
  assert.equal(resolveActiveWriteAccount("lab", explicit, accounts), null);
});

test("stale, inactive and cross-environment targets fail without substituting an eligible account", () => {
  for (const id of [campaign.id, archived.id, passed.id, breached.id, "missing"]) {
    assert.equal(resolveActiveWriteAccount("trading", { trading: id, practice: null }, accounts), null, id);
  }
  for (const id of [trading.id, completed.id, "missing"]) {
    assert.equal(resolveActiveWriteAccount("practice", { trading: null, practice: id }, accounts), null, id);
  }
});

test("write banner shows a stale target, limits choices to active accounts in the workspace, and blocks Lab", () => {
  const banner = (workspace: "trading" | "practice" | "lab", targetId: string | null, account: TradingAccount | null = null) =>
    renderToStaticMarkup(createElement(WriteAccountBanner, { workspace, targetId, account, accounts, hydrated: true }));
  const practice = banner("practice", trading.id);
  assert.match(practice, /Practice write account/);
  assert.match(practice, /aria-invalid="true"/);
  assert.match(practice, /role="status"[^>]*>The saved destination is unavailable/);
  assert.match(practice, /Practice Combine · Practice · Eval/);
  assert.doesNotMatch(practice, /Trading Combine|Finished campaign/);
  const tradingMarkup = banner("trading", trading.id, trading);
  assert.match(tradingMarkup, /selected=""[^>]*>Trading Combine · Trading · Eval/);
  assert.doesNotMatch(tradingMarkup, /Practice Combine|Archived Eval|Breached Eval/);
  assert.doesNotMatch(banner("lab", trading.id), /<select/);
});

test("manual entry revalidates the destination at submit and saves its id independently of the read view", () => {
  const source = readFileSync(new URL("../../components/AddTradeSheet.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /primaryViewAccount|prefs\.accountView|<AccountSelect/);
  assert.match(source, /const currentDestination = resolveActiveWriteAccount\(workspace, currentPrefs\.writeAccountByWorkspace, currentAccounts\.accounts\)/);
  assert.match(source, /!currentDestination \|\| currentDestination\.id !== destination\?\.id/);
  assert.match(source, /account_id: currentDestination\.id,[\s\S]*addTradeAndFlush\(trade\)/);
});
