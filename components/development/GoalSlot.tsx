"use client";
import { useState, type ReactNode } from "react";
import type { TradingAccount } from "@/lib/accounts";
import { emptyDraft, newGoal, type GoalDraft } from "@/lib/development-goals";
import type { ProgressData } from "@/lib/development-progress";
import type { Goal, GoalHorizon } from "@/lib/goals";
import { saveGoal } from "@/lib/goals-store";
import type { Playbook } from "@/lib/playbooks";
import { showToast } from "@/lib/toast";
import { GoalCard } from "./GoalCard";
import { GoalEditor } from "./GoalEditor";

/** The goal of one horizon and period when it exists; otherwise a prompt that opens the editor to create it. */
export function GoalSlot({ goal, horizon, period, parentGoalId, heading, emptyText, initial, data, accounts, playbooks, children }: {
  goal: Goal | undefined; horizon: GoalHorizon; period: string; parentGoalId: string | null; heading: string; emptyText: string;
  initial?: GoalDraft; data: ProgressData; accounts: readonly TradingAccount[]; playbooks: readonly Playbook[]; children?: ReactNode;
}) {
  const [creating, setCreating] = useState(false);
  if (goal) return <GoalCard goal={goal} data={data} accounts={accounts} playbooks={playbooks} heading={heading}>{children}</GoalCard>;
  return <section className="card card-pad dev-goal" aria-label={heading} data-guide={horizon === "month" ? "dev-month-goal" : "dev-week-goal"}>
    <div className="card-head"><h3>{heading}</h3></div>
    {creating
      ? <GoalEditor initial={initial ?? emptyDraft()} accounts={accounts} playbooks={playbooks} saveLabel="Set it" onCancel={() => setCreating(false)}
        onSave={async (draft) => {
          const saved = await saveGoal(newGoal(horizon, period, draft, parentGoalId));
          if (saved) setCreating(false);
          else showToast("Could not save that goal.");
        }} />
      : <><p className="dev-muted">{emptyText}</p>
        <div className="dev-actions"><button className="btn-primary" onClick={() => setCreating(true)}>{initial ? "Start from last week" : "Set it"}</button></div></>}
  </section>;
}
