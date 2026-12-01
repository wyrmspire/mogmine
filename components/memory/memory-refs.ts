import type { RecordRef } from "@/lib/record-ref";

/** Where a piece of evidence lives in the app. Types without a screen of their own go to the nearest list. */
export function recordRefHref(ref: RecordRef): string {
  const id = encodeURIComponent(ref.id);
  switch (ref.type) {
    case "trades": return `/trades/${id}`;
    case "playbooks": return "/playbooks";
    case "practice_sessions": return "/practice";
    case "lab_projects": return "/strategy-lab";
    case "daily_reviews": return "/review";
    case "journal_entries": case "plans": case "calls": return "/journal";
    case "goals": case "memories": return "/memory";
  }
}

export const recordRefLabel = (ref: RecordRef): string => `${ref.type.replaceAll("_", " ")} · ${ref.id.slice(0, 8)}`;
