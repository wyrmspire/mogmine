import type { EodReviewSummary, SimulatedTradeRecord } from "./eod-review-summary.ts";
import type { PremarketContextBundle } from "./premarket-context.ts";

export interface SimulatedStoreGuardOptions {
  isBackfill?: boolean;
  isLive?: boolean;
  mode?: string;
}

export interface StoredSimulatedPremarket {
  mode: "simulated";
  isolatedFromLive: true;
  sessionDate: string;
  storedAt: string;
  bundle: PremarketContextBundle;
}

export interface StoredSimulatedTrade {
  mode: "simulated";
  isolatedFromLive: true;
  sessionDate: string;
  storedAt: string;
  trade: SimulatedTradeRecord;
}

export interface StoredSimulatedEodReview {
  mode: "simulated";
  isolatedFromLive: true;
  sessionDate: string;
  storedAt: string;
  review: EodReviewSummary;
}

export interface SimulatedSessionSnapshot {
  mode: "simulated";
  isolatedFromLive: true;
  sessionDate: string;
  premarket: StoredSimulatedPremarket | null;
  trades: StoredSimulatedTrade[];
  eodReview: StoredSimulatedEodReview | null;
}

/**
 * Purely in-memory daily-flow store for simulated mode.
 *
 * Enforces:
 * - `mode: "simulated"` on all records
 * - Strict isolation from live/executed trading stores (zero DB/network/disk writes)
 * - No historical backfill of prior sessions or intentions
 */
export class SimulatedDailyFlowStore {
  readonly mode = "simulated" as const;
  readonly isolatedFromLive = true as const;
  readonly allowHistoricalBackfill = false as const;

  private readonly premarkets = new Map<string, StoredSimulatedPremarket>();
  private readonly tradesBySession = new Map<string, StoredSimulatedTrade[]>();
  private readonly eodReviews = new Map<string, StoredSimulatedEodReview>();
  private latestSessionDate: string | null = null;

  private assertSimulatedAndNoBackfill(
    sessionDate: string,
    guards?: SimulatedStoreGuardOptions,
  ): void {
    if (!sessionDate || typeof sessionDate !== "string") {
      throw new Error("SimulatedDailyFlowStore: sessionDate is required.");
    }
    if (guards?.mode !== undefined && guards.mode !== "simulated") {
      throw new Error(
        `SimulatedDailyFlowStore: mode must be "simulated", received "${guards.mode}".`,
      );
    }
    if (guards?.isLive) {
      throw new Error(
        "SimulatedDailyFlowStore: live-trading records are forbidden in simulated store.",
      );
    }
    if (guards?.isBackfill) {
      throw new Error(
        "SimulatedDailyFlowStore: historical backfill is forbidden in simulated mode.",
      );
    }
    if (this.latestSessionDate !== null && sessionDate < this.latestSessionDate) {
      throw new Error(
        `SimulatedDailyFlowStore: historical backfill forbidden (${sessionDate} < ${this.latestSessionDate}).`,
      );
    }
  }

  private advanceSessionDate(sessionDate: string): void {
    if (this.latestSessionDate === null || sessionDate > this.latestSessionDate) {
      this.latestSessionDate = sessionDate;
    }
  }

  savePremarketBundle(
    bundle: PremarketContextBundle,
    guards?: SimulatedStoreGuardOptions,
  ): StoredSimulatedPremarket {
    this.assertSimulatedAndNoBackfill(bundle.sessionDate, {
      ...guards,
      mode: bundle.mode,
    });

    const record: StoredSimulatedPremarket = {
      mode: "simulated",
      isolatedFromLive: true,
      sessionDate: bundle.sessionDate,
      storedAt: new Date().toISOString(),
      bundle,
    };
    this.premarkets.set(bundle.sessionDate, record);
    this.advanceSessionDate(bundle.sessionDate);
    return record;
  }

  getPremarketBundle(sessionDate: string): StoredSimulatedPremarket | null {
    return this.premarkets.get(sessionDate) ?? null;
  }

  captureSimulatedTrade(
    sessionDate: string,
    trade: SimulatedTradeRecord,
    guards?: SimulatedStoreGuardOptions,
  ): StoredSimulatedTrade {
    this.assertSimulatedAndNoBackfill(sessionDate, guards);
    if (!trade.id || !trade.symbol) {
      throw new Error("SimulatedDailyFlowStore: trade.id and trade.symbol are required.");
    }

    const existing = this.tradesBySession.get(sessionDate) ?? [];
    if (existing.some((item) => item.trade.id === trade.id)) {
      throw new Error(
        `SimulatedDailyFlowStore: duplicate simulated trade id "${trade.id}" for ${sessionDate}.`,
      );
    }

    const record: StoredSimulatedTrade = {
      mode: "simulated",
      isolatedFromLive: true,
      sessionDate,
      storedAt: new Date().toISOString(),
      trade,
    };
    this.tradesBySession.set(sessionDate, [...existing, record]);
    this.advanceSessionDate(sessionDate);
    return record;
  }

  listSimulatedTrades(sessionDate?: string): StoredSimulatedTrade[] {
    if (sessionDate !== undefined) {
      return [...(this.tradesBySession.get(sessionDate) ?? [])];
    }
    const all: StoredSimulatedTrade[] = [];
    for (const list of this.tradesBySession.values()) {
      all.push(...list);
    }
    return all;
  }

  saveEodReview(
    review: EodReviewSummary,
    guards?: SimulatedStoreGuardOptions,
  ): StoredSimulatedEodReview {
    this.assertSimulatedAndNoBackfill(review.sessionDate, {
      ...guards,
      mode: review.mode,
    });

    const record: StoredSimulatedEodReview = {
      mode: "simulated",
      isolatedFromLive: true,
      sessionDate: review.sessionDate,
      storedAt: new Date().toISOString(),
      review,
    };
    this.eodReviews.set(review.sessionDate, record);
    this.advanceSessionDate(review.sessionDate);
    return record;
  }

  getEodReview(sessionDate: string): StoredSimulatedEodReview | null {
    return this.eodReviews.get(sessionDate) ?? null;
  }

  getSessionSnapshot(sessionDate: string): SimulatedSessionSnapshot | null {
    const premarket = this.getPremarketBundle(sessionDate);
    const trades = this.listSimulatedTrades(sessionDate);
    const eodReview = this.getEodReview(sessionDate);
    if (!premarket && trades.length === 0 && !eodReview) {
      return null;
    }
    return {
      mode: "simulated",
      isolatedFromLive: true,
      sessionDate,
      premarket,
      trades,
      eodReview,
    };
  }

  clear(): void {
    this.premarkets.clear();
    this.tradesBySession.clear();
    this.eodReviews.clear();
    this.latestSessionDate = null;
  }
}
