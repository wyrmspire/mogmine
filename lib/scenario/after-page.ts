// The after-page, route side (docs/44): Chris's own record on a scenario —
// his call, every correction, and the review he wrote after the seal
// opened — folded from the append-only revision chain so reopening an
// answered card shows what he actually said, in order, beside the blind
// picture. Pure and client-safe, same rule as answer-submit.ts. Only
// `response` and `review` revisions are his words; `scenario`/`note`
// revisions are bookkeeping and stay off the page. A malformed row or a
// malformed response/review payload fails closed (null): the record hides
// rather than guessing at what he said. Nothing here reads the sealed
// reveal — outcome words arrive only through the gated reveal RPC.
import { ANSWER_ACTIONS } from "./answer-submit.ts";
import type { AnswerAction } from "./answer-submit.ts";
import { REVIEW_VERDICTS } from "./review-submit.ts";
import type { ReviewVerdict } from "./review-submit.ts";

export interface RecordEntry {
  revision: number;
  kind: "response" | "review";
  /** Plain headline: "Long", "Correction — wait", "Review — take it again". */
  headline: string;
  /** Geometry / pin lines under the headline; absent facts stay absent. */
  lines: string[];
  note: string | null;
  createdAt: string | null;
}

export interface ScenarioRecord {
  entries: RecordEntry[];
  /** Latest response action, or null before any answer. */
  latestCall: AnswerAction | null;
  /** Latest review verdict, or null before any review names one. */
  latestVerdict: ReviewVerdict | null;
}

const ACTION_LABEL: Record<AnswerAction, string> = {
  long: "Long", short: "Short", wait: "Wait",
  "no-trade": "No trade", discuss: "Discuss",
};
const VERDICT_LABEL: Record<ReviewVerdict, string> = {
  "take-again": "take it again",
  "pass-next-time": "pass next time",
  "cant-tell": "can't tell",
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isPrice = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;
const isRevision = (v: unknown): v is number =>
  Number.isInteger(v) && (v as number) >= 1;
const noteOf = (p: Record<string, unknown>): string | null | undefined =>
  p.note === undefined ? null : typeof p.note === "string" ? p.note : undefined;

function responseEntry(revision: number, p: Record<string, unknown>,
  createdAt: string | null, seenResponse: boolean): RecordEntry | null {
  if (!(ANSWER_ACTIONS as readonly string[]).includes(p.action as string)) return null;
  const action = p.action as AnswerAction;
  const note = noteOf(p);
  if (note === undefined) return null;
  if (p.corrects_revision !== undefined && !isRevision(p.corrects_revision)) return null;
  const lines: string[] = [];
  if (p.geometry !== undefined) {
    if (!isRecord(p.geometry)) return null;
    const { entry, stop, target } = p.geometry;
    if (!isPrice(entry) || !isPrice(stop) || !isPrice(target)) return null;
    const risk = Math.abs(entry - stop);
    const reward = Math.abs(target - entry);
    lines.push(`entry ${entry.toFixed(2)} · stop ${stop.toFixed(2)} · target ${target.toFixed(2)}`);
    lines.push(`risk ${risk.toFixed(2)} pts · reward ${reward.toFixed(2)} pts`
      + (risk > 0 ? ` · ${(reward / risk).toFixed(1)}R` : ""));
  }
  const correction = seenResponse || p.corrects_revision !== undefined;
  if (p.corrects_revision !== undefined) {
    lines.push(`corrects revision ${p.corrects_revision} — the original stays on record`);
  }
  return {
    revision, kind: "response",
    headline: correction ? `Correction — ${ACTION_LABEL[action].toLowerCase()}` : ACTION_LABEL[action],
    lines, note, createdAt,
  };
}

function reviewEntry(revision: number, p: Record<string, unknown>,
  createdAt: string | null): RecordEntry | null {
  if (!isRevision(p.response_revision)) return null;
  if (typeof p.reveal_sha256 !== "string" || !/^[0-9a-f]{64}$/.test(p.reveal_sha256)) return null;
  if (p.verdict !== undefined
    && !(REVIEW_VERDICTS as readonly string[]).includes(p.verdict as string)) return null;
  if (p.corrects_revision !== undefined && !isRevision(p.corrects_revision)) return null;
  const note = noteOf(p);
  if (note === undefined) return null;
  const verdict = p.verdict as ReviewVerdict | undefined;
  const lines = [`drawn from the answer at revision ${p.response_revision} and the seal it opened`];
  if (p.corrects_revision !== undefined) {
    lines.push(`corrects the review at revision ${p.corrects_revision}`);
  }
  return {
    revision, kind: "review",
    headline: verdict ? `Review — ${VERDICT_LABEL[verdict]}` : "Review",
    lines, note, createdAt,
  };
}

/** Fold revision rows (revision, kind, payload, created_at) into the
 *  after-page record, oldest first. Null when any row can't be trusted. */
export function rowsToRecord(data: unknown): ScenarioRecord | null {
  if (!Array.isArray(data)) return null;
  const rows = [...data].sort((a, b) =>
    (isRecord(a) && isRevision(a.revision) ? a.revision : 0)
    - (isRecord(b) && isRevision(b.revision) ? b.revision : 0));
  const entries: RecordEntry[] = [];
  let latestCall: AnswerAction | null = null;
  let latestVerdict: ReviewVerdict | null = null;
  let seenResponse = false;
  for (const row of rows) {
    if (!isRecord(row) || !isRevision(row.revision)
      || typeof row.kind !== "string" || !isRecord(row.payload)) return null;
    const createdAt = typeof row.created_at === "string" ? row.created_at : null;
    if (row.kind === "response") {
      const entry = responseEntry(row.revision, row.payload, createdAt, seenResponse);
      if (!entry) return null;
      entries.push(entry);
      seenResponse = true;
      latestCall = row.payload.action as AnswerAction;
    } else if (row.kind === "review") {
      const entry = reviewEntry(row.revision, row.payload, createdAt);
      if (!entry) return null;
      entries.push(entry);
      if (row.payload.verdict !== undefined) {
        latestVerdict = row.payload.verdict as ReviewVerdict;
      }
    } else if (row.kind !== "scenario" && row.kind !== "note") {
      return null;
    }
  }
  return { entries, latestCall, latestVerdict };
}
