// Canonical JSON, client-safe home (docs/43): keys sorted, no whitespace,
// integral numbers without a decimal point (JS 99 == Python-normalized 99.0),
// UTF-8. Shared MogMech <-> MogMine; persistence.ts (server) and the route
// answer form (browser) both pin payloads with this exact form, so a hash
// computed in the browser matches the CLI/API hash for the same payload.
// Non-finite numbers and undefined are refused, never silently dropped.
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("canonical JSON: non-finite number");
    return JSON.stringify(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  throw new Error(`canonical JSON: unsupported type ${typeof value}`);
}

/** SHA-256 hex of the canonical form via WebCrypto (browser + Node >= 19). */
export async function canonicalSha256Hex(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
