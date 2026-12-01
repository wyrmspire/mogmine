// Three-tier Playbook Evidence model (docs/30 §3.5 AS-8). Pure: no React, no DOM.
// Strictly unblended evidence tiers (never pooled, DS-05; DS-03 num/den denominators and "early" when n < 10).
import type { TradingAccount } from "./accounts.ts";
import { splitTradesByEnvironment, type AccountView } from "./account-view.ts";
import { formatRateWithCount } from "./format.ts";
import { resolveRSize, resultR } from "./r-size.ts";
import { adherence, isOpen } from "./trades.ts";
import type { RSizeOptions, TradeRecord } from "./trades.ts";

export interface LabRunEvidenceSummary {
  runs: number;
  matches: number;
  sessions: number;
  avgNetR: number | null;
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
  },
): ThreeTierPlaybookEvidence {
  const { trades, accounts, labRuns = [], playbookVersion, rOpts } = options;

  // Filter trades for this playbook, drop samples
  const mine = trades.filter((t) => t.playbook_id === playbookId && !t.is_sample);
  const split = splitTradesByEnvironment(mine, accounts);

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
    if (rValues.length === 0) return null;
    return rValues.reduce((sum, v) => sum + v, 0) / rValues.length;
  };

  // Practice tier
  const practiceTrades = split.practice;
  const practiceRules = computeRules(practiceTrades);
  const practiceAvgR = computeAvgR(practiceTrades);
  const practiceEarly = practiceTrades.length < 10;

  // Trading tier
  const tradingTrades = split.trading;
  const tradingRules = computeRules(tradingTrades);
  const tradingAvgR = computeAvgR(tradingTrades);
  const tradingEarly = tradingTrades.length < 10;

  // Lab runs matching playbookId
  const matchingRuns = labRuns.filter(
    (r) => (r.playbookId ?? r.playbook_id) === playbookId,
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
      validatedCount,
      hypothetical: true,
      early: labEarly,
    },
    practice: {
      reps: practiceTrades.length,
      campaigns: new Set(practiceTrades.map((t) => t.account_id)).size,
      rulesFollowed: practiceRules,
      avgResultR: practiceAvgR,
      early: practiceEarly,
    },
    trading: {
      trades: tradingTrades.length,
      accounts: new Set(tradingTrades.map((t) => t.account_id)).size,
      rulesFollowed: tradingRules,
      avgResultR: tradingAvgR,
      early: tradingEarly,
    },
  };
}
