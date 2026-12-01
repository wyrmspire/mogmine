// Three-tier Playbook Evidence model (docs/30 §3.5 AS-8). Pure: no React, no DOM.
// Strictly unblended evidence tiers (never pooled, DS-05; DS-03 num/den denominators and "early" when n < 10).
import type { TradingAccount } from "./accounts.ts";
import { splitTradesByEnvironment, type AccountView } from "./account-view.ts";
import { formatRateWithCount } from "./format.ts";
import { resolveRSize, resultR } from "./r-size.ts";
import { adherence, isOpen } from "./trades.ts";
import type { RSizeOptions, TradeRecord } from "./trades.ts";
import type { PracticeSession } from "./practice-sessions.ts";
import { practiceSessionMatchesAccount } from "./practice-sessions.ts";

export interface LabRunEvidenceSummary {
  runs: number;
  matches: number;
  sessions: number;
  avgNetR: number | null;
  pricedCount: number;
  validatedCount: number;
  hypothetical: true;
  early: boolean;
}

export interface PracticeExecutionEvidenceSummary {
  reps: number;
  campaigns: number;
  rulesFollowed: {
    followed: number;
    total: number;
    formatted: string;
  };
  avgResultR: number | null;
  pricedCount: number;
  early: boolean;
}

export interface TradingPressureEvidenceSummary {
  trades: number;
  accounts: number;
  rulesFollowed: {
    followed: number;
    total: number;
    formatted: string;
  };
  avgResultR: number | null;
  pricedCount: number;
  early: boolean;
}

export interface ThreeTierPlaybookEvidence {
  playbookId: string;
  playbookVersion?: number | string;
  lab: LabRunEvidenceSummary;
  practice: PracticeExecutionEvidenceSummary;
  trading: TradingPressureEvidenceSummary;
}

interface LabRunLike {
  playbookId?: string;
  playbook_id?: string;
  matches?: number;
  sessions?: number;
  netR?: number;
  net_r?: number;
  validated?: boolean;
  playbookVersion?: number | string;
  playbook_version?: number | string;
}

export function buildPlaybookEvidence(
  playbookId: string,
  options: {
    trades: readonly TradeRecord[];
    accounts: readonly TradingAccount[];
    labRuns?: readonly LabRunLike[];
    playbookVersion?: number | string;
    rOpts?: RSizeOptions;
    accountView?: AccountView;
    practiceSessions?: readonly PracticeSession[];
  },
): ThreeTierPlaybookEvidence {
  const { trades, accounts, labRuns = [], playbookVersion, rOpts, practiceSessions = [] } = options;

  // Filter trades for this playbook, drop samples
  const mine = trades.filter((t) => t.playbook_id === playbookId && !t.is_sample
    && (playbookVersion == null || t.playbook_version == null || t.playbook_version === playbookVersion));
  const split = splitTradesByEnvironment(mine, accounts);
  const scoped = options.accountView == null ? mine : mine.filter((trade) => {
    const account = accounts.find((item) => item.id === trade.account_id);
    if (!account) return options.accountView === "real";
    if (options.accountView === "all") return true;
    if (Array.isArray(options.accountView)) return options.accountView.includes(account.id);
    return (options.accountView === "practice") === (account.environment === "practice" || account.mode === "replay");
  });
  const scopedSplit = splitTradesByEnvironment(scoped, accounts);

  // Helper for rules followed
  const computeRules = (list: readonly TradeRecord[]) => {
    let followed = 0;
    let total = 0;
    for (const t of list) {
      const score = adherence(t);
      if (score) {
        followed += score.followed;
        total += score.total;
      }
    }
    const formatted = formatRateWithCount(followed, total);
    return { followed, total, formatted };
  };

  // Helper for avg result R (closed trades only)
  const computeAvgR = (list: readonly TradeRecord[]) => {
    const closed = list.filter((t) => !isOpen(t));
    const rValues = closed.flatMap((t) => {
      const size = resolveRSize(t, rOpts?.accounts ?? accounts, rOpts?.prefs);
      const r = resultR(t, size);
      return r == null ? [] : [r];
    });
    if (rValues.length === 0) return { value: null, pricedCount: 0 };
    return { value: rValues.reduce((sum, v) => sum + v, 0) / rValues.length, pricedCount: rValues.length };
  };

  // Practice tier
  const validPracticeSessions = practiceSessions.filter((session) => {
    const account = accounts.find((item) => item.id === session.account_id);
    return account && practiceSessionMatchesAccount(session, account)
      && session.playbook_id === playbookId
      && (playbookVersion == null || session.playbook_version == null || session.playbook_version === playbookVersion)
      && (options.accountView == null || options.accountView === "all" || (Array.isArray(options.accountView)
        ? options.accountView.includes(account.id) : options.accountView === "practice"));
  });
  const validPracticeTradeIds = new Set(validPracticeSessions.flatMap((session) => session.trade_ids));
  const practiceTrades = scopedSplit.practice.filter((trade) => trade.practice_session_id != null && validPracticeTradeIds.has(trade.id));
  const practiceRules = computeRules(practiceTrades);
  const practiceAvgR = computeAvgR(practiceTrades);
  const practiceEarly = practiceTrades.length < 10;

  // Trading tier
  const tradingTrades = scopedSplit.trading;
  const tradingRules = computeRules(tradingTrades);
  const tradingAvgR = computeAvgR(tradingTrades);
  const tradingEarly = tradingTrades.length < 10;

  // Lab runs matching playbookId
  const matchingRuns = labRuns.filter(
    (r) => (r.playbookId ?? r.playbook_id) === playbookId
      && (playbookVersion == null || (r.playbookVersion ?? r.playbook_version) == null || (r.playbookVersion ?? r.playbook_version) === playbookVersion),
  );
  const labMatches = matchingRuns.reduce((sum, r) => sum + (r.matches ?? 0), 0);
  const labSessions = matchingRuns.reduce((sum, r) => sum + (r.sessions ?? 1), 0);
  const validatedCount = matchingRuns.filter((r) => r.validated).length;
  const netRValues = matchingRuns.flatMap((r) => {
    const val = r.netR ?? r.net_r;
    return val != null && Number.isFinite(val) ? [val] : [];
  });
  const labAvgNetR = netRValues.length
    ? netRValues.reduce((sum, v) => sum + v, 0) / netRValues.length
    : null;
  const labEarly = matchingRuns.length < 10;

  return {
    playbookId,
    playbookVersion,
    lab: {
      runs: matchingRuns.length,
      matches: labMatches,
      sessions: labSessions,
      avgNetR: labAvgNetR,
      pricedCount: netRValues.length,
      validatedCount,
      hypothetical: true,
      early: labEarly,
    },
    practice: {
      reps: practiceTrades.length,
      campaigns: new Set(practiceTrades.map((t) => t.account_id)).size,
      rulesFollowed: practiceRules,
      avgResultR: practiceAvgR.value,
      pricedCount: practiceAvgR.pricedCount,
      early: practiceEarly,
    },
    trading: {
      trades: tradingTrades.length,
      accounts: new Set(tradingTrades.map((t) => t.account_id)).size,
      rulesFollowed: tradingRules,
      avgResultR: tradingAvgR.value,
      pricedCount: tradingAvgR.pricedCount,
      early: tradingEarly,
    },
  };
}
