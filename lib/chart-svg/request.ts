// Request extras that sit beside the chart document: a PNG preview request and an optional save target.
import { isRecordId } from "../record-ref.ts";
import type { RecordRefType } from "../record-ref.ts";

/** Records a saved chart may be attached to (docs/34 P1-3). */
export const CHART_SAVE_OWNER_TYPES = ["journal_entries", "plans", "playbooks", "daily_reviews", "memories"] as const satisfies readonly RecordRefType[];
export type ChartSaveOwnerType = (typeof CHART_SAVE_OWNER_TYPES)[number];
export interface ChartSaveTarget { owner_type: ChartSaveOwnerType; owner_id: string }

export type ChartExtras = { ok: true; document: Record<string, unknown>; preview: "png" | null; save: ChartSaveTarget | null } | { ok: false; error: string };

/** Splits `preview` and `save` off the body. Everything else is the chart document and is validated there. */
export function splitChartRequest(body: unknown): ChartExtras {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { ok: false, error: "The chart document must be a JSON object." };
  const { preview, save, ...document } = body as Record<string, unknown>;
  if (preview !== undefined && preview !== "png") return { ok: false, error: 'preview must be "png".' };
  let target: ChartSaveTarget | null = null;
  if (save !== undefined) {
    const s = save as Record<string, unknown> | null;
    const keys = typeof s === "object" && s !== null && !Array.isArray(s) ? Object.keys(s) : [];
    if (!s || keys.some((k) => k !== "owner_type" && k !== "owner_id")) return { ok: false, error: "save is { owner_type, owner_id } and nothing else." };
    if (!(CHART_SAVE_OWNER_TYPES as readonly unknown[]).includes(s.owner_type)) return { ok: false, error: `save.owner_type must be one of ${CHART_SAVE_OWNER_TYPES.join(", ")}.` };
    if (!isRecordId(s.owner_id)) return { ok: false, error: "save.owner_id must be a record id." };
    target = { owner_type: s.owner_type as ChartSaveOwnerType, owner_id: s.owner_id };
  }
  return { ok: true, document, preview: preview === "png" ? "png" : null, save: target };
}
