// Request extras that sit beside the chart document: a PNG preview request, an optional save target,
// and an optional previous drawing for the agent-redraw diff (chart-surfaces slice 3).
import { isRecordId } from "../record-ref.ts";
import { ATTACHMENT_OWNER_TYPES, type AttachmentOwnerType } from "../agent/attachment-storage.ts";

/** Records a saved chart may be attached to (docs/34 P1-3): every attachment owner type. */
export const CHART_SAVE_OWNER_TYPES = ATTACHMENT_OWNER_TYPES;
export type ChartSaveOwnerType = AttachmentOwnerType;
export interface ChartSaveTarget { owner_type: ChartSaveOwnerType; owner_id: string }

export type ChartExtras = { ok: true; document: Record<string, unknown>; preview: "png" | null; save: ChartSaveTarget | null; previous: Record<string, unknown> | null } | { ok: false; error: string };

/** Splits `preview`, `save` and `previous` off the body. Everything else is the chart document and is validated there. */
export function splitChartRequest(body: unknown): ChartExtras {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { ok: false, error: "The chart document must be a JSON object." };
  const { preview, save, previous, ...document } = body as Record<string, unknown>;
  if (previous !== undefined && (typeof previous !== "object" || previous === null || Array.isArray(previous))) return { ok: false, error: "previous must be the previous chart document, as a JSON object." };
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
  return { ok: true, document, preview: preview === "png" ? "png" : null, save: target, previous: (previous as Record<string, unknown> | undefined) ?? null };
}
