"use client";

import { INTENTION_KEYS, INTENTION_LABELS, PLAN_LIMITS, type PlanIntentions } from "@/lib/plans";

/** Optional structured intentions, collapsed by default (RM-P7). Nothing here is required. */
export function PlanIntentionsEditor({ value, onChange }: { value: PlanIntentions; onChange: (next: PlanIntentions) => void }) {
  const filled = INTENTION_KEYS.filter((k) => value[k]?.trim()).length;
  return (
    <details className="chip-group">
      <summary><h4 style={{ display: "inline" }}>Intentions{filled ? ` (${filled})` : " (optional)"}</h4></summary>
      {INTENTION_KEYS.map((key) => (
        <label key={key} className="field" style={{ marginTop: 8 }}>
          <span>{INTENTION_LABELS[key]}</span>
          <textarea
            className="note-input"
            rows={2}
            maxLength={PLAN_LIMITS.intention}
            value={value[key] ?? ""}
            onChange={(e) => onChange({ ...value, [key]: e.target.value })}
          />
        </label>
      ))}
    </details>
  );
}
