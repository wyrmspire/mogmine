// Scenario inbox, route side (docs/44/45): pure view model for the imported
// scenarios awaiting judgment. Identity + revision state only — this module
// has no blind body and no outcome to leak. The agent API list
// (lib/scenario/server-gate.ts listScenarios) is the server twin; the route
// reads the same columns under the signed-in owner's RLS because server-gate
// pulls node:crypto through persistence.ts and cannot ship to the browser.

export interface ScenarioInboxItem {
  id: string; decisionId: string; policyVersion: string;
  blindSha256: string; currentRevision: number;
  awaitingJudgment: boolean; createdAt: string | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Map mogmine_scenarios rows to inbox items, or null if any row is malformed
 *  (fail closed: a tampered row hides the list rather than rendering). */
export function rowsToInboxItems(data: unknown): ScenarioInboxItem[] | null {
  if (!Array.isArray(data)) return null;
  const items: ScenarioInboxItem[] = [];
  for (const row of data) {
    if (!isRecord(row) || typeof row.id !== "string" || typeof row.decision_id !== "string"
      || typeof row.policy_version !== "string" || typeof row.blind_sha256 !== "string") return null;
    const currentRevision = typeof row.current_revision === "number" ? row.current_revision : 0;
    items.push({
      id: row.id, decisionId: row.decision_id, policyVersion: row.policy_version,
      blindSha256: row.blind_sha256, currentRevision,
      awaitingJudgment: currentRevision === 0,
      createdAt: typeof row.created_at === "string" ? row.created_at : null,
    });
  }
  return items;
}

export interface InboxGroup { label: string; items: ScenarioInboxItem[] }

/** Docs/45 inbox grouping, first slice: what needs your call first, then
 *  what already has an answer (corrections ride as later revisions). */
export function groupInbox(items: ScenarioInboxItem[]): InboxGroup[] {
  const awaiting = items.filter((i) => i.awaitingJudgment);
  const answered = items.filter((i) => !i.awaitingJudgment);
  const groups: InboxGroup[] = [];
  if (awaiting.length) groups.push({ label: "Needs your call", items: awaiting });
  if (answered.length) groups.push({ label: "Answered", items: answered });
  return groups;
}

/** Plain revision wording: revision 1 is the answer, later ones corrections. */
export function revisionLabel(item: ScenarioInboxItem): string {
  if (item.currentRevision === 0) return "awaiting judgment";
  if (item.currentRevision === 1) return "answered";
  const n = item.currentRevision - 1;
  return `answered · ${n} correction${n === 1 ? "" : "s"}`;
}
