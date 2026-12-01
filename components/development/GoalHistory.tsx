"use client";
import Link from "next/link";
import { useMemo } from "react";
import { goalCompletion, goalProgress, type ProgressData } from "@/lib/development-progress";
import type { Goal } from "@/lib/goals";

/** Past months and weeks with their status and final computed progress. */
export function GoalHistory({ goals, currentMonth, currentWeek, data }: { goals: readonly Goal[]; currentMonth: string; currentWeek: string; data: ProgressData }) {
  const past = useMemo(() => goals.filter((goal) => !goal.archived && goal.period !== (goal.horizon === "month" ? currentMonth : currentWeek))
    .sort((a, b) => b.period.localeCompare(a.period) || a.horizon.localeCompare(b.horizon)), [goals, currentMonth, currentWeek]);
  if (past.length === 0) return <p className="dev-muted">Past months and weeks will collect here.</p>;
  return <ul className="dev-history">{past.map((goal) => {
    const progress = goalProgress(goal, data);
    const met = progress.filter((p) => !p.manual && p.met).length;
    const counted = progress.filter((p) => !p.manual).length;
    const share = goalCompletion(progress);
    return <li key={goal.id} className="card card-pad">
      <div className="card-head"><h3>{goal.horizon === "month" ? "Month" : "Week"} {goal.period}</h3><span className={`dev-status is-${goal.status}`}>{goal.status}</span></div>
      <p className="dev-title-sm">{goal.title}</p>
      <p className="dev-muted num">{counted === 0 ? "No countable targets" : `${met} of ${counted} targets met${share === null ? "" : ` (${Math.round(share * 100)}%)`}`}</p>
      {goal.horizon === "week" && <Link href={`/development/week/${goal.period}`}>Open that week</Link>}
    </li>;
  })}</ul>;
}
