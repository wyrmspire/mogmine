/* eslint-disable @typescript-eslint/no-explicit-any -- diagnostics deliberately accept loosely shaped records: malformed or missing data must yield "unavailable", never a type-driven crash. */
// Pure diagnostic check functions for isolation, scope, and playbooks
import type { DiagnosticCheck } from "./types.ts";
import { isPracticeAccount } from "../accounts.ts";
import { inAccountView } from "../account-view.ts";
import { NO_SETUP_ID } from "../playbooks.ts";

const MAX_OFFENDING_IDS = 10;
export const capIds = (ids: string[]) => ids.slice(0, MAX_OFFENDING_IDS).join(",");

export function checkTradingVsPracticeIsolation(trades: readonly any[], accounts: readonly any[]): DiagnosticCheck {
  if (!trades || !accounts) return { id: "isolation.trading-vs-practice", title: "Trading vs Practice Isolation", status: "unavailable", detail: "Trades or accounts unavailable." };
  const offending: string[] = [];
  for (const trade of trades) {
    const account = accounts.find((a) => a.id === trade.account_id);
    const isPracticeAcc = account ? isPracticeAccount(account) : false;
    if (isPracticeAcc && inAccountView(trade, accounts, "real")) offending.push(trade.id);
    // Also fail if an account claims trading environment (mode: live, environment: trading) but holds a practice trade / practice_session_id
    if (trade.practice_session_id && account && !isPracticeAcc) offending.push(trade.id);
  }
  return offending.length > 0
    ? { id: "isolation.trading-vs-practice", title: "Trading vs Practice Isolation", status: "fail", detail: `Found ${offending.length} trades violating isolation.`, evidence: { offending_count: offending.length, offending_ids: capIds(offending) } }
    : { id: "isolation.trading-vs-practice", title: "Trading vs Practice Isolation", status: "pass", detail: "All trades respect isolation.", evidence: { checked_trades: trades.length } };
}

export function checkWriteTargetEnvironment(prefs: any, accounts: readonly any[]): DiagnosticCheck {
  if (!accounts) return { id: "scope.write-target-environment", title: "Workspace Write Target Environment", status: "unavailable", detail: "Accounts unavailable." };
  const writeAccounts = prefs?.writeAccountByWorkspace || prefs?.writeTargets;
  if (!writeAccounts) return { id: "scope.write-target-environment", title: "Workspace Write Target Environment", status: "warn", detail: "No write targets configured.", evidence: { warning: "unset" } };
  const offending: string[] = [];
  let unsetCount = 0;
  for (const ws of ["trading", "practice"] as const) {
    const targetId = writeAccounts[ws];
    if (!targetId) { unsetCount++; continue; }
    const account = accounts.find((a) => a.id === targetId);
    if (!account) { offending.push(`${ws}:${targetId}:not_found`); continue; }
    const isPrac = isPracticeAccount(account);
    const env = ws === "practice" ? isPrac : !isPrac;
    if (!env || account.archived || account.lifecycle === "archived") offending.push(`${ws}:${targetId}:invalid`);
  }
  if (offending.length > 0) return { id: "scope.write-target-environment", title: "Workspace Write Target Environment", status: "fail", detail: `Found ${offending.length} invalid write targets.`, evidence: { offending_count: offending.length, offending_targets: capIds(offending) } };
  if (unsetCount > 0) return { id: "scope.write-target-environment", title: "Workspace Write Target Environment", status: "warn", detail: "Write targets are unset.", evidence: { unset_count: unsetCount } };
  return { id: "scope.write-target-environment", title: "Workspace Write Target Environment", status: "pass", detail: "All write targets valid." };
}

export function checkPlaybookOrphanReferences(trades: readonly any[], playbooks: readonly any[]): DiagnosticCheck {
  if (!trades || !playbooks) return { id: "playbooks.orphan-references", title: "Playbook Reference Integrity", status: "unavailable", detail: "Collections unavailable." };
  const playbookIds = new Set(playbooks.map((p) => p.id));
  playbookIds.add(NO_SETUP_ID);
  const orphans: string[] = [];
  for (const trade of trades) {
    if (trade.playbook_id && !playbookIds.has(trade.playbook_id)) orphans.push(trade.id);
  }
  return orphans.length > 0
    ? { id: "playbooks.orphan-references", title: "Playbook Reference Integrity", status: "fail", detail: `Found ${orphans.length} orphan playbook references.`, evidence: { orphan_count: orphans.length, offending_ids: capIds(orphans) } }
    : { id: "playbooks.orphan-references", title: "Playbook Reference Integrity", status: "pass", detail: "All playbook references valid.", evidence: { checked_trades: trades.length } };
}

export function checkRecordsUserId(ownerUserId: string, ...collections: readonly (readonly any[])[]): DiagnosticCheck {
  if (!ownerUserId || collections.some((c) => !c)) return { id: "records.user-id", title: "Record User ID Ownership", status: "unavailable", detail: "Owner user ID or collections unavailable." };
  let foreignCount = 0;
  for (const collection of collections) {
    for (const record of collection) {
      if (record && record.user_id && record.user_id !== ownerUserId) foreignCount++;
    }
  }
  return foreignCount > 0
    ? { id: "records.user-id", title: "Record User ID Ownership", status: "fail", detail: `Found ${foreignCount} records with foreign user IDs.`, evidence: { foreign_count: foreignCount } }
    : { id: "records.user-id", title: "Record User ID Ownership", status: "pass", detail: "All records carry owner user ID." };
}

export function checkAccountsClassification(accounts: readonly any[]): DiagnosticCheck {
  if (!accounts) return { id: "accounts.classification", title: "Account Classification Agreement", status: "unavailable", detail: "Accounts unavailable." };
  const misclassified: string[] = [];
  for (const account of accounts) {
    const isPracAcc = isPracticeAccount(account);
    const env = account.environment;
    const mode = account.mode;
    if ((env === "practice" && mode && mode !== "replay") || (env === "trading" && mode === "replay")) misclassified.push(account.id);
  }
  return misclassified.length > 0
    ? { id: "accounts.classification", title: "Account Classification Agreement", status: "fail", detail: `Found ${misclassified.length} misclassified accounts.`, evidence: { misclassified_count: misclassified.length, offending_ids: capIds(misclassified) } }
    : { id: "accounts.classification", title: "Account Classification Agreement", status: "pass", detail: "All accounts consistently classified.", evidence: { accounts_checked: accounts.length } };
}
