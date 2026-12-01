"use client";
import { useState } from "react";
import type { TradingAccount } from "@/lib/accounts";
import { accountEnvironment } from "@/lib/accounts";
import type { GoalDraft } from "@/lib/development-goals";
import { TARGET_KIND_LABELS } from "@/lib/development-progress";
import { GOAL_LIMITS, GOAL_TARGET_KINDS, type GoalTarget, type GoalTargetKind } from "@/lib/goals";
import type { Playbook } from "@/lib/playbooks";

const newTarget = (kind: GoalTargetKind): GoalTarget => (kind === "custom" ? { kind, target: 1, label: "" } : { kind, target: 10 });

/** Title, description, countable targets and Playbook / Practice-campaign links of one goal. */
export function GoalEditor({ initial, accounts, playbooks, saveLabel, onSave, onCancel }: {
  initial: GoalDraft; accounts: readonly TradingAccount[]; playbooks: readonly Playbook[]; saveLabel: string;
  onSave: (draft: GoalDraft) => void; onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const setTarget = (index: number, patch: Partial<GoalTarget>) => setDraft({ ...draft, targets: draft.targets.map((t, i) => (i === index ? { ...t, ...patch } : t)) });
  const toggleLink = (type: "playbooks", id: string) => {
    const has = draft.links.some((link) => link.type === type && link.id === id);
    setDraft({ ...draft, links: has ? draft.links.filter((link) => !(link.type === type && link.id === id)) : [...draft.links, { type, id }] });
  };
  // Practice targets list Practice accounts only, by classification (environment), not an ad hoc filter.
  const practiceAccounts = accounts.filter((account) => !account.archived && accountEnvironment(account) === "practice");
  const valid = draft.title.trim().length > 0 && draft.targets.every((t) => t.target >= 1 && (t.kind !== "custom" || (t.label ?? "").trim()));
  return <form className="dev-editor" onSubmit={(event) => { event.preventDefault(); if (valid) onSave({ ...draft, targets: draft.targets.map((t) => (t.label !== undefined ? { ...t, label: t.label.trim() } : t)) }); }}>
    <label className="field"><span>Title</span>
      <input value={draft.title} maxLength={GOAL_LIMITS.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="What are you working to get better at?" /></label>
    <label className="field"><span>Description <i>(optional)</i></span>
      <textarea rows={2} value={draft.description} maxLength={GOAL_LIMITS.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
    <div className="dev-targets">
      <span className="dev-label">Targets</span>
      {draft.targets.map((target, index) => <div className="dev-target-row" key={index}>
        <span className="dev-target-kind">{TARGET_KIND_LABELS[target.kind]}</span>
        <input aria-label="Target count" type="number" min={1} step={1} value={target.target} onChange={(event) => setTarget(index, { target: Math.max(1, Math.floor(Number(event.target.value)) || 1) })} />
        {target.kind === "custom" && <input aria-label="Label" placeholder="Label" value={target.label ?? ""} maxLength={GOAL_LIMITS.label} onChange={(event) => setTarget(index, { label: event.target.value })} />}
        {(target.kind === "practice_reps" || target.kind === "playbook_trades") && <select aria-label="Account" value={target.account_id ?? ""} onChange={(event) => setTarget(index, { account_id: event.target.value || null })}>
          <option value="">{target.kind === "practice_reps" ? "All Practice accounts" : "Any account"}</option>
          {(target.kind === "practice_reps" ? practiceAccounts : accounts.filter((a) => !a.archived)).map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
        </select>}
        {target.kind === "playbook_trades" && <select aria-label="Playbook" value={target.playbook_id ?? ""} onChange={(event) => setTarget(index, { playbook_id: event.target.value || null })}>
          <option value="">Choose a Playbook</option>
          {playbooks.filter((p) => !p.archived).map((playbook) => <option key={playbook.id} value={playbook.id}>{playbook.name}</option>)}
        </select>}
        <button type="button" className="btn-ghost dev-small" onClick={() => setDraft({ ...draft, targets: draft.targets.filter((_, i) => i !== index) })} aria-label="Remove target">Remove</button>
      </div>)}
      {draft.targets.length < GOAL_LIMITS.targets && <div className="dev-add-row">
        {GOAL_TARGET_KINDS.map((kind) => <button type="button" key={kind} className="btn-secondary dev-small" onClick={() => setDraft({ ...draft, targets: [...draft.targets, newTarget(kind)] })}>+ {TARGET_KIND_LABELS[kind]}</button>)}
      </div>}
    </div>
    {playbooks.some((p) => !p.archived) && <div className="dev-targets">
      <span className="dev-label">Playbooks this serves</span>
      <div className="dev-add-row">{playbooks.filter((p) => !p.archived).map((playbook) => {
        const on = draft.links.some((link) => link.type === "playbooks" && link.id === playbook.id);
        return <button type="button" key={playbook.id} aria-pressed={on} className={`btn-secondary dev-small${on ? " is-on" : ""}`} onClick={() => toggleLink("playbooks", playbook.id)}>{playbook.name}</button>;
      })}</div>
    </div>}
    <div className="dev-actions">
      <button type="submit" className="btn-primary" disabled={!valid}>{saveLabel}</button>
      <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
