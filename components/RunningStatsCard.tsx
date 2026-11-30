"use client";

import { useId, useMemo, useState } from "react";
import { useAccounts } from "@/lib/accounts-store";
import { formatMoney, formatR, formatRateWithCount } from "@/lib/format";
import { playbookName } from "@/lib/playbooks";
import { usePrefs } from "@/lib/prefs";
import { usePlaybooks } from "@/lib/playbooks-store";
import type { RunningStats, SummaryStats } from "@/lib/selectors";
import { computeScopedRunningStats } from "@/lib/split-stats";
import type { TradeRecord } from "@/lib/trades";

const WINDOWS = [
  { id: "last20", label: "Last 20" },
  { id: "thisWeek", label: "This Week" },
  { id: "thisMonth", label: "This Month" },
  { id: "overall", label: "All-Time" },
] as const;

type Window = (typeof WINDOWS)[number]["id"];
type Breakdown = "playbook" | "tag";

function StatItem({
  label,
  value,
  detail,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  detail?: string;
  tone?: "positive" | "negative" | "gold";
}) {
  return (
    <div className="running-stat-item">
      <dt>{label}</dt>
      <dd className={`running-stat-value num ${tone ?? ""}`}>{value}</dd>
      {detail && <dd className="running-stat-detail">{detail}</dd>}
    </div>
  );
}

function grossDisplay(summary: SummaryStats, shield: boolean) {
  return shield ? "Hidden" : formatMoney(summary.pricedCount ? summary.grossPnl : null);
}

function incompleteDetail(summary: SummaryStats) {
  return summary.incomplete ? `Incomplete · ${summary.unpriceableCount} unpriced` : undefined;
}

function skippedRDetail(summary: SummaryStats) {
  return summary.skippedRCount > 0 ? `${summary.skippedRCount} skipped` : undefined;
}

function WindowSummary({ summary, shield }: { summary: SummaryStats; shield: boolean }) {
  if (!summary.tradeCount) {
    return <p className="running-stats-empty muted">No closed trades in this window yet.</p>;
  }

  const rules = summary.ruleAdherence;
  return (
    <dl className="running-stat-grid">
      <StatItem
        label="Gross P&L"
        value={grossDisplay(summary, shield)}
        detail={incompleteDetail(summary)}
        tone={shield ? undefined : summary.grossPnl > 0 ? "positive" : summary.grossPnl < 0 ? "negative" : undefined}
      />
      <StatItem
        label="Win rate"
        value={formatRateWithCount(summary.wins, summary.pricedCount)}
        detail={`${summary.pricedCount} priced`}
      />
      <StatItem label="Total R" value={formatR(summary.totalR)} detail={skippedRDetail(summary)} />
      <StatItem label="Avg R" value={formatR(summary.avgR)} detail={`${summary.withR} scored`} />
      <StatItem
        label="By the rules"
        value={rules ? formatRateWithCount(rules.perfectTrades, rules.gradedTrades) : "—"}
        detail={rules ? `${formatRateWithCount(rules.followed, rules.total)} rules followed` : undefined}
        tone={rules?.perfectTrades ? "gold" : undefined}
      />
      <StatItem
        label="Closed trades"
        value={summary.tradeCount}
        detail={summary.scratches ? `${summary.scratches} at breakeven` : undefined}
      />
    </dl>
  );
}

function BreakdownTable({
  name,
  rows,
  shield,
}: {
  name: "Playbook" | "Tag";
  rows: Array<{ key: string | null; label: string; summary: SummaryStats }>;
  shield: boolean;
}) {
  if (!rows.length) {
    return <p className="running-stats-empty muted">No quick tags on closed trades yet.</p>;
  }

  return (
    <div className="running-table-wrap" role="region" aria-label={`All-time ${name.toLowerCase()} breakdown`} tabIndex={0}>
      <table className="running-table">
        <caption className="visually-hidden">All-time results by {name.toLowerCase()}</caption>
        <thead>
          <tr>
            <th scope="col">{name}</th>
            <th scope="col" className="num">Win rate</th>
            <th scope="col" className="num">Gross P&L</th>
            <th scope="col" className="num">Total / avg R</th>
            <th scope="col" className="num">Rules followed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, label, summary }) => (
            <tr key={key === null ? "unassigned" : `group-${key}`}>
              <th scope="row">
                {label}
                <small>{summary.tradeCount} {summary.tradeCount === 1 ? "trade" : "trades"}</small>
              </th>
              <td className="num">
                {formatRateWithCount(summary.wins, summary.pricedCount)}
                <small>{summary.pricedCount} priced</small>
              </td>
              <td className="num">
                {grossDisplay(summary, shield)}
                {summary.incomplete && <small>{incompleteDetail(summary)}</small>}
              </td>
              <td className="num">
                {formatR(summary.totalR)} / {formatR(summary.avgR)}
                <small>{summary.withR} scored</small>
                {summary.skippedRCount > 0 && <small>{skippedRDetail(summary)}</small>}
              </td>
              <td className="num">
                {summary.ruleAdherence ? formatRateWithCount(summary.ruleAdherence.followed, summary.ruleAdherence.total) : "—"}
                {summary.ruleAdherence && (
                  <small>{summary.ruleAdherence.gradedTrades} {summary.ruleAdherence.gradedTrades === 1 ? "trade" : "trades"} graded</small>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RunningStatsCard({
  shield,
  trades: allTrades,
  now,
}: {
  shield: boolean;
  trades: readonly TradeRecord[];
  now: number;
}) {
  const id = useId();
  const { playbooks } = usePlaybooks();
  const [activeWindow, setActiveWindow] = useState<Window>("last20");
  const [breakdown, setBreakdown] = useState<Breakdown | null>(null);
  const { accounts } = useAccounts();
  const prefs = usePrefs();
  const stats = useMemo(
    () => computeScopedRunningStats(allTrades, accounts, prefs.accountView, { now, prefs }),
    [allTrades, accounts, now, prefs],
  );
  const hasClosedTrades = Boolean(stats.trading?.overall.tradeCount || stats.practice?.overall.tradeCount);

  return (
    <section className="specular-card card-pad running-stats-card" aria-labelledby={id}>
      <div className="card-head">
        <h2 id={id}>Running stats</h2>
      </div>
      {hasClosedTrades && (
        <>
          <fieldset className="running-window-options">
            <legend className="visually-hidden">Time window</legend>
            {WINDOWS.map(({ id: window, label }) => (
              <label key={window} className="running-option">
                <input
                  className="visually-hidden"
                  type="radio"
                  name={id}
                  checked={activeWindow === window}
                  onChange={() => setActiveWindow(window)}
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
          <div className="running-breakdown-options" role="group" aria-label="All-time breakdown">
            <span>All-time breakdown</span>
            <button type="button" aria-pressed={breakdown === "playbook"} onClick={() => setBreakdown(breakdown === "playbook" ? null : "playbook")}>
              By Playbook
            </button>
            <button type="button" aria-pressed={breakdown === "tag"} onClick={() => setBreakdown(breakdown === "tag" ? null : "tag")}>
              By Tag
            </button>
          </div>
        </>
      )}
      {stats.trading && <StatBand label="Trading" stats={stats.trading} window={activeWindow} breakdown={breakdown} shield={shield} playbooks={playbooks} />}
      {stats.practice && <StatBand label="Practice" stats={stats.practice} window={activeWindow} breakdown={breakdown} shield={shield} playbooks={playbooks} />}
    </section>
  );
}

function StatBand({ label, stats, window, breakdown, shield, playbooks }: {
  label: "Trading" | "Practice";
  stats: RunningStats;
  window: Window;
  breakdown: Breakdown | null;
  shield: boolean;
  playbooks: ReturnType<typeof usePlaybooks>["playbooks"];
}) {
  const rows = breakdown === "playbook"
    ? stats.byPlaybook.map((summary) => ({
        key: summary.playbookId,
        label: playbookName(summary.playbookId, playbooks) ?? summary.playbookId ?? "Unassigned",
        summary,
      }))
    : stats.byTag.map((summary) => ({ key: summary.tag, label: summary.tag, summary }));
  return (
    <section aria-label={label}>
      <h3>{label}</h3>
      {stats.overall.tradeCount > 0 ? (
        <WindowSummary summary={stats[window]} shield={shield} />
      ) : (
        <p className="running-stats-empty muted">No closed trades in this view yet.</p>
      )}
      {breakdown && stats.overall.tradeCount > 0 && (
        <BreakdownTable name={breakdown === "playbook" ? "Playbook" : "Tag"} rows={rows} shield={shield} />
      )}
      {(stats.undatedCount > 0 || stats.excludedOpenCount > 0 || stats.excludedSampleCount > 0) && (
        <ul className="running-footer-notes muted">
          {stats.undatedCount > 0 && (
            <li>{stats.undatedCount} {stats.undatedCount === 1 ? "trade has an invalid exit date and counts" : "trades have invalid exit dates and count"} only in all-time results.</li>
          )}
          {stats.excludedOpenCount > 0 && (
            <li>{stats.excludedOpenCount} open {stats.excludedOpenCount === 1 ? "trade" : "trades"} excluded.</li>
          )}
          {stats.excludedSampleCount > 0 && (
            <li>{stats.excludedSampleCount} sample {stats.excludedSampleCount === 1 ? "trade" : "trades"} excluded.</li>
          )}
        </ul>
      )}
    </section>
  );
}
