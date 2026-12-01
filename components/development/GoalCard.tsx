"use client";
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import type { TradingAccount } from "@/lib/accounts";
import { changeGoal, draftOf } from "@/lib/development-goals";
import { goalProgress, type ProgressData, type TargetProgress } from "@/lib/development-progress";
import type { Goal } from "@/lib/goals";
import type { Playbook } from "@/lib/playbooks";
import { saveGoal } from "@/lib/goals-store";
import { showToast } from "@/lib/toast";
import { GoalEditor } from "./GoalEditor";

export function ProgressBars({ progress }: { progress: readonly TargetProgress[] }) {
  if (progress.length === 0) return <p className="dev-muted">No targets yet. Add one to see progress.</p>;
  return <ul className="dev-progress">{progress.map((item, index) => <li key={index}>
    <div className="dev-progress-head">
      <span>{item.label}</span>
      <span className="num">{item.manual ? "Manual" : `${item.count} / ${item.goal}`}{item.met && " ✓"}</span>
    </div>
    {item.practice_count !== undefined && <p className="dev-muted">Trading only. Practice: {item.practice_count} (not counted).</p>}
    {!item.manual && <div className="dev-bar" role="progressbar" aria-label={item.label} aria-valuemin={0} aria-valuemax={item.goal} aria-valuenow={item.count ?? 0}>
      <i style={{ width: `${Math.round(item.fraction * 100)}%` }} /></div>}
  </li>)}</ul>;
}

const STATUS_LABEL = { active: "Active", done: "Done", dropped: "Dropped" } as const;

/** One goal with computed progress, edit, and done / dropped / reopen. `children` renders extra rows (links, review). */
export function GoalCard({ goal, data, accounts, playbooks, heading, children }: {
  goal: Goal; data: ProgressData; accounts: readonly TradingAccount[]; playbooks: readonly Playbook[]; heading: string; children?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const progress = useMemo(() => goalProgress(goal, data), [goal, data]);
  const update = async (next: Goal, message: string) => {
    const saved = await saveGoal(next);
    showToast(saved ? message : "Could not save that goal.");
  };
  const linked = goal.links.filter((link) => link.type === "playbooks");
  return <section className="card card-pad dev-goal" aria-label={heading}>
    <div className="card-head"><h3>{heading}</h3><span className={`dev-status is-${goal.status}`}>{STATUS_LABEL[goal.status]}</span></div>
    {editing
      ? <GoalEditor initial={draftOf(goal)} accounts={accounts} playbooks={playbooks} saveLabel="Save changes" onCancel={() => setEditing(false)}
        onSave={(draft) => { setEditing(false); void update(changeGoal(goal, draft), "Goal saved."); }} />
      : <>
        <h2 className="dev-title">{goal.title}</h2>
        {goal.description && <p className="dev-muted">{goal.description}</p>}
        <ProgressBars progress={progress} />
        {(linked.length > 0 || goal.links.length > 0) && <p className="dev-links">
          {linked.map((link) => <Link key={link.id} href="/playbooks">{playbooks.find((p) => p.id === link.id)?.name ?? "Playbook"}</Link>)}
          {progress.some((p) => p.kind === "practice_reps") && <Link href="/practice">Practice</Link>}
        </p>}
        {children}
        <div className="dev-actions">
          <button className="btn-secondary" onClick={() => setEditing(true)}>Edit</button>
          {goal.status === "active"
            ? <><button className="btn-secondary" onClick={() => void update(changeGoal(goal, { status: "done" }), "Marked done.")}>Mark done</button>
              <button className="btn-ghost" onClick={() => void update(changeGoal(goal, { status: "dropped" }), "Dropped.")}>Drop</button></>
            : <button className="btn-secondary" onClick={() => void update(changeGoal(goal, { status: "active" }), "Reopened.")}>Reopen</button>}
        </div>
      </>}
  </section>;
}
