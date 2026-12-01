"use client";
import Link from "next/link";
import { useEffect } from "react";
import { currentWeekId } from "@/lib/development-progress";
import { goalsFor } from "@/lib/development-goals";
import { hydrateGoals, useGoalsStore } from "@/lib/goals-store";

/** Read-only line for the plan editor: this week's active focus and a link to the weekly review. Silent when none is set. */
export function WeekFocusBanner() {
  useEffect(() => { hydrateGoals(); }, []);
  const { items } = useGoalsStore();
  const focus = goalsFor(items, "week", currentWeekId()).find((goal) => goal.status === "active");
  if (!focus) return null;
  return <p className="dev-muted" data-testid="week-focus-banner">
    Week focus: <strong>{focus.title}</strong> · <Link href="/development/week">Weekly review</Link>
  </p>;
}
