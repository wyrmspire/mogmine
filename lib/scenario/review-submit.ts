// Review-after-reveal, route side (docs/44): the learning half of the
// loop. Once the seal is open, what Chris makes of it appends as a
// `review` revision through the same docs/43 RPC the answer used —
// never an edit, and a second review is a correction naming the first.
// The payload pins itself to the answer that opened the gate
// (response_revision) and to the exact sealed object that was shown
// (reveal_sha256), so a later reader can tell which outcome the lesson
// was drawn from even after corrections pile up. Pure and client-safe,
// same rule as answer-submit.ts; receipt parsing and error words are
// shared from there rather than twinned.
import { appendErrorMessage } from "./answer-submit.ts";

export const REVIEW_VERDICTS = ["take-again", "pass-next-time", "cant-tell"] as const;
export type ReviewVerdict = (typeof REVIEW_VERDICTS)[number];

export interface ReviewDraft {
  note?: string;
  verdict?: ReviewVerdict;
  /** The response revision that opened the reveal gate. */
  responseRevision: number;
  /** SHA pin of the sealed reveal that was actually shown. */
  revealSha256: string;
  correctsRevision?: number;
}

export type ReviewPayloadResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; error: string };

/** Validate a draft into the stored payload. A review with no words and
 *  no verdict teaches nothing, so it is refused rather than stored. */
export function buildReviewPayload(draft: ReviewDraft): ReviewPayloadResult {
  const fail = (error: string): ReviewPayloadResult => ({ ok: false, error });
  const note = draft.note?.trim() ? draft.note : undefined;
  if (note !== undefined && note.length > 4000) return fail("The note is too long (4,000 characters at most).");
  if (draft.verdict !== undefined
    && !(REVIEW_VERDICTS as readonly string[]).includes(draft.verdict)) {
    return fail("Pick take it again, pass next time, or can't tell.");
  }
  if (note === undefined && draft.verdict === undefined) {
    return fail("Say what you learned, or at least whether you'd take it again.");
  }
  if (!Number.isInteger(draft.responseRevision) || draft.responseRevision < 1) {
    return fail("A review has to name the answer that opened the reveal.");
  }
  if (!/^[0-9a-f]{64}$/.test(draft.revealSha256)) {
    return fail("A review has to pin the sealed outcome it was drawn from.");
  }
  if (draft.correctsRevision !== undefined
    && (!Number.isInteger(draft.correctsRevision) || draft.correctsRevision < 1)) {
    return fail("A correction has to name the review revision it corrects.");
  }
  const payload: Record<string, unknown> = {
    response_revision: draft.responseRevision,
    reveal_sha256: draft.revealSha256,
  };
  if (note !== undefined) payload.note = note;
  if (draft.verdict !== undefined) payload.verdict = draft.verdict;
  if (draft.correctsRevision !== undefined) payload.corrects_revision = draft.correctsRevision;
  return { ok: true, payload };
}

/** Args for mogmine_scenario_append_revision (docs/43 RPC), review kind. */
export function appendReviewArgs(
  scenarioId: string, expectedRevision: number, requestId: string,
  payload: Record<string, unknown>, payloadSha256: string,
): Record<string, unknown> {
  return {
    p_scenario_id: scenarioId,
    p_expected_revision: expectedRevision,
    p_request_id: requestId,
    p_kind: "review",
    p_payload: payload,
    p_payload_sha256: payloadSha256,
  };
}

/** Last review revision in a revision list (the one a correction names),
 *  or null when no review exists yet. Malformed rows fail closed: undefined. */
export function lastReviewRevision(rows: unknown): number | null | undefined {
  if (!Array.isArray(rows)) return undefined;
  let last: number | null = null;
  for (const row of rows) {
    if (typeof row !== "object" || row === null) return undefined;
    const r = row as Record<string, unknown>;
    if (!Number.isInteger(r.revision) || typeof r.kind !== "string") return undefined;
    if (r.kind === "review") last = Math.max(last ?? 0, r.revision as number);
  }
  return last;
}

/** Head revision from the same list, so the append's optimistic lock is
 *  read fresh at save time (a correction above may have moved it since
 *  the card opened). Malformed rows fail closed: undefined. */
export function headRevision(rows: unknown): number | undefined {
  if (!Array.isArray(rows)) return undefined;
  let head = 0;
  for (const row of rows) {
    if (typeof row !== "object" || row === null) return undefined;
    const r = row as Record<string, unknown>;
    if (!Number.isInteger(r.revision) || (r.revision as number) < 1) return undefined;
    head = Math.max(head, r.revision as number);
  }
  return head;
}

/** Plain-words mapping for the same RPC's errors, in review terms. */
export function reviewErrorMessage(error: { code?: string; message?: string } | null): string {
  if (error?.code === "42501" && error.message?.includes("reveal_required")) {
    return "That review couldn't be saved — no recorded reveal matches the answer and seal it names. Reveal what happened first, then save the review.";
  }
  if (error?.code === "22023" && error.message?.includes("reveal_sha256")) {
    return "That review couldn't be saved — it doesn't pin the sealed outcome that was shown. Reopen the card and try again.";
  }
  return appendErrorMessage(error)
    .replace("That answer couldn't be saved", "That review couldn't be saved")
    .replace("then answer against the newer revision", "then save your review against the newer revision")
    .replace("That card isn't yours to answer", "That card isn't yours to review")
    .replace("The stored answer was refused as malformed — check the action and prices.",
      "The stored review was refused as malformed.")
    .replace("so answers can't be saved here yet", "so reviews can't be saved here yet");
}
