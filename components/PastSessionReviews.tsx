"use client";

import Link from "next/link";
import { filterToAccountView, type AccountView } from "@/lib/account-view";
import { useAccounts } from "@/lib/accounts-store";
import { scopedReviewPlans, scopedReviewTrades, type DailyReview, type SessionScopedTrade } from "@/lib/daily-review";
import { useDailyReviewsStore } from "@/lib/daily-review-store";
import { setPlanLesson, usePlansStore } from "@/lib/plans-store";
import { PLAN_LIMITS, type PlanningSession, type SessionScope } from "@/lib/plans";
import { practiceSessionMatchesAccount, type PracticeSession } from "@/lib/practice-sessions";
import { usePrefs } from "@/lib/prefs";
import { resolveWorkspaceViews } from "@/lib/prefs-sanitize";
import { formatSessionDate } from "@/lib/session";
import { recentPlanDays, sessionReview } from "@/lib/session-review";
import { useJournal } from "@/lib/store";
import { formatListTime } from "@/lib/time";
import { useToday } from "@/lib/ui";
import { dayReviewHref } from "./DayReviewScopeBar";

export function PastSessionReviews({ view, practiceSession, scopedPlans, scopedReviews, scopedTrades, workspace, onSaveLesson }: {
  view?: AccountView; practiceSession?: PracticeSession; scopedPlans?: readonly PlanningSession[];
  scopedReviews?: readonly DailyReview[];
  scopedTrades?: readonly SessionScopedTrade[];
  workspace?: "trading" | "practice" | "lab";
  onSaveLesson?: (plan: PlanningSession, lesson: string) => void;
} = {}) {
  const localPlans = usePlansStore();
  const localReviews = useDailyReviewsStore();
  const journal = useJournal();
  const { accounts, hydrated: accountsHydrated } = useAccounts();
  const prefs = usePrefs();
  const { date } = useToday();
  const plans = scopedPlans ?? localPlans.plans;
  const tradingView = view ?? resolveWorkspaceViews(prefs).trading;
  const selectedIds = new Set(filterToAccountView(accounts.map(({ id }) => ({ account_id: id })), accounts, tradingView).map(({ account_id }) => account_id));
  const selectedAccounts = accounts.filter(({ id }) => selectedIds.has(id));
  const pass = practiceSession;
  const activeWorkspace = workspace ?? (pass ? "practice" : prefs.activeWorkspace ?? "trading");
  if (activeWorkspace === "lab") return null;
  if (activeWorkspace === "practice" && !pass) return <p role="status">Select a Practice pass to see its session reviews.</p>;
  if (activeWorkspace === "trading" && pass) return <p role="status">Open the Practice workspace to review this pass.</p>;
  const passAccount = pass && accounts.find((account) => practiceSessionMatchesAccount(pass, account));
  const loading = !accountsHydrated || !journal.hydrated || (!scopedPlans && !localPlans.hydrated) || (!pass && !date);
  const unavailable = (!scopedPlans && !localPlans.saved) || journal.saveState === "error";
  const days = pass ? [{ date: pass.market_date, plans }] : date ? recentPlanDays(plans, date) : [];
  const scopedDays = days.map(({ date: day, plans: list }) => ({
    day,
    plans: scopedReviewPlans(list, { session_date: day, account_id: pass?.account_id, practice_session_id: pass?.id },
      pass ? (passAccount ? [passAccount] : []) : selectedAccounts),
  })).filter(({ plans: list }) => list.length > 0);
  const legacy = days.flatMap(({ plans: list }) => list).filter((plan) => !plan.archived && (
    pass ? plan.session_date === pass.market_date && plan.account_id === pass.account_id && plan.practice_session_id == null
      : plan.account_id == null
  ));
  const legacyReviews = pass ? (scopedReviews ?? localReviews.reviews).filter((review) =>
    review.session_date === pass.market_date && review.account_id === pass.account_id && review.practice_session_id == null) : [];
  const saveLegacyLesson = onSaveLesson ?? (scopedPlans ? undefined : (plan, lesson) => setPlanLesson(plan.id, lesson));

  return (
    <section className="card card-pad past-reviews" aria-label="Session reviews" style={{ marginTop: 14 }}>
      <span className="eyebrow">{pass ? `Session reviews · ${pass.title}` : "Trading session reviews"}</span>
      {loading ? <p role="status">Loading session reviews…</p>
        : unavailable ? <div role="alert">
          <p>Session reviews are unavailable on this device right now.</p>
          <button type="button" className="chip" style={{ minHeight: 44 }} onClick={() => window.location.reload()}>Try again</button>
        </div>
        : pass && !passAccount ? <p role="status">The requested Practice account is unavailable.</p>
        : <>
          {!scopedDays.length && <p role="status">No plans in this review scope.</p>}
          {scopedDays.map(({ day, plans: list }) => (
            <div key={day} className="past-reviews-day">
              <b>{formatSessionDate(day)}</b>
              {list.map((plan) => {
                const scope: SessionScope = { session_date: day, account_id: plan.account_id, practice_session_id: pass?.id };
                const trades = scopedReviewTrades(scopedTrades ?? journal.trades, scope, accounts, prefs.showSamples === true);
                const cutoff = (item: PlanningSession) => Date.parse(item.anchor_time_utc ?? item.created_at);
                const next = list.filter((item) => item.account_id === plan.account_id && cutoff(item) > cutoff(plan))
                  .sort((a, b) => cutoff(a) - cutoff(b))[0];
                const review = sessionReview(plan, trades, next);
                return <PlanNotes key={plan.id} plan={plan} onSaveLesson={onSaveLesson}
                  title={`${plan.name} · ${accounts.find(({ id }) => id === plan.account_id)?.name}`}>
                  <p>{review.rows.length} {review.rows.length === 1 ? "trade" : "trades"} in the review window</p>
                  {!!review.rows.length && <ul>{review.rows.map((row) => <li key={row.trade_id}>
                    <Link href={`/trades/${row.trade_id}`}>{formatListTime(row.entry_time, prefs.timeZone)}</Link>
                    {row.rules && ` · rules ${row.rules.followed}/${row.rules.total}`}
                    {row.nearest && ` · ${row.nearest.label} (${row.nearest.distance_ticks} ticks)`}
                    {row.watched != null && (row.watched ? " · On the watch list" : " · Outside the watch list")}
                  </li>)}</ul>}
                  <Link href={dayReviewHref(scope)}>Open review</Link>
                </PlanNotes>;
              })}
            </div>
          ))}
          {!!legacy.length && <div>
            <h3>Unscoped legacy plans</h3>
            <p>{pass ? "These plans have no Practice pass assigned." : "These plans have no account assignment."} Their notes are available without trade totals.</p>
            {legacy.map((plan) => <PlanNotes key={plan.id} plan={plan} onSaveLesson={saveLegacyLesson}
              title={`${plan.name} · ${formatSessionDate(plan.session_date)}`} />)}
          </div>}
          {legacyReviews.map((review) => <details key={review.id}>
            <summary style={{ minHeight: 44 }}>Legacy review · Practice pass unspecified</summary>
            {review.points.map((point) => <p key={point.id}>{point.text}</p>)}
            {review.lesson && <p>Lesson · {review.lesson}</p>}
          </details>)}
        </>}
    </section>
  );
}

function PlanNotes({ plan, title, children, onSaveLesson }: {
  plan: PlanningSession; title: string; children?: React.ReactNode;
  onSaveLesson?: (plan: PlanningSession, lesson: string) => void;
}) {
  return <details style={{ overflowWrap: "anywhere" }}>
    <summary style={{ minHeight: 44 }}>{title}</summary>
    {plan.observations && <p>{plan.observations}</p>}
    {onSaveLesson ? <label>Lesson for the next session
      <textarea key={plan.lesson} defaultValue={plan.lesson} maxLength={PLAN_LIMITS.lesson} rows={3}
        onBlur={(event) => { if (event.target.value !== (plan.lesson ?? "")) onSaveLesson(plan, event.target.value); }} />
    </label> : plan.lesson && <p>Lesson · {plan.lesson}</p>}
    {children}
  </details>;
}
