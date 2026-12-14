// Research ideas beside the record (docs/44): an agent's after-page note
// appends as a `note` revision — the kind docs/43 already allows — pinned
// to the gate answer and the sealed outcome it was drawn from, exactly
// like Chris's review, so a research idea can never float free of the
// answer/seal pair it comments on, and never lands before a durable
// response exists (callers gate on the same answer_required rule reveal
// uses). The author is required and travels in the payload: a research
// idea is attributed words, never Chris's. A second note by the same
// author corrects the first; another author's note is its own entry.
// Pure and client-safe, same rule as review-submit.ts; one builder serves
// CLI and API so hashes agree across modes.

export interface NoteDraft {
  author?: string;
  note?: string;
  /** The response revision that opened the reveal gate. */
  responseRevision: number;
  /** SHA pin of the sealed reveal the idea was drawn from. */
  revealSha256: string;
  correctsRevision?: number;
}

export type NotePayloadResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; error: string };

/** Validate a draft into the stored payload. An unattributed or empty
 *  research idea teaches nothing and risks reading as Chris's words, so
 *  it is refused rather than stored. */
export function buildNotePayload(draft: NoteDraft): NotePayloadResult {
  const fail = (error: string): NotePayloadResult => ({ ok: false, error });
  const author = draft.author?.trim() ? draft.author.trim() : undefined;
  if (author === undefined) return fail("A research idea has to name its author.");
  if (author.length > 80) return fail("The author name is too long (80 characters at most).");
  const note = draft.note?.trim() ? draft.note : undefined;
  if (note === undefined) return fail("A research idea has to say something.");
  if (note.length > 4000) return fail("The note is too long (4,000 characters at most).");
  if (!Number.isInteger(draft.responseRevision) || draft.responseRevision < 1) {
    return fail("A research idea has to name the answer that opened the reveal.");
  }
  if (!/^[0-9a-f]{64}$/.test(draft.revealSha256)) {
    return fail("A research idea has to pin the sealed outcome it was drawn from.");
  }
  if (draft.correctsRevision !== undefined
    && (!Number.isInteger(draft.correctsRevision) || draft.correctsRevision < 1)) {
    return fail("A correction has to name the note revision it corrects.");
  }
  const payload: Record<string, unknown> = {
    author,
    response_revision: draft.responseRevision,
    reveal_sha256: draft.revealSha256,
    note,
  };
  if (draft.correctsRevision !== undefined) payload.corrects_revision = draft.correctsRevision;
  return { ok: true, payload };
}
