"use client";

import Link from "next/link";
import {
  canResumePracticeSession, computeCampaignSummary, computePassSummary, practiceSessionMatchesAccount, resolvePracticeAccount,
  unlinkedPracticeTrades, type PracticeSession, type PracticeSessionScope,
} from "../lib/practice-sessions.ts";
import type { PracticeSessionsState } from "../lib/practice-sessions-store.ts";
import { formatR } from "../lib/format.ts";
import { sessionDate } from "../lib/session.ts";
import { DEFAULT_TIME_ZONE, formatDetailTime, formatListTime } from "../lib/time.ts";
import { dayReviewHref } from "./DayReviewScopeBar";
import type { RSizeOptions, TradeRecord } from "../lib/trades.ts";

export interface PracticeWorkspaceHomeProps {
  scope: PracticeSessionScope;
  store: PracticeSessionsState;
  selectedSessionId: string | null;
  trades: readonly (TradeRecord & { practice_session_id?: string | null })[];
  rOpts?: RSizeOptions;
  timeZone?: string;
  focus?: string | null;
  onResumeSession: (sessionId: string) => void;
  onNewSession: (accountId: string) => void;
  onOpenCampaigns: () => void;
  onAssignUnlinkedTrade?: (tradeId: string, sessionId: string) => void;
}

const marketDay = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

function SessionClocks({ session, timeZone }: { session: PracticeSession; timeZone: string }) {
  const actualDay = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone });
  return (
    <div className="muted font-mono tabular-nums text-sm">
      <p>Historical session · <time dateTime={session.market_date}>{marketDay.format(new Date(session.market_date))}</time></p>
      <p>Practice cursor · <time dateTime={session.cursor_time}>{formatDetailTime(session.cursor_time, timeZone)}</time></p>
      <p>Actual start · <time dateTime={session.started_at}>{actualDay.format(new Date(session.started_at))} · {formatDetailTime(session.started_at, timeZone)}</time></p>
    </div>
  );
}

export function PracticeWorkspaceHome({
  scope, store, selectedSessionId, trades, rOpts, timeZone = DEFAULT_TIME_ZONE, focus,
  onResumeSession, onNewSession, onOpenCampaigns, onAssignUnlinkedTrade,
}: PracticeWorkspaceHomeProps) {
  const account = resolvePracticeAccount(scope);
  if (!store.hydrated) return <p role="status">Loading Practice sessions…</p>;
  if (!account) return (
    <section className="specular-card card-pad space-y-3">
      <h1>Practice campaigns</h1>
      <p className="muted">Choose an active Practice campaign to start or resume a historical session.</p>
      <button type="button" className="btn-secondary" onClick={onOpenCampaigns}>Open campaign directory</button>
    </section>
  );

  const sessions = store.sessions.filter((session) => practiceSessionMatchesAccount(session, account));
  if (!store.saved && !sessions.length) return (
    <p role="alert">Practice session storage is unavailable. Check your device storage before continuing.</p>
  );
  const resumable = sessions.filter(canResumePracticeSession)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id));
  const selected = resumable.find((session) => session.id === selectedSessionId);
  const ordered = selected ? [selected, ...resumable.filter((session) => session !== selected)] : resumable;
  const completed = sessions.filter((session) => session.status === "completed")
    .sort((a, b) => b.market_date.localeCompare(a.market_date) || b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id));
  const listedPasses = [...ordered, ...completed];
  const unlinked = unlinkedPracticeTrades(account, sessions, trades);
  const stats = computeCampaignSummary(account, sessions, trades, rOpts);

  return (
    <section className="space-y-3 break-words">
      <header className="specular-card card-pad space-y-3" data-guide="practice-campaign">
        <p className="eyebrow">Active Practice campaign</p>
        <h1>{account.name}</h1>
        <div className="stat-row">
          <div className="stat"><small>Reps</small><b>{stats.reps}{stats.targetReps ? ` / ${stats.targetReps}` : ""}</b></div>
          <div className="stat"><small>Result</small><b>{stats.resultR == null ? "—" : formatR(stats.resultR)}</b></div>
          <div className="stat"><small>Process</small><b>{stats.processTotal ? `${stats.processFollowed} / ${stats.processTotal}` : "—"}</b></div>
        </div>
        <p className="muted text-sm tabular-nums">{stats.resultCount} of {stats.reps} reps with a result · Process measures reps that followed every rule, out of graded reps.</p>
        {stats.targetReps && (
          <label className="block text-sm tabular-nums">
            {stats.reps} of {stats.targetReps} target repetitions
            <progress className="block w-full" value={Math.min(stats.reps, stats.targetReps)} max={stats.targetReps} />
          </label>
        )}
        {focus && <p><strong>Current focus</strong> · {focus}</p>}
      </header>
      {!store.saved && <p role="alert">Practice session storage is unavailable. Check your device storage before continuing.</p>}
      {selectedSessionId && !selected && <p role="status">The selected session is unavailable in this campaign.</p>}
      {listedPasses.length === 0 ? (
        <p className="specular-card card-pad muted">{sessions.length ? "No sessions to resume." : "No historical sessions yet."}</p>
      ) : (
        <ul className="space-y-3" data-guide="practice-passes">
          {listedPasses.map((session) => {
            const summary = computePassSummary(session, account, trades, rOpts);
            return (
              <li key={session.id} className="specular-card card-pad space-y-2">
                <h2>{session.title}</h2>
                <p className="eyebrow">{session.status === "completed" ? "Completed" : session === selected && session.status === "active" ? "Active session" : "Ready to resume"}</p>
                <SessionClocks session={session} timeZone={timeZone} />
                <p className="font-mono tabular-nums text-sm">{summary.reps} {summary.reps === 1 ? "rep" : "reps"} · {summary.resultR == null ? "—" : formatR(summary.resultR)}</p>
                <div className="flex flex-wrap gap-2">
                  {canResumePracticeSession(session) && (
                    <button type="button" className={session === ordered[0] ? "btn-primary" : "btn-secondary"}
                      disabled={!store.saved} aria-label={`Resume practice session · ${session.title}`}
                      onClick={() => onResumeSession(session.id)}>Resume practice session</button>
                  )}
                  <Link className="btn-ghost" href={dayReviewHref({ session_date: session.market_date, account_id: account.id, practice_session_id: session.id })}>Open review</Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" disabled={!store.saved} onClick={() => onNewSession(account.id)} data-guide="practice-new-session">+ New historical session</button>
        <button type="button" className="btn-ghost" onClick={onOpenCampaigns}>Open campaign directory</button>
      </div>
      {unlinked.length > 0 && (
        <section className="specular-card card-pad space-y-2" data-guide="practice-unlinked">
          <h2>Unlinked practice trades</h2>
          <p className="muted text-sm">{unlinked.length} {unlinked.length === 1 ? "trade" : "trades"} on this account {unlinked.length === 1 ? "isn't" : "aren't"} in any pass, so {unlinked.length === 1 ? "it doesn't" : "they don't"} count toward pass reps.</p>
          <ul className="space-y-2">
            {unlinked.slice(0, 5).map((trade) => {
              const tradeDay = sessionDate(trade.entry_time);
              const matchingPasses = resumable.filter((pass) => pass.market_date === tradeDay);
              return (
                <li key={trade.id} className="font-mono tabular-nums text-sm flex flex-wrap items-center justify-between gap-2">
                  <span>{trade.symbol} {trade.direction} · {formatListTime(trade.entry_time, timeZone)}</span>
                  {onAssignUnlinkedTrade && matchingPasses.length > 0 ? (
                    <span className="flex flex-wrap gap-1">
                      {matchingPasses.map((pass) => (
                        <button
                          key={pass.id}
                          type="button"
                          className="btn-secondary"
                          style={{ minHeight: 44 }}
                          disabled={!store.saved}
                          onClick={() => onAssignUnlinkedTrade(trade.id, pass.id)}
                        >
                          Assign to {pass.title}
                        </button>
                      ))}
                    </span>
                  ) : (
                    <span className="muted text-xs">No open pass for {tradeDay}</span>
                  )}
                </li>
              );
            })}
          </ul>
          {unlinked.length > 5 && <p className="muted text-sm">…and {unlinked.length - 5} more</p>}
        </section>
      )}
    </section>
  );
}
