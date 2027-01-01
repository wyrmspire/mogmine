// EYE (docs/47): pure model for the judgment journal — vocabularies,
// submission/answer validation, and DB row builders. No SDK, no I/O:
// the browser screen, the agent API handler and the tests all share this
// one contract, so a shape that validates here is the shape everywhere.
// The fold from stored rows to rendered views lives in lib/eye/view.ts.

export const EYE_CATEGORIES = [
  "picture_verdict",
  "definition_pick",
  "look_and_feel",
  "trading_question",
  "software_change",
  "other",
] as const;
export type EyeCategory = (typeof EYE_CATEGORIES)[number];

export const EYE_CATEGORY_LABELS: Record<EyeCategory, string> = {
  picture_verdict: "Picture verdict",
  definition_pick: "Definition pick",
  look_and_feel: "Look & feel",
  trading_question: "Trading question",
  software_change: "Software change",
  other: "Other",
};

export const EYE_PRIORITIES = ["blocking", "normal", "whenever"] as const;
export type EyePriority = (typeof EYE_PRIORITIES)[number];

/** Queue order weight: blocking first, then normal, then whenever. */
export const EYE_PRIORITY_RANK: Record<EyePriority, number> = { blocking: 0, normal: 1, whenever: 2 };

export const EYE_PRIORITY_LABELS: Record<EyePriority, string> = {
  blocking: "Blocking — the fleet is parked on this",
  normal: "Normal",
  whenever: "Whenever",
};

export const EYE_ASSISTANCE = ["independent", "assisted", "unknown"] as const;
export type EyeAssistance = (typeof EYE_ASSISTANCE)[number];

export const EYE_REF_KINDS = ["pr", "commit", "version", "release", "other"] as const;
export type EyeRefKind = (typeof EYE_REF_KINDS)[number];

export interface EyeOption {
  id: string;
  label: string;
  detail?: string;
}

export interface EyeArtifactImage {
  /** Caption shown under the picture — which specimen this is. */
  label: string;
  /** Object path inside the docs/35 bucket (mogmine-plan-attachments), named by the
   *  attachment pipeline: `<userId>/<attachmentId>.png`. Never a URL: signed URLs
   *  live minutes, so the screen resolves a fresh one at view time. */
  storagePath: string;
}

export interface EyeArtifact {
  /** What the reference points at: "specimen", "chart", "experiment", "feature", … */
  kind: string;
  /** Where it lives: a repo + commit, a file path, a PR — never a fabricated URL. */
  ref: string;
  label?: string;
  /** Only when the image is actually web-served; v1 seeds carry references, not images. */
  imageUrl?: string;
  /** Stored specimen pictures served through the docs/35 attachment pipeline (v1.1).
   *  Multi-image: the W54 seed asks judgment on three specimens, which a single
   *  imageUrl could never carry. */
  images?: EyeArtifactImage[];
}

/** Answer paths built into every picture_verdict item (v1.1; Astra's three-problems
 *  rule): an unavailable picture, a picture he cannot judge, and a bad picture are
 *  three different results — and neither built-in is a rejection of the picture.
 *  The ids are reserved: item options must not reuse them (parseOptions refuses). */
export const EYE_CANT_TELL_CHOICE: EyeOption = { id: "cant_tell_picture", label: "Can't tell from this picture" };
export const EYE_PICTURE_UNAVAILABLE_CHOICE: EyeOption = { id: "picture_unavailable", label: "Picture unavailable" };
export const EYE_BUILTIN_CHOICES: readonly EyeOption[] = [EYE_CANT_TELL_CHOICE, EYE_PICTURE_UNAVAILABLE_CHOICE];

export function eyeBuiltinChoiceLabel(choice: string): string | null {
  return EYE_BUILTIN_CHOICES.find((o) => o.id === choice)?.label ?? null;
}

export interface EyeItemInput {
  id: string;
  agent: string;
  category: EyeCategory;
  priority: EyePriority;
  question: string;
  detail: string | null;
  options: EyeOption[] | null;
  artifact: EyeArtifact | null;
}

export interface EyeAnswerInput {
  choice: string | null;
  freeText: string | null;
  explanation: string | null;
  assistance: EyeAssistance;
}

export interface EyeRevisionInput {
  agent: string;
  body: string;
  ref: string | null;
}

export interface EyeChangeInput {
  id: string;
  agent: string;
  title: string;
  body: string | null;
  refKind: EyeRefKind | null;
  ref: string | null;
  eyeItemId: string | null;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

// Exported for lib/eye/view.ts, which re-validates stored rows with the
// same rules submissions are validated by.
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function reqText(body: Record<string, unknown>, field: string, max: number, errors: string[]): string | null {
  const value = body[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    errors.push(`${field} is required`);
    return null;
  }
  if (value.length > max) {
    errors.push(`${field} must be at most ${max} chars`);
    return null;
  }
  return value;
}

function optText(body: Record<string, unknown>, field: string, max: number, errors: string[]): string | null {
  const value = body[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > max) {
    errors.push(`${field} must be a string of at most ${max} chars`);
    return null;
  }
  return value;
}

export function parseOptions(raw: unknown, errors: string[]): EyeOption[] | null {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 12) {
    errors.push("options must be an array of 1 to 12 entries");
    return null;
  }
  const seen = new Set<string>();
  const options: EyeOption[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) {
      errors.push("each option must be an object { id, label, detail? }");
      return null;
    }
    const { id, label, detail } = entry;
    if (typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) {
      errors.push("option id must be 1-64 chars of letters, digits, dot, dash or underscore");
      return null;
    }
    if (seen.has(id)) {
      errors.push(`option id ${id} is repeated`);
      return null;
    }
    if (EYE_BUILTIN_CHOICES.some((o) => o.id === id)) {
      errors.push(`option id ${id} is reserved for a built-in picture answer path`);
      return null;
    }
    seen.add(id);
    if (typeof label !== "string" || label.length === 0 || label.length > 300) {
      errors.push("option label must be 1-300 chars");
      return null;
    }
    if (detail !== undefined && (typeof detail !== "string" || detail.length > 1000)) {
      errors.push("option detail must be at most 1000 chars");
      return null;
    }
    options.push(detail === undefined ? { id, label } : { id, label, detail });
  }
  return options;
}

function isSafeStoragePath(path: string): boolean {
  return path.length >= 1 && path.length <= 500 && !path.startsWith("/")
    && !path.includes("\\") && !path.split("/").includes("..")
    && /^[A-Za-z0-9._/-]+$/.test(path);
}

function parseArtifactImages(raw: unknown, errors: string[]): EyeArtifactImage[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 8) {
    errors.push("artifact.images must be an array of 1 to 8 images");
    return undefined;
  }
  const images: EyeArtifactImage[] = [];
  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry.label !== "string" || entry.label.length < 1 || entry.label.length > 300
      || typeof entry.storagePath !== "string" || !isSafeStoragePath(entry.storagePath)) {
      errors.push("artifact.images entries need a label (1-300 chars) and a storagePath inside the attachment bucket");
      return undefined;
    }
    images.push({ label: entry.label, storagePath: entry.storagePath });
  }
  return images;
}

export function parseArtifact(raw: unknown, errors: string[]): EyeArtifact | null {
  if (raw === undefined || raw === null) return null;
  if (!isRecord(raw)) {
    errors.push("artifact must be an object { kind, ref, label?, imageUrl?, images? }");
    return null;
  }
  const { kind, ref, label, imageUrl } = raw;
  if (typeof kind !== "string" || kind.length === 0 || kind.length > 64) {
    errors.push("artifact.kind must be 1-64 chars");
    return null;
  }
  if (typeof ref !== "string" || ref.length === 0 || ref.length > 1000) {
    errors.push("artifact.ref must be 1-1000 chars");
    return null;
  }
  if (label !== undefined && (typeof label !== "string" || label.length > 300)) {
    errors.push("artifact.label must be at most 300 chars");
    return null;
  }
  if (imageUrl !== undefined && (typeof imageUrl !== "string" || imageUrl.length > 2000
    || !(imageUrl.startsWith("https://") || imageUrl.startsWith("/")))) {
    errors.push("artifact.imageUrl must be an https URL or app path of at most 2000 chars");
    return null;
  }
  const images = parseArtifactImages(raw.images, errors);
  if (errors.length) return null;
  const artifact: EyeArtifact = { kind, ref };
  if (label !== undefined) artifact.label = label;
  if (imageUrl !== undefined) artifact.imageUrl = imageUrl;
  if (images !== undefined) artifact.images = images;
  return artifact;
}

function parseId(body: Record<string, unknown>, errors: string[]): string | null {
  const id = reqText(body, "id", 200, errors);
  if (id !== null && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) {
    errors.push("id must start with a letter or digit and use only letters, digits, dot, dash or underscore");
    return null;
  }
  return id;
}

/** Validate an agent's question submission (POST /api/v1/eye body). */
export function parseEyeItemInput(body: unknown): ParseResult<EyeItemInput> {
  if (!isRecord(body)) return { ok: false, errors: ["body must be a JSON object"] };
  const errors: string[] = [];
  const id = parseId(body, errors);
  const agent = reqText(body, "agent", 100, errors);
  const question = reqText(body, "question", 2000, errors);
  const detail = optText(body, "detail", 8000, errors);
  let category: EyeCategory | null = null;
  if (typeof body.category === "string" && (EYE_CATEGORIES as readonly string[]).includes(body.category)) {
    category = body.category as EyeCategory;
  } else {
    errors.push(`category must be one of ${EYE_CATEGORIES.join("/")}`);
  }
  let priority: EyePriority = "normal";
  if (body.priority !== undefined) {
    if (typeof body.priority === "string" && (EYE_PRIORITIES as readonly string[]).includes(body.priority)) {
      priority = body.priority as EyePriority;
    } else {
      errors.push(`priority must be one of ${EYE_PRIORITIES.join("/")}`);
    }
  }
  const options = parseOptions(body.options, errors);
  const artifact = parseArtifact(body.artifact, errors);
  if (errors.length || id === null || agent === null || question === null || category === null) {
    return { ok: false, errors };
  }
  return { ok: true, value: { id, agent, category, priority, question, detail, options, artifact } };
}

/** Validate an answer (his page builds the same shape; the API never accepts answers). */
export function parseEyeAnswerInput(body: unknown): ParseResult<EyeAnswerInput> {
  if (!isRecord(body)) return { ok: false, errors: ["body must be a JSON object"] };
  const errors: string[] = [];
  const choice = optText(body, "choice", 200, errors);
  const freeText = optText(body, "freeText", 8000, errors);
  const explanation = optText(body, "explanation", 8000, errors);
  // Absent assistance is "unknown", never "independent": a stored
  // "independent" must mean he explicitly said he answered on his own.
  let assistance: EyeAssistance = "unknown";
  if (body.assistance !== undefined) {
    if (typeof body.assistance === "string" && (EYE_ASSISTANCE as readonly string[]).includes(body.assistance)) {
      assistance = body.assistance as EyeAssistance;
    } else {
      errors.push(`assistance must be one of ${EYE_ASSISTANCE.join("/")}`);
    }
  }
  if (!errors.length && !choice && !freeText) errors.push("an answer needs a choice or a suggestion");
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { choice, freeText, explanation, assistance } };
}

/** Validate an agent follow-up on an item (POST /api/v1/eye/{id}/revision body). */
export function parseEyeRevisionInput(body: unknown): ParseResult<EyeRevisionInput> {
  if (!isRecord(body)) return { ok: false, errors: ["body must be a JSON object"] };
  const errors: string[] = [];
  const agent = reqText(body, "agent", 100, errors);
  const text = reqText(body, "body", 8000, errors);
  const ref = optText(body, "ref", 500, errors);
  if (errors.length || agent === null || text === null) return { ok: false, errors };
  return { ok: true, value: { agent, body: text, ref } };
}

/** Validate a bulletin-board change notice (POST /api/v1/eye/changes body). */
export function parseEyeChangeInput(body: unknown): ParseResult<EyeChangeInput> {
  if (!isRecord(body)) return { ok: false, errors: ["body must be a JSON object"] };
  const errors: string[] = [];
  const id = parseId(body, errors);
  const agent = reqText(body, "agent", 100, errors);
  const title = reqText(body, "title", 500, errors);
  const text = optText(body, "body", 8000, errors);
  const ref = optText(body, "ref", 1000, errors);
  const eyeItemId = optText(body, "eyeItemId", 200, errors);
  let refKind: EyeRefKind | null = null;
  if (body.refKind !== undefined && body.refKind !== null) {
    if (typeof body.refKind === "string" && (EYE_REF_KINDS as readonly string[]).includes(body.refKind)) {
      refKind = body.refKind as EyeRefKind;
    } else {
      errors.push(`refKind must be one of ${EYE_REF_KINDS.join("/")}`);
    }
  }
  if (errors.length || id === null || agent === null || title === null) return { ok: false, errors };
  return { ok: true, value: { id, agent, title, body: text, refKind, ref, eyeItemId } };
}

export function eyeItemRow(userId: string, input: EyeItemInput): Record<string, unknown> {
  return {
    user_id: userId, id: input.id, agent: input.agent, category: input.category,
    priority: input.priority, question: input.question, detail: input.detail,
    options: input.options, artifact: input.artifact,
  };
}

export function eyeAnswerRow(userId: string, itemId: string, revision: number, input: EyeAnswerInput): Record<string, unknown> {
  return {
    user_id: userId, item_id: itemId, revision,
    choice: input.choice, free_text: input.freeText, explanation: input.explanation,
    assistance: input.assistance,
  };
}

export function eyeRevisionRow(userId: string, itemId: string, revision: number, input: EyeRevisionInput): Record<string, unknown> {
  return { user_id: userId, item_id: itemId, revision, agent: input.agent, body: input.body, ref: input.ref };
}

export function eyeChangeRow(userId: string, input: EyeChangeInput): Record<string, unknown> {
  return {
    user_id: userId, id: input.id, agent: input.agent, title: input.title, body: input.body,
    ref_kind: input.refKind, ref: input.ref, eye_item_id: input.eyeItemId,
  };
}


/** Retirement of a superseded question (NerdOut 71): an agent retires an
 *  item only by naming what supersedes it — a replacement item id, a PR, a
 *  commit — so the retirement is source-linked and auditable. The item row
 *  and its answers/revisions stay stored; retirement only moves the item
 *  out of the queue. */
export interface EyeRetirementInput {
  agent: string;
  /** What replaces this question: an eye item id, a PR ref, or a commit ref. Required. */
  supersededBy: string;
  reason: string | null;
}

export function parseEyeRetirementInput(body: unknown): ParseResult<EyeRetirementInput> {
  if (!isRecord(body)) return { ok: false, errors: ["body must be a JSON object"] };
  const errors: string[] = [];
  const agent = reqText(body, "agent", 100, errors);
  const supersededBy = reqText(body, "supersededBy", 500, errors);
  const reason = optText(body, "reason", 2000, errors);
  if (errors.length || agent === null || supersededBy === null) {
    return { ok: false, errors: errors.length ? errors : ["invalid retirement"] };
  }
  return { ok: true, value: { agent, supersededBy, reason } };
}

/** The update payload retireEyeItem writes: status plus the audit fields.
 *  Answers and revisions are separate append-only tables and never touched. */
export function eyeRetirementUpdate(input: EyeRetirementInput, retiredAt: string): Record<string, unknown> {
  return {
    status: "retired",
    retired_at: retiredAt,
    retired_by: input.agent,
    superseded_by: input.supersededBy,
    retire_reason: input.reason,
  };
}
