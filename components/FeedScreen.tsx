"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useRef, type KeyboardEvent } from "react";
import { DayHeader } from "./DayHeader";
import { MoodStatsCard } from "./MoodCard";
import { NamedScreenState } from "./NamedScreenState";
import { TradeRow } from "./TradeRow";
import { setPrefs, usePrefs } from "@/lib/prefs";
import { accountViewLabel, filterToAccountView, resolveAccountView } from "@/lib/account-view";
import { useAccounts } from "@/lib/accounts-store";
import { applyFilters, describeFilterParts, describeFilters, filtersToQuery, groupByDay, hasActiveFilters, isReplayTrade, parseFilters } from "@/lib/selectors";
import type { FeedFilters, FilterLookup, StatusFilter } from "@/lib/selectors";
import { useJournal } from "@/lib/store";
import { openAddTrade, rememberList, useOnline } from "@/lib/ui";
import { KeyboardHint } from "./KeyboardHint";

const STATUS_PILLS: Array<{ value: StatusFilter; label: string; icon?: string }> = [
  { value: "unreviewed", label: "Needs review" },
  { value: "flagged", label: "Flagged", icon: "⚑" },
];

function buildFeedUrl(pathname: string, nextFilters: Partial<FeedFilters>) {
  const query = filtersToQuery(nextFilters);
  const params = new URLSearchParams(query.startsWith("?") ? query.slice(1) : query);
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

export function FeedScreen() {
  const journal = useJournal();
  const prefs = usePrefs();
  const router = useRouter();
  const pathname = usePathname();
  const accounts = useAccounts();
  const online = useOnline();
  const searchParams = useSearchParams();
  const filters = parseFilters(searchParams);
  // Which accounts: the header's account view (one, several, all real or all), not a Feed-only tab.
  const view = prefs.accountView ?? "real";
  const viewKind = resolveAccountView(view, accounts.accounts).kind;

  // Filters live in the URL, so back, reload and a deep link all restore the same list (UX-10).
  const setFilters = (patch: Partial<FeedFilters>) => router.replace(buildFeedUrl(pathname, { ...filters, ...patch }), { scroll: false });
  const clearFilters = () => router.replace(buildFeedUrl(pathname, { status: "all" }), { scroll: false });
  const tradeListRef = useRef<HTMLDivElement>(null);
  const handleTradeListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    if (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;
    const list = tradeListRef.current;
    if (!list || !list.contains(document.activeElement)) return;
    const rows = Array.from(list.querySelectorAll<HTMLAnchorElement>("a.trade-row"));
    const focusedRow = document.activeElement?.closest<HTMLAnchorElement>("a.trade-row");
    const focusedIndex = focusedRow ? rows.indexOf(focusedRow) : -1;
    if (event.key === "j" || event.key === "k") {
      event.preventDefault();
      const nextIndex = focusedIndex < 0 ? 0 : focusedIndex + (event.key === "j" ? 1 : -1);
      rows[Math.max(0, Math.min(nextIndex, rows.length - 1))]?.focus();
    } else if (event.key === "Enter" && focusedRow) {
      event.preventDefault();
      focusedRow.click();
    } else if (event.key === "Escape" && focusedRow) {
      event.preventDefault();
      focusedRow.blur();
    }
  };

  if (!journal.hydrated) {
    return (
      <div className="page">
        <div className="page-head"><div><span className="eyebrow">Feed</span><h1>Loading your journal…</h1></div></div>
        <NamedScreenState
          kind="loading"
          title="Loading your journal…"
          body="Reading your saved trades and accounts on this device."
          skeletonCount={3}
        />
      </div>
    );
  }

  const nonSamples = journal.trades.filter((trade) => !trade.is_sample);
  const inView = filterToAccountView(nonSamples, accounts.accounts, view);
  // Samples have no account, so only the "all real" and "all" views fall back to them, and only with no trades yet.
  const all = inView.length > 0 || viewKind === "some"
    ? inView
    : prefs.showSamples ? filterToAccountView(journal.trades, accounts.accounts, view) : [];
  const shown = applyFilters(all, filters);
  const groups = groupByDay(shown, { accounts: accounts.accounts, prefs });
  const filtered = hasActiveFilters(filters);
  const lookup: FilterLookup = { accountName: (id) => accounts.accounts.find((account) => account.id === id)?.name ?? null };
  const chips = describeFilterParts(filters, lookup).filter((part) => part.key !== "status");
  const count = (patch: Partial<FeedFilters>) => applyFilters(all, { ...filters, ...patch }).length;
  const open = () => rememberList({ ids: shown.map((trade) => trade.id), label: describeFilters(filters, lookup), href: buildFeedUrl("/feed", filters) });

  return (
    <div className="page" data-screen-state={groups.length === 0 ? (filtered ? "filtered_empty" : "empty") : "ready"}>
      <div className="page-head"><div><span className="eyebrow">Feed</span><h1>Every trading day</h1></div></div>

      {!online && (
        <NamedScreenState
          kind="offline"
          variant="banner"
          title="Offline mode"
          body="Feed shows trades saved on this device. Remote sync and missing candles will recover when you reconnect."
          actionKind="retry"
          onAction={() => router.refresh()}
        />
      )}
      {journal.saveState === "error" && (
        <NamedScreenState
          kind="error"
          variant="banner"
          title="Could not save journal changes"
          body="Device storage could not save your latest edit. Open Tools to export a backup before clearing space."
          actionKind="open_tools"
          actionHref="/tune"
        />
      )}
      {journal.quarantined.length > 0 && (
        <NamedScreenState
          kind="recovery"
          variant="banner"
          title="Recovery needed"
          body={`${journal.quarantined.length} malformed journal ${journal.quarantined.length === 1 ? "record needs" : "records need"} recovery. Open Tools to export them.`}
          actionKind="open_tools"
          actionHref="/tune"
        />
      )}


      <div className="filter-bar" role="group" aria-label="Filters">
        {STATUS_PILLS.map((pill) => (
          <button
            key={pill.value}
            type="button"
            className="pill"
            style={{ minHeight: 44, minWidth: 44 }}
            aria-pressed={filters.status === pill.value}
            onClick={() => setFilters({ status: filters.status === pill.value ? "all" : pill.value })}
          >
            {pill.icon && <span aria-hidden="true">{pill.icon} </span>}{pill.label}<span className="count"><span className="visually-hidden"> (</span>{count({ status: pill.value })}<span className="visually-hidden">)</span></span>
          </button>
        ))}
      </div>

      {chips.length > 0 && (
        <div className="filter-bar" role="group" aria-label="Active filters">
          {chips.map((part) => (
            <button
              key={part.key}
              type="button"
              className="pill"
              style={{ minHeight: 44, minWidth: 44 }}
              aria-pressed="true"
              aria-label={`Remove filter ${part.label}`}
              onClick={() => setFilters({ [part.key]: null } as Partial<FeedFilters>)}
            >
              {part.label}<span aria-hidden="true"> ×</span>
            </button>
          ))}
          <button type="button" className="pill" style={{ minHeight: 44, minWidth: 44 }} onClick={clearFilters}>Clear filters</button>
        </div>
      )}

      {groups.length === 0 ? (
        filtered ? (
          <NamedScreenState
            kind="filtered_empty"
            title={`Nothing matches “${describeFilters(filters, lookup)}”`}
            body={filters.status === "unreviewed" ? "Every trade in this view is reviewed." : "No trades fit these filters yet."}
            actionKind="reset_filters"
            actionLabel="Clear filters"
            actionVariant="secondary"
            onAction={clearFilters}
          />
        ) : viewKind === "some" ? (
          <NamedScreenState
            kind="empty"
            title={`No trades in ${accountViewLabel(view, accounts.accounts)} yet`}
            body="Trades you or your agent log to these accounts show here."
            actionKind="add_trade"
            actionLabel="＋ Add a trade"
            actionVariant="primary"
            onAction={openAddTrade}
            secondaryAction={{ label: "Show all real accounts", onClick: () => setPrefs({ accountView: "real" }), variant: "secondary" }}
          />
        ) : (
          <NamedScreenState
            kind="empty"
            title="No trades yet"
            body="Log your first trade to start the journal."
            actionKind="add_trade"
            actionLabel="＋ Add a trade"
            actionVariant="primary"
            onAction={openAddTrade}
          />
        )
      ) : (
        <div ref={tradeListRef} onKeyDown={handleTradeListKeyDown} aria-describedby="feed-keyboard-hint">
          <KeyboardHint><span className="eyebrow" id="feed-keyboard-hint">J/K navigate · Enter open · Esc clear focus</span></KeyboardHint>
          <p className="visually-hidden">Keyboard: J moves to the next trade, K to the previous trade, Enter opens the focused trade, and Escape clears focus.</p>
        {groups.map((group) => (
          <section key={group.date} className="day-group" aria-label={`Trading session ${group.date}`}>
            <DayHeader group={group} shield={prefs.shield} />
            <div className="trade-list grid">{group.trades.map((trade) => <TradeRow key={trade.id} trade={trade} zone={prefs.timeZone} shield={prefs.shield} isReplay={isReplayTrade(trade, accounts.accounts)} onOpen={open} />)}</div>
          </section>
        ))}
        </div>
      )}

      {groups.length > 0 && <MoodStatsCard trades={all} />}
    </div>
  );
}
