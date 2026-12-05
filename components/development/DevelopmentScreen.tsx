"use client";
import Link from "next/link";
import { useMemo } from "react";
import { goalsFor } from "@/lib/development-goals";
import { currentMonthId, currentWeekId } from "@/lib/development-progress";
import { GoalHistory } from "./GoalHistory";
import { GoalSlot } from "./GoalSlot";
import { useDevelopmentData } from "./useDevelopmentData";

export function DevelopmentScreen() {
  const { hydrated, goals, goalsSaved, data, playbooks, accounts } = useDevelopmentData();
  const month = currentMonthId();
  const week = currentWeekId();
  const monthGoal = useMemo(() => goalsFor(goals, "month", month)[0], [goals, month]);
  const weekGoal = useMemo(() => goalsFor(goals, "week", week)[0], [goals, week]);
  if (!hydrated) return <div className="screen dev-screen" aria-busy="true"><p className="dev-muted">Loading Development…</p></div>;
  return <div className="screen dev-screen">
    <div className="page-head"><div><span className="eyebrow">Development</span><h1>What you are working on</h1></div></div>
    {!goalsSaved && <p className="dev-warning" role="alert">Goals could not be saved on this device. Free storage or export a backup.</p>}
    <GoalSlot goal={monthGoal} horizon="month" period={month} parentGoalId={null} heading={`This month · ${month}`}
      emptyText="Set one objective for the month. Progress comes from what you actually do." data={data} accounts={accounts} playbooks={playbooks} />
    <GoalSlot goal={weekGoal} horizon="week" period={week} parentGoalId={monthGoal?.id ?? null} heading={`This week · ${week}`}
      emptyText={monthGoal ? "Pick this week's focus. It serves the month's objective." : "Pick this week's focus."} data={data} accounts={accounts} playbooks={playbooks}>
      {weekGoal?.review && <p className="dev-muted">Weekly review saved. Next focus: {weekGoal.review.next_focus || "not set"}.</p>}
    </GoalSlot>
    <div className="dev-enter card card-pad" data-guide="dev-weekly-review">
      <div><h3>Weekly review</h3><p className="dev-muted">Sit down with the whole week: every day side by side, then decide next week.</p></div>
      <Link className="btn-primary" href={`/development/week/${week}`}>Enter this week</Link>
    </div>
    <h2 className="dev-section" data-guide="dev-history">History</h2>
    <GoalHistory goals={goals} currentMonth={month} currentWeek={week} data={data} />
  </div>;
}
