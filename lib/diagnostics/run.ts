/* eslint-disable @typescript-eslint/no-explicit-any -- diagnostics deliberately accept loosely shaped records: malformed or missing data must yield "unavailable", never a type-driven crash. */
// Orchestrator for the AI Verification Surface diagnostics snapshot
import type { DiagnosticsSnapshot, DiagnosticStatus } from "./types.ts";
import {
  checkTradingVsPracticeIsolation,
  checkWriteTargetEnvironment,
  checkPlaybookOrphanReferences,
  checkRecordsUserId,
  checkAccountsClassification,
} from "./checks.ts";
import {
  checkPracticeReviewUniqueness,
  checkPracticeBacklinks,
  checkPracticeInvalidLinks,
} from "./practice-checks.ts";

export interface DiagnosticsInput {
  ownerUserId: string;
  now: string;
  build: string | null;
  accounts: readonly any[];
  trades: readonly any[];
  plans: readonly any[];
  dailyReviews: readonly any[];
  practiceSessions: readonly any[];
  playbooks: readonly any[];
  prefs: any;
}

export function runDiagnostics(input: DiagnosticsInput): DiagnosticsSnapshot {
  const ownerUserId = input?.ownerUserId ?? "";
  const now = input?.now ?? new Date().toISOString();
  const build = input?.build ?? null;

  const accounts = input?.accounts ?? null;
  const trades = input?.trades ?? null;
  const plans = input?.plans ?? null;
  const dailyReviews = input?.dailyReviews ?? null;
  const practiceSessions = input?.practiceSessions ?? null;
  const playbooks = input?.playbooks ?? null;
  const prefs = input?.prefs ?? null;

  const counts: Record<string, number> = {
    accounts: Array.isArray(accounts) ? accounts.length : 0,
    trades: Array.isArray(trades) ? trades.length : 0,
    plans: Array.isArray(plans) ? plans.length : 0,
    dailyReviews: Array.isArray(dailyReviews) ? dailyReviews.length : 0,
    practiceSessions: Array.isArray(practiceSessions) ? practiceSessions.length : 0,
    playbooks: Array.isArray(playbooks) ? playbooks.length : 0,
  };

  const checks = [
    checkTradingVsPracticeIsolation(trades, accounts),
    checkWriteTargetEnvironment(prefs, accounts),
    checkPracticeReviewUniqueness(dailyReviews),
    checkPracticeBacklinks(practiceSessions, trades, dailyReviews),
    checkPracticeInvalidLinks(practiceSessions, trades, dailyReviews),
    checkPlaybookOrphanReferences(trades, playbooks),
    checkRecordsUserId(ownerUserId, accounts, trades, plans, dailyReviews, practiceSessions, playbooks),
    checkAccountsClassification(accounts),
  ];

  const summary: Record<DiagnosticStatus, number> = {
    pass: 0,
    fail: 0,
    warn: 0,
    unavailable: 0,
  };

  for (const check of checks) {
    summary[check.status]++;
  }

  return {
    generated_at: now,
    build,
    owner_user_id: ownerUserId,
    summary,
    counts,
    checks,
  };
}
