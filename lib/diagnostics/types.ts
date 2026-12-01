// Frozen contract for the AI Verification Surface (`/api/v1/diagnostics`, `/dev`). Pure types: no React, no I/O.
// A diagnostic is read-only and never contains secrets, tokens, or another user's rows.

export type DiagnosticStatus = "pass" | "fail" | "warn" | "unavailable";

export interface DiagnosticCheck {
  /** Stable machine id, e.g. "scope.read-vs-write-target". Never renamed once shipped. */
  id: string;
  title: string;
  status: DiagnosticStatus;
  /** One plain sentence: what was checked and the result. */
  detail: string;
  /** Small scalar facts that back the result (counts, ids of offending records, never record bodies). */
  evidence?: Record<string, string | number | boolean | null>;
}

export interface DiagnosticsSnapshot {
  generated_at: string;
  /** Build identifier when known (e.g. VERCEL_GIT_COMMIT_SHA), else null. */
  build: string | null;
  /** The journal owner this snapshot was computed for. */
  owner_user_id: string;
  summary: Record<DiagnosticStatus, number>;
  /** Record counts per collection for this owner. */
  counts: Record<string, number>;
  checks: DiagnosticCheck[];
}
