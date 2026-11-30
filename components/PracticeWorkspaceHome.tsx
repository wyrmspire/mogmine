"use client";

import {
  canResumePracticeSession, computeCampaignSummary, practiceSessionMatchesAccount, resolvePracticeAccount,
  type PracticeSession, type PracticeSessionScope,
} from "../lib/practice-sessions.ts";
import type { PracticeSessionsState } from "../lib/practice-sessions-store.ts";
import { formatR } from "../lib/format.ts";
import { DEFAULT_TIME_ZONE, formatDetailTime } from "../lib/time.ts";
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
  onResumeSession, onNewSession, onOpenCampaigns,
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
  const stats = computeCampaignSummary(account, sessions, trades, rOpts);

  return (
    <section className="space-y-3 break-words">
      <header className="specular-card card-pad space-y-3">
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
      {ordered.length === 0 ? (
        <p className="specular-card card-pad muted">{sessions.length ? "No sessions to resume." : "No historical sessions yet."}</p>
      ) : (
        <ul className="space-y-3">
          {ordered.map((session) => (
            <li key={session.id} className="specular-card card-pad space-y-2">
              <h2>{session.title}</h2>
              <p className="eyebrow">{session === selected && session.status === "active" ? "Active session" : "Ready to resume"}</p>
              <SessionClocks session={session} timeZone={timeZone} />
              <button type="button" className={session === ordered[0] ? "btn-primary" : "btn-secondary"}
                disabled={!store.saved} aria-label={`Resume practice session · ${session.title}`}
                onClick={() => onResumeSession(session.id)}>Resume practice session</button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" disabled={!store.saved} onClick={() => onNewSession(account.id)}>+ New historical session</button>
        <button type="button" className="btn-ghost" onClick={onOpenCampaigns}>Open campaign directory</button>
      </div>
    </section>
  );
}
