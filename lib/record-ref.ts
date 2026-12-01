// W12 learning loop: the shared reference type and the small validators the journal_entries, goals and memories
// sanitizers share. Pure: no React, no storage. Docs/33 §4 is the frozen contract.

export const RECORD_REF_TYPES = [
  "trades", "plans", "daily_reviews", "practice_sessions", "lab_projects", "playbooks", "calls",
  "journal_entries", "goals", "memories",
] as const;

export type RecordRefType = (typeof RECORD_REF_TYPES)[number];
export type RecordRef = { type: RecordRefType; id: string };

/** A parse answer that says why it refused, so agent and UI callers can show the reason. */
export type Checked<T> = { ok: true; value: T } | { ok: false; message: string };

export const refuse = (message: string): { ok: false; message: string } => ({ ok: false, message });
export const accept = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });

export const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** A record id: a non-empty string up to 200 characters with no surrounding whitespace. */
export function isRecordId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 200 && value.trim() === value;
}

export function isRecordRef(value: unknown): value is RecordRef {
  return isObject(value) && typeof value.type === "string" && (RECORD_REF_TYPES as readonly string[]).includes(value.type)
    && isRecordId(value.id);
}

/** Normalizes a full ISO-8601 instant (with offset or Z) to UTC `toISOString()`; null when it is not one. */
export function isoInstant(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match || !isIsoDate(match[1])) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** A real calendar date `YYYY-MM-DD`. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

/** Validates a list of refs: every item must be a ref, the list is de-duplicated and capped (over the cap is refused). */
export function checkRefs(value: unknown, field: string, max: number): Checked<RecordRef[]> {
  if (value === undefined || value === null) return accept([]);
  if (!Array.isArray(value)) return refuse(`${field} must be a list of { type, id } references.`);
  const seen = new Map<string, RecordRef>();
  for (const item of value) {
    if (!isRecordRef(item)) return refuse(`${field} holds an invalid reference. Each needs a known type (${RECORD_REF_TYPES.join(", ")}) and an id.`);
    seen.set(`${item.type}:${item.id}`, { type: item.type, id: item.id });
  }
  if (seen.size > max) return refuse(`${field} holds more than ${max} references.`);
  return accept([...seen.values()]);
}

/** Trimmed, de-duplicated short strings (tags). Empty strings drop; too many or too long is refused. */
export function checkStringList(value: unknown, field: string, maxItems: number, maxLength: number): Checked<string[]> {
  if (value === undefined || value === null) return accept([]);
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) return refuse(`${field} must be a list of strings.`);
  const items = [...new Set((value as string[]).map((item) => item.trim()).filter(Boolean))];
  if (items.some((item) => item.length > maxLength)) return refuse(`${field} entries are limited to ${maxLength} characters.`);
  if (items.length > maxItems) return refuse(`${field} is limited to ${maxItems} entries.`);
  return accept(items);
}

/** An optional string with a length cap. Absent or null gives ""; a non-string or an over-long text is refused. */
export function checkText(value: unknown, field: string, max: number): Checked<string> {
  if (value === undefined || value === null) return accept("");
  if (typeof value !== "string") return refuse(`${field} must be text.`);
  const text = value.trim();
  return text.length > max ? refuse(`${field} is limited to ${max} characters.`) : accept(text);
}
