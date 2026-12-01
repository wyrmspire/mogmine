"use client";
import Link from "next/link";
import { useState } from "react";
import { changeGoal, goalsFor, newGoal, nextWeekDraft } from "@/lib/development-goals";
import { saveGoal } from "@/lib/goals-store";
import { GOAL_LIMITS, type Goal } from "@/lib/goals";
import { shiftWeekId } from "@/lib/development-progress";
import { showToast } from "@/lib/toast";

/** Notes on the week and next week's focus. Saved into the week goal's `review`; can create next week's focus goal. */
export function WeekNotes({ goal, goals, week }: { goal: Goal | undefined; goals: readonly Goal[]; week: string }) {
  const [wentWell, setWentWell] = useState(goal?.review?.went_well ?? "");
  const [toImprove, setToImprove] = useState(goal?.review?.to_improve ?? "");
  const [nextFocus, setNextFocus] = useState(goal?.review?.next_focus ?? "");
  const nextWeek = shiftWeekId(week, 1);
  const existing = goalsFor(goals, "week", nextWeek)[0];
  if (!goal) return <section className="card card-pad dev-notes"><div className="card-head"><h3>Review notes</h3></div>
    <p className="dev-muted">Set this week&apos;s focus first. Your notes save onto it.</p></section>;
  const dirty = wentWell !== (goal.review?.went_well ?? "") || toImprove !== (goal.review?.to_improve ?? "") || nextFocus !== (goal.review?.next_focus ?? "");
  const save = async () => {
    const saved = await saveGoal(changeGoal(goal, { review: { saved_at: new Date().toISOString(), went_well: wentWell.trim(), to_improve: toImprove.trim(), next_focus: nextFocus.trim() } }));
    showToast(saved ? "Weekly review saved." : "Could not save the review.");
  };
  const createNext = async () => {
    const next = nextWeekDraft(goal, nextFocus);
    const saved = await saveGoal(newGoal("week", next.period, next.draft, next.parentGoalId));
    showToast(saved ? `Focus set for ${next.period}.` : "Could not create next week's focus.");
  };
  return <section className="card card-pad dev-notes" aria-label="Review notes">
    <div className="card-head"><h3>Review notes</h3>{goal.review && <span>Saved {new Date(goal.review.saved_at).toLocaleString()}</span>}</div>
    <label className="field"><span>What went well</span><textarea rows={3} value={wentWell} maxLength={GOAL_LIMITS.reviewText} onChange={(e) => setWentWell(e.target.value)} /></label>
    <label className="field"><span>What to improve</span><textarea rows={3} value={toImprove} maxLength={GOAL_LIMITS.reviewText} onChange={(e) => setToImprove(e.target.value)} /></label>
    <label className="field"><span>Next week: focus and plan</span><textarea rows={3} value={nextFocus} maxLength={GOAL_LIMITS.reviewText} onChange={(e) => setNextFocus(e.target.value)} /></label>
    <div className="dev-actions">
      <button className="btn-primary" onClick={() => void save()} disabled={!dirty}>{dirty ? "Save review" : "Saved"}</button>
      {existing
        ? <Link className="btn-secondary" href={`/development/week/${nextWeek}`}>Go to {nextWeek}</Link>
        : <button className="btn-secondary" onClick={() => void createNext()}>Create {nextWeek} focus</button>}
    </div>
  </section>;
}
