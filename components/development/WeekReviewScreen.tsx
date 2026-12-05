"use client";
import Link from "next/link";
import { useMemo } from "react";
import { goalsFor } from "@/lib/development-goals";
import { chicagoDate, currentWeekId, monthId, shiftWeekId, weekEvidence, weekRange } from "@/lib/development-progress";
import { formatSessionDate } from "@/lib/session";
import { GoalSlot } from "./GoalSlot";
import { useDevelopmentData } from "./useDevelopmentData";
import { WeekDayPanel } from "./WeekDayPanel";
import { WeekNotes } from "./WeekNotes";

/** A place you sit down in: the week's focus on top, every day side by side, then notes and next week. */
export function WeekReviewScreen({ week }: { week: string }) {
  const { hydrated, goals, weekReviews, data, playbooks, accounts } = useDevelopmentData();
  const range = weekRange(week);
  const days = useMemo(() => weekEvidence(week, data), [week, data]);
  const weekGoal = goalsFor(goals, "week", week)[0];
  const monthGoal = range ? goalsFor(goals, "month", monthId(range.start))[0] : undefined;
  const nowWeek = currentWeekId();
  if (!range) return <div className="screen dev-screen"><p className="dev-muted">That is not a week. <Link href="/development/week">Open this week</Link></p></div>;
  if (!hydrated) return <div className="screen dev-screen" aria-busy="true"><p className="dev-muted">Loading the week…</p></div>;
  const shown = days.filter((day) => ![0, 6].includes(new Date(`${day.date}T00:00:00Z`).getUTCDay())
    || day.reviews.length + day.tradingTrades.length + day.practiceTrades.length + day.passes.length + day.plans.length + day.journal.length > 0);
  const today = chicagoDate(new Date().getTime()) ?? "";
  return <div className="screen dev-screen dev-week">
    <div className="page-head">
      <div>
        <span className="eyebrow">Weekly review</span>
        <div className="dev-week-nav" data-guide="week-nav">
          <Link className="btn-secondary dev-step" href={`/development/week/${shiftWeekId(week, -1)}`} aria-label="Previous week">‹</Link>
          <h1 className="num">{week}</h1>
          {week < nowWeek ? <Link className="btn-secondary dev-step" href={`/development/week/${shiftWeekId(week, 1)}`} aria-label="Next week">›</Link>
            : <span className="btn-secondary dev-step is-disabled" aria-hidden="true">›</span>}
        </div>
        <p className="dev-muted">{formatSessionDate(range.start)} to {formatSessionDate(range.end)}</p>
      </div>
      <Link className="btn-ghost" href="/development">Development</Link>
    </div>
    <GoalSlot goal={weekGoal} horizon="week" period={week} parentGoalId={monthGoal?.id ?? null} heading="Week focus"
      emptyText="No focus was set for this week." data={data} accounts={accounts} playbooks={playbooks}>
      {monthGoal && <p className="dev-muted">Serves this month: {monthGoal.title}</p>}
    </GoalSlot>
    <h2 className="dev-section">The week, day by day</h2>
    <div className="dev-days" role="list" data-guide="week-days">{shown.map((day) => <div role="listitem" key={day.date}><WeekDayPanel day={day} today={today} /></div>)}</div>
    <WeekNotes key={`${week}-${weekGoal?.id ?? "none"}`} goal={weekGoal} goals={goals} reviews={weekReviews} week={week} />
  </div>;
}
