import { accountEnvironment } from "./accounts.ts";
import type { TradingAccount } from "./accounts.ts";
import { DEFAULT_ACCOUNT_VIEW, filterToAccountView, resolveAccountViewDetailed } from "./account-view.ts";
import type { AccountView } from "./account-view.ts";
import type { DayCardData, DayCardTradeItem, PlaybookDayCount } from "./day-card.ts";
import { formatDuration, formatMoney, formatPoints, formatR } from "./format.ts";
import { MIN_MOOD_SAMPLE, MIN_SPOKE_OVERLAP, dominantSpoke, knownCount, moodVector } from "./mood.ts";
import type { MoodRecord, MoodSpokeRegistry, MoodVector, MoodVectorOptions } from "./mood.ts";
import { playbookName } from "./playbooks.ts";
import { resolveRSize, resultR } from "./r-size.ts";
import { runningStats } from "./selectors.ts";
import type { RunningStats } from "./selectors.ts";
import { formatSessionDate, sessionDate } from "./session.ts";
import { adherence, holdSeconds, isOpen, tradePnl, tradePoints } from "./trades.ts";
import type { RSizeOptions, TradeRecord } from "./trades.ts";

export interface AccountScopeOptions extends RSizeOptions {
  accounts?: readonly (NonNullable<RSizeOptions["accounts"]>[number] & Pick<TradingAccount, "mode" | "environment">)[];
  view?: AccountView;
  prefs?: (NonNullable<RSizeOptions["prefs"]> & { accountView?: AccountView }) | null;
}

export interface EnvironmentBands<T> {
  trading: T;
  practice: T;
}

type ScopedTrades<T> =
  | { mode: "trading" | "practice"; trades: readonly T[] }
  | ({ mode: "split" } & EnvironmentBands<T[]>);

export function scopeTradeGroups<T extends Pick<TradeRecord, "account_id">>(
  trades: readonly T[], opts?: AccountScopeOptions,
): ScopedTrades<T> {
  const view = opts?.view ?? opts?.prefs?.accountView;
  if (opts?.accounts === undefined && view === undefined) return { mode: "trading", trades };
  const accounts = opts?.accounts ?? [];
  const requested = view ?? DEFAULT_ACCOUNT_VIEW;
  const resolved = resolveAccountViewDetailed(requested, accounts);
  const scoped = filterToAccountView(trades, accounts, requested);
  if (resolved.kind === "real") return { mode: "trading", trades: scoped };
  if (resolved.kind === "practice") return { mode: "practice", trades: scoped };
  if (resolved.kind === "some") {
    const environments = new Set(accounts.filter(({ id }) => resolved.ids.has(id)).map(accountEnvironment));
    if (environments.size < 2) return { mode: environments.has("practice") ? "practice" : "trading", trades: scoped };
  }
  return {
    mode: "split",
    trading: filterToAccountView(scoped, accounts, "real"),
    practice: filterToAccountView(scoped, accounts, "practice"),
  };
}

/** Preserve the single-band result shape. Mixed views populate two independent bands. */
export function summarizeAccountView<T extends object>(
  trades: readonly TradeRecord[], opts: AccountScopeOptions | undefined,
  summarize: (trades: readonly TradeRecord[]) => T,
): T & { byEnvironment?: EnvironmentBands<T> } {
  const scoped = scopeTradeGroups(trades, opts);
  if (scoped.mode !== "split") return summarize(scoped.trades);
  return {
    ...summarize([]),
    byEnvironment: { trading: summarize(scoped.trading), practice: summarize(scoped.practice) },
  };
}

export interface ScopedRunningStats {
  mode: "trading" | "practice" | "split";
  trading: RunningStats | null;
  practice: RunningStats | null;
}

export function computeScopedRunningStats(
  trades: readonly TradeRecord[], accounts: NonNullable<AccountScopeOptions["accounts"]>,
  view: AccountView | undefined, opts: { now: number | string; prefs?: RSizeOptions["prefs"] },
): ScopedRunningStats {
  const scoped = scopeTradeGroups(trades, { accounts, view });
  // Each input band has already been scoped, including when inspecting Practice.
  const summarize = (band: readonly TradeRecord[]) => runningStats(band, opts.now, { accounts, prefs: opts.prefs, includeReplay: true });
  if (scoped.mode === "split") return { mode: "split", trading: summarize(scoped.trading), practice: summarize(scoped.practice) };
  return {
    mode: scoped.mode,
    trading: scoped.mode === "trading" ? summarize(scoped.trades) : null,
    practice: scoped.mode === "practice" ? summarize(scoped.trades) : null,
  };
}

export interface MoodSimilarity {
  similarity: number;
  /** 1 − cosine similarity. */
  distance: number;
  /** Spokes both trades scored. Unknown spokes are left out, never read as 0. */
  overlap: number;
}

/** Cosine similarity over the spokes both vectors scored. Null when they share too few or one is all zero. */
export function moodSimilarity(a: Pick<MoodVector, "spokes" | "values">, b: Pick<MoodVector, "spokes" | "values">, minOverlap = MIN_SPOKE_OVERLAP): MoodSimilarity | null {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  let overlap = 0;
  a.spokes.forEach((id, index) => {
    const valueA = a.values[index];
    const otherIndex = b.spokes.indexOf(id);
    const valueB = otherIndex >= 0 ? b.values[otherIndex] : null;
    if (valueA == null || valueB == null) return;
    overlap += 1;
    dot += valueA * valueB;
    normA += valueA * valueA;
    normB += valueB * valueB;
  });
  if (overlap < minOverlap || normA === 0 || normB === 0) return null;
  const similarity = Math.min(1, dot / Math.sqrt(normA * normB));
  return { similarity, distance: 1 - similarity, overlap };
}

export interface RSummary {
  /** Trades with an R. */
  n: number;
  /** Trades left out because they have no R (no stop, or still open). Never counted as 0. */
  skipped: number;
  wins: number;
  losses: number;
  meanR: number | null;
  medianR: number | null;
  /** Every R, ascending, for a distribution strip. */
  values: number[];
  enough: boolean;
}

export function summarizeR(values: Array<number | null>): RSummary {
  const rs = values.filter((value): value is number => value != null && Number.isFinite(value)).sort((a, b) => a - b);
  const n = rs.length;
  const middle = Math.floor(n / 2);
  return {
    n,
    skipped: values.length - n,
    wins: rs.filter((value) => value > 0).length,
    losses: rs.filter((value) => value < 0).length,
    meanR: n ? rs.reduce((sum, value) => sum + value, 0) / n : null,
    medianR: n ? (n % 2 ? rs[middle] : (rs[middle - 1] + rs[middle]) / 2) : null,
    values: rs,
    enough: n >= MIN_MOOD_SAMPLE,
  };
}

export interface SimilarTradesOptions extends AccountScopeOptions {
  /** Cosine similarity a trade needs to count as "felt like this". */
  minSimilarity?: number;
  limit?: number;
  minOverlap?: number;
  phase?: MoodVectorOptions["phase"];
  rSize?: AccountScopeOptions;
}

export interface SimilarTrade {
  trade: TradeRecord;
  similarity: number;
  r: number | null;
}

export interface SimilarTradesResult {
  matches: SimilarTrade[];
  summary: RSummary;
  byEnvironment?: EnvironmentBands<SimilarTradesResult>;
}

/**
 * Trades whose shape is close to this one's, most similar first, with their R distribution.
 * Sample trades are compared only with samples, and real trades only with real ones (docs/10 §5).
 */
export function similarTrades(
  target: TradeRecord,
  trades: TradeRecord[],
  records: MoodRecord[],
  registry: MoodSpokeRegistry,
  options: SimilarTradesOptions = {},
): SimilarTradesResult {
  // Include the anchor for view membership even when the candidate list omits it.
  return summarizeAccountView([target, ...trades], { ...options.rSize, ...options }, (band) =>
    summarizeSimilar(target, band.includes(target) ? band : [], records, registry, options),
  );
}

function summarizeSimilar(
  target: TradeRecord, trades: readonly TradeRecord[], records: MoodRecord[],
  registry: MoodSpokeRegistry, options: SimilarTradesOptions,
): SimilarTradesResult {
  const minSimilarity = options.minSimilarity ?? 0.9;
  const limit = options.limit ?? 50;
  const vectorOptions = { phase: options.phase ?? "any" } as const;
  const rSize = { ...options.rSize, ...options };
  const base = moodVector(target, records, registry, vectorOptions);
  const matches = trades
    .filter((trade) => trade.id !== target.id && trade.is_sample === target.is_sample)
    .flatMap((trade) => {
      const score = moodSimilarity(base, moodVector(trade, records, registry, vectorOptions), options.minOverlap ?? MIN_SPOKE_OVERLAP);
      return score && score.similarity >= minSimilarity ? [{ trade, similarity: score.similarity, r: resultR(trade, resolveRSize(trade, rSize?.accounts, rSize?.prefs)) }] : [];
    })
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit);
  return { matches, summary: summarizeR(matches.map((match) => match.r)) };
}

export interface MoodGroupShape {
  /** Trades in the group. */
  n: number;
  /** Mean score per spoke over the trades that scored it; null where none did. */
  shape: Array<number | null>;
  /** Trades that scored each spoke. */
  perSpoke: number[];
}

export interface MoodOutcomeStats {
  spokes: string[];
  winners: MoodGroupShape;
  losers: MoodGroupShape;
  /** Expectancy (mean R) by the spoke that dominated; `spoke: null` is the balanced group. */
  byDominant: Array<{ spoke: string | null; summary: RSummary }>;
  /** Trades used: closed, real, with an R and at least one scored spoke. */
  used: number;
  skipped: { sample: number; open: number; noR: number; noMood: number };
  enough: boolean;
  byEnvironment?: EnvironmentBands<MoodOutcomeStats>;
}

function groupShape(vectors: MoodVector[], count: number): MoodGroupShape {
  const sums = Array<number>(count).fill(0);
  const perSpoke = Array<number>(count).fill(0);
  for (const vector of vectors) {
    vector.values.forEach((value, index) => {
      if (value == null) return;
      sums[index] += value;
      perSpoke[index] += 1;
    });
  }
  return { n: vectors.length, shape: sums.map((sum, index) => (perSpoke[index] ? Math.round((sum / perSpoke[index]) * 1e4) / 1e4 : null)), perSpoke };
}

/**
 * Average shape of winners against losers, and expectancy by dominant spoke. Samples and open trades
 * never count; trades without R are counted as skipped, never as 0 (R-08 rules, docs/16).
 * With `phase: "pre_exit"` only scores captured before the exit are used, so results cannot shape them.
 */
export function moodOutcomeStats(trades: readonly TradeRecord[], records: MoodRecord[], registry: MoodSpokeRegistry, options: MoodVectorOptions = {}): MoodOutcomeStats {
  const scope = { ...options.rSize, ...options };
  return summarizeAccountView(trades, scope, (band) => summarizeMood(band, records, registry, options, scope));
}

function summarizeMood(
  trades: readonly TradeRecord[], records: MoodRecord[], registry: MoodSpokeRegistry,
  options: MoodVectorOptions, scope: AccountScopeOptions,
): MoodOutcomeStats {
  const skipped = { sample: 0, open: 0, noR: 0, noMood: 0 };
  const rows: Array<{ vector: MoodVector; r: number }> = [];
  for (const trade of trades) {
    if (trade.is_sample) { skipped.sample += 1; continue; }
    if (trade.exit_time == null) { skipped.open += 1; continue; }
    const r = resultR(trade, resolveRSize(trade, scope.accounts, scope.prefs));
    if (r == null) { skipped.noR += 1; continue; }
    const vector = moodVector(trade, records, registry, options);
    if (!knownCount(vector)) { skipped.noMood += 1; continue; }
    rows.push({ vector, r });
  }
  const count = registry.spokes.length;
  const groups = new Map<string | null, number[]>();
  for (const row of rows) {
    const key = dominantSpoke(row.vector);
    groups.set(key, [...(groups.get(key) ?? []), row.r]);
  }
  const order = [...registry.spokes.map((spoke) => spoke.id), null];
  return {
    spokes: registry.spokes.map((spoke) => spoke.id),
    winners: groupShape(rows.filter((row) => row.r > 0).map((row) => row.vector), count),
    losers: groupShape(rows.filter((row) => row.r < 0).map((row) => row.vector), count),
    byDominant: order.filter((key) => groups.has(key)).map((spoke) => ({ spoke, summary: summarizeR(groups.get(spoke) ?? []) })),
    used: rows.length,
    skipped,
    enough: rows.length >= MIN_MOOD_SAMPLE,
  };
}

/**
 * Pure data builder for a trading day (docs/23 §6, CD-4).
 * Filters real trades for the given session date, computes Net R, integer-tick points,
 * process checklist adherence, and strips all dollars / contract sizes when shield is true.
 */
export function buildDayCardData(
  targetDate: string,
  trades: readonly TradeRecord[],
  shield = true,
  opts?: AccountScopeOptions,
): DayCardData {
  return summarizeAccountView(trades, opts, (band) => summarizeDay(targetDate, band, shield, opts));
}

function summarizeDay(
  targetDate: string, trades: readonly TradeRecord[], shield: boolean, opts?: RSizeOptions,
): DayCardData {
  const matchingTrades = trades
    .filter((trade) => {
      if (trade.is_sample) return false;
      if (!trade.entry_time) return false;
      try {
        const d = sessionDate(trade.entry_time);
        return d === targetDate || trade.entry_time.startsWith(targetDate);
      } catch {
        return trade.entry_time.startsWith(targetDate);
      }
    })
    .sort((a, b) => Date.parse(a.entry_time) - Date.parse(b.entry_time));

  let closedTradeCount = 0;
  let openTradeCount = 0;
  let winCount = 0;
  let lossCount = 0;
  let scratchCount = 0;
  let netPoints = 0;
  let netMoneyTotal = 0;
  let tradesWithMoney = 0;
  let rulesFollowed = 0;
  let rulesTotal = 0;

  const rValues: number[] = [];
  const playbookMap = new Map<string, { name: string; count: number; rList: number[] }>();

  const tradeItems: DayCardTradeItem[] = matchingTrades.map((t) => {
    const tradeOpen = isOpen(t);
    if (tradeOpen) {
      openTradeCount++;
    } else {
      closedTradeCount++;
    }

    const r = tradeOpen ? null : resultR(t, resolveRSize(t, opts?.accounts, opts?.prefs));
    if (r != null) {
      rValues.push(r);
    }

    const pts = tradeOpen ? null : tradePoints(t);
    if (!tradeOpen && pts != null) {
      netPoints += pts;
      const rawPnl = tradePnl(t);
      if (rawPnl != null) {
        netMoneyTotal += rawPnl;
        tradesWithMoney++;
      }

      if (pts > 0) winCount++;
      else if (pts < 0) lossCount++;
      else scratchCount++;
    }

    const score = adherence(t);
    if (score) {
      rulesFollowed += score.followed;
      rulesTotal += score.total;
    }

    const resolvedPlaybookName =
      playbookName(t.playbook_id) ??
      (t.playbook_id ? playbookName(t.playbook_id.replace(/^pb-/, "")) ?? t.playbook_id : null);

    const pbKey = t.playbook_id || "unassigned";
    const pbEntry = playbookMap.get(pbKey) ?? {
      name: resolvedPlaybookName || "Unassigned",
      count: 0,
      rList: [],
    };
    pbEntry.count++;
    if (r != null) pbEntry.rList.push(r);
    playbookMap.set(pbKey, pbEntry);

    const pnlVal = shield || tradeOpen ? null : tradePnl(t);

    return {
      id: t.id,
      symbol: t.symbol,
      direction: t.direction,
      entryTime: t.entry_time,
      exitTime: t.exit_time,
      holdTimeText: formatDuration(holdSeconds(t)),
      resultR: r,
      formattedR: tradeOpen ? "OPEN" : formatR(r),
      points: pts,
      formattedPoints: tradeOpen ? "" : formatPoints(pts, t.symbol),
      pnl: pnlVal,
      formattedPnl: pnlVal != null ? formatMoney(pnlVal) : null,
      playbookName: resolvedPlaybookName,
      rulesFollowed: score ? score.followed : 0,
      rulesTotal: score ? score.total : 0,
      adherenceText: score ? `${score.followed}/${score.total}` : "—",
      status: tradeOpen ? "open" : "closed",
    };
  });

  const netR = rValues.length > 0 ? rValues.reduce((sum, val) => sum + val, 0) : null;
  const formattedNetR = formatR(netR);
  const formattedNetPoints = formatPoints(netPoints);
  const netMoney = shield || tradesWithMoney === 0 ? null : netMoneyTotal;
  const formattedNetMoney = netMoney != null ? formatMoney(netMoney) : null;

  const winRate = closedTradeCount > 0 ? Math.round((winCount / closedTradeCount) * 100) : null;
  const adherencePercent = rulesTotal > 0 ? Math.round((rulesFollowed / rulesTotal) * 100) : null;

  const playbookBreakdown: PlaybookDayCount[] = Array.from(playbookMap.entries()).map(([key, val]) => ({
    playbookId: key,
    name: val.name,
    count: val.count,
    netR: val.rList.length > 0 ? val.rList.reduce((s, r) => s + r, 0) : null,
  }));

  let formattedDateLabel = targetDate;
  try {
    formattedDateLabel = formatSessionDate(targetDate, true);
  } catch {
    formattedDateLabel = targetDate;
  }

  return {
    sessionDate: targetDate,
    dateLabel: formattedDateLabel,
    shield,
    tradeCount: matchingTrades.length,
    closedTradeCount,
    openTradeCount,
    netR,
    scoredTradeCount: rValues.length,
    formattedNetR,
    netPoints,
    formattedNetPoints,
    netMoney,
    formattedNetMoney,
    winCount,
    lossCount,
    scratchCount,
    winRate,
    rulesFollowed,
    rulesTotal,
    adherencePercent,
    playbookBreakdown,
    trades: tradeItems,
  };
}
