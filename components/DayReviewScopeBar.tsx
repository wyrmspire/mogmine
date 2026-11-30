"use client";

import Link from "next/link";
import { useEffect, useState, type ComponentProps } from "react";
import { DayReviewSaveStatus } from "./DayReviewChrome";
import { accountEnvironment, isArchivedAccount, type TradingAccount } from "@/lib/accounts";
import { DAILY_REVIEW_LIMITS, type ReviewPoint } from "@/lib/daily-review";
import type { SessionScope } from "@/lib/plans";
import { practiceSessionMatchesAccount, type PracticeSession } from "@/lib/practice-sessions";
import { formatSessionDate } from "@/lib/session";
import { stepRegularSessionDate } from "@/lib/selectors";
import { formatDateTime, formatListTime } from "@/lib/time";
import type { TradeRecord } from "@/lib/trades";

export function DayReviewConnectionStatus(props: Omit<ComponentProps<typeof DayReviewSaveStatus>, "online">) {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => { window.removeEventListener("online", sync); window.removeEventListener("offline", sync); };
  }, []);
  return <DayReviewSaveStatus {...props} online={online} />;
}

export function dayReviewHref(scope: SessionScope): string {
  const params = new URLSearchParams();
  if (scope.account_id != null) params.set("account", scope.account_id);
  if (scope.practice_session_id != null) params.set("practice_session_id", scope.practice_session_id);
  return `/review/day/${scope.session_date}${params.size ? `?${params}` : ""}`;
}

export function DayReviewPointGroup(props: {
  title: string; placeholder: string; points: ReviewPoint[]; trades: TradeRecord[]; timeZone: string;
  open: boolean; onOpen: () => void; onCancel: () => void; onAdd: (text: string, tradeId: string | null) => void; onRemove: (id: string) => void;
}) {
  const [text, setText] = useState("");
  const [tradeId, setTradeId] = useState("");
  const label = (id: string) => props.trades.find((trade) => trade.id === id)?.symbol ?? "a trade";
  return (
    <section className="day-review-group">
      <div className="day-review-group-head">
        <h2>{props.title}</h2>
        {!props.open && <button type="button" className="btn-ghost day-review-add" style={{ minHeight: 44, minWidth: 44 }} onClick={props.onOpen}>+ Add</button>}
      </div>
      <ul className="day-review-points">
        {props.points.length === 0 && !props.open && <li className="day-review-group-empty">No notes yet.</li>}
        {props.points.map((point) => (
          <li key={point.id}>
            <span>{point.text}{point.trade_id ? <span className="muted"> · about {label(point.trade_id)}</span> : null}</span>
            <button type="button" className="btn-ghost" style={{ minHeight: 44, minWidth: 44 }} onClick={() => props.onRemove(point.id)} aria-label={`Delete ${props.title} point`}>Delete</button>
          </li>
        ))}
      </ul>
      {props.open && (
        <form className="day-review-point-form" onSubmit={(event) => { event.preventDefault(); props.onAdd(text, tradeId || null); setText(""); setTradeId(""); }}>
          <textarea value={text} maxLength={DAILY_REVIEW_LIMITS.pointText} rows={2} placeholder={props.placeholder} onChange={(event) => setText(event.target.value)} aria-label={props.title} />
          <div className="day-review-point-row">
            <select value={tradeId} onChange={(event) => setTradeId(event.target.value)} aria-label="About trade">
              <option value="">Whole day</option>
              {props.trades.map((trade) => <option key={trade.id} value={trade.id}>About {trade.symbol} · {formatListTime(trade.entry_time, props.timeZone)}</option>)}
            </select>
            <button type="submit" className="btn-primary" style={{ minHeight: 44 }} disabled={!text.trim()} aria-label={`Save ${props.title} point`}>Save point</button>
            <button type="button" className="btn-ghost" style={{ minHeight: 44 }} onClick={props.onCancel} aria-label={`Cancel ${props.title} point`}>Cancel</button>
          </div>
        </form>
      )}
    </section>
  );
}

interface DayReviewScopeBarProps {
  scope: SessionScope;
  accounts: readonly TradingAccount[];
  today: string;
  timeZone: string;
  practiceSession?: PracticeSession;
  practiceSessions?: readonly PracticeSession[];
  recordedAt?: string;
  onChange: (scope: SessionScope) => void;
}

export function DayReviewScopeBar({ scope, accounts, today, timeZone, practiceSession, practiceSessions = [], recordedAt, onChange }: DayReviewScopeBarProps) {
  const day = scope.session_date;
  const next = stepRegularSessionDate(day, 1);
  const practice = scope.practice_session_id != null;
  const selected = accounts.find((account) => account.id === scope.account_id);
  const tradingAccounts = accounts.filter((account) => accountEnvironment(account) === "trading" && (!isArchivedAccount(account) || account.id === scope.account_id));
  const passes = selected ? practiceSessions.filter((session) => session.market_date === day && practiceSessionMatchesAccount(session, selected)) : [];
  const stepStyle = { minHeight: 44, minWidth: 44, padding: 0 };
  return (
    <div className="page-head day-review-head">
      <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
        <span className="eyebrow">{practice ? "Practice review" : "Trading review"}</span>
        <div className="day-review-nav">
          {!practice && <Link className="btn-secondary day-review-step" style={stepStyle} href={dayReviewHref({ ...scope, session_date: stepRegularSessionDate(day, -1) })} aria-label="Previous trading day" scroll={false}>‹</Link>}
          <h1 className="num">{formatSessionDate(day, true)}</h1>
          {!practice && next <= today && <Link className="btn-secondary day-review-step" style={stepStyle} href={dayReviewHref({ ...scope, session_date: next })} aria-label="Next trading day" scroll={false}>›</Link>}
        </div>
        {practiceSession && <div>
          <p>{selected?.name} · {practiceSession.title}</p>
          <p>Practice time · {formatListTime(practiceSession.cursor_time, timeZone)}</p>
          <p>Actual time · {formatDateTime(recordedAt ?? practiceSession.started_at, timeZone)}</p>
        </div>}
      </div>
      {!practice && <label className="day-review-scope">
        <span className="sr-only">Trading account scope</span>
        <select style={{ minHeight: 44, maxWidth: "100%" }} value={scope.account_id ?? ""} onChange={(event) => onChange({ session_date: day, account_id: event.target.value || null })}>
          <option value="">All Trading accounts</option>
          {tradingAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
        </select>
      </label>}
      {practice && passes.length > 1 && <label className="day-review-scope">
        <span className="sr-only">Practice pass</span>
        <select style={{ minHeight: 44, maxWidth: "100%" }} value={scope.practice_session_id ?? ""} onChange={(event) => onChange({ ...scope, practice_session_id: event.target.value })}>
          {passes.map((pass) => <option key={pass.id} value={pass.id}>{pass.title} · {formatDateTime(pass.started_at, timeZone)}</option>)}
        </select>
      </label>}
    </div>
  );
}
