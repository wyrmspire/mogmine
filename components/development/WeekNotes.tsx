"use client";
import Link from "next/link";
import { useState } from "react";
import { goalsFor, newGoal, nextWeekDraft } from "@/lib/development-goals";
import { saveGoal } from "@/lib/goals-store";
import { shiftWeekId } from "@/lib/development-progress";
import type { Goal } from "@/lib/goals";
import { saveWeekReview } from "@/lib/week-reviews-store";
import { WEEK_REVIEW_LIMITS, buildWeekReview, initialWeekTexts, reviewForWeek, type WeekReview, type WeekReviewTexts } from "@/lib/week-reviews";
import { DEFAULT_OWNER_USER_ID } from "@/lib/trades";
import { showToast } from "@/lib/toast";

const FIELDS: { key: keyof WeekReviewTexts; label: string; rows: number; max: number }[] = [
  { key: "went_well", label: "What went well", rows: 3, max: WEEK_REVIEW_LIMITS.text },
  { key: "to_improve", label: "What to improve", rows: 3, max: WEEK_REVIEW_LIMITS.text },
  { key: "next_focus", label: "Next week: focus and plan", rows: 3, max: WEEK_REVIEW_LIMITS.text },
  { key: "notes", label: "Other notes", rows: 4, max: WEEK_REVIEW_LIMITS.notes },
];

/**
 * Notes on the week. Saved as the week's own `week_reviews` record, so they save with or without a week focus.
 * A review written before W13 lives on the week goal (`goal.review`); it shows here until a record exists.
 */
export function WeekNotes({ goal, goals, reviews, week }: { goal: Goal | undefined; goals: readonly Goal[]; reviews: readonly WeekReview[]; week: string }) {
  const saved = reviewForWeek(reviews, week);
  const initial = initialWeekTexts(saved, goal);
  const [texts, setTexts] = useState<WeekReviewTexts>(initial);
  const nextWeek = shiftWeekId(week, 1);
  const existing = goalsFor(goals, "week", nextWeek)[0];
  const dirty = FIELDS.some(({ key }) => texts[key] !== initial[key]);
  const legacyOnly = !saved && !!goal?.review;
  const save = async () => {
    const stored = await saveWeekReview(buildWeekReview(week, texts, saved, goal, saved?.user_id ?? DEFAULT_OWNER_USER_ID));
    showToast(stored ? "Weekly review saved." : "Could not save the review.");
  };
  const createNext = async () => {
    if (!goal) return;
    const next = nextWeekDraft(goal, texts.next_focus);
    const stored = await saveGoal(newGoal("week", next.period, next.draft, next.parentGoalId));
    showToast(stored ? `Focus set for ${next.period}.` : "Could not create next week's focus.");
  };
  const savedAt = saved?.updated_at ?? goal?.review?.saved_at;
  return <section className="card card-pad dev-notes" aria-label="Review notes" data-guide="week-notes">
    <div className="card-head"><h3>Review notes</h3>{savedAt && <span>{legacyOnly ? "Earlier notes, saved " : "Saved "}{new Date(savedAt).toLocaleString()}</span>}</div>
    {!goal && <p className="dev-muted">No focus was set for this week. Your notes still save on their own.</p>}
    {FIELDS.map(({ key, label, rows, max }) => <label className="field" key={key}><span>{label}</span>
      <textarea rows={rows} value={texts[key]} maxLength={max} onChange={(e) => setTexts({ ...texts, [key]: e.target.value })} /></label>)}
    <div className="dev-actions">
      <button className="btn-primary" onClick={() => void save()} disabled={!dirty && !legacyOnly}>{dirty ? "Save review" : legacyOnly ? "Save to this week" : "Saved"}</button>
      {goal && (existing
        ? <Link className="btn-secondary" href={`/development/week/${nextWeek}`}>Go to {nextWeek}</Link>
        : <button className="btn-secondary" onClick={() => void createNext()}>Create {nextWeek} focus</button>)}
    </div>
  </section>;
}
