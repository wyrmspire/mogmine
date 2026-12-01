// Plan attachments, scope kinds, and level verification for shared market prep and screenshot planning (#WRAP-05).
// Fully local-first per docs/22: never uploading binaries through Vercel API routes; stores metadata + bucket-path-ready / local preview reference cleanly.

import type { PlanningSession } from "./plans.ts";
import { specFor, toTicks } from "./trades.ts";

export type PlanAttachmentKind = "chart_screenshot";

export const ALLOWED_ATTACHMENT_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type AllowedAttachmentMimeType = typeof ALLOWED_ATTACHMENT_MIME_TYPES[number];

export const MAX_ATTACHMENT_BYTE_SIZE = 5 * 1024 * 1024; // 5 MB cap

export type PlanScopeKind = "shared_prep" | "account_intention" | "practice_pass";

export interface PlanAttachment {
  id: string;
  kind: PlanAttachmentKind;
  label: string;
  mime_type: AllowedAttachmentMimeType;
  byte_size: number;
  storage_path?: string | null;
  local_data_url?: string | null;
  captured_at: string; // ISO UTC
  timeframe?: string | null;
  retention_note?: string | null;
}

export const ATTACHMENT_LIMITS = {
  label: 80,
  timeframe: 20,
  retention_note: 120,
} as const;

export function sanitizePlanAttachment(raw: unknown): PlanAttachment | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const label = typeof obj.label === "string" ? obj.label.replace(/\s+/g, " ").trim().slice(0, ATTACHMENT_LIMITS.label) : "Chart Screenshot";
  const mimeType = typeof obj.mime_type === "string" && ALLOWED_ATTACHMENT_MIME_TYPES.includes(obj.mime_type as AllowedAttachmentMimeType)
    ? (obj.mime_type as AllowedAttachmentMimeType)
    : null;
  const byteSize = typeof obj.byte_size === "number" && Number.isSafeInteger(obj.byte_size) && obj.byte_size > 0 && obj.byte_size <= MAX_ATTACHMENT_BYTE_SIZE
    ? obj.byte_size
    : null;

  if (!id || !mimeType || byteSize == null) return null;

  const storagePath = typeof obj.storage_path === "string" && obj.storage_path.trim() ? obj.storage_path.trim() : null;
  const localDataUrl = typeof obj.local_data_url === "string" && obj.local_data_url.startsWith("data:image/") ? obj.local_data_url : null;
  
  // Must have either storage_path or local_data_url
  if (!storagePath && !localDataUrl) return null;

  const capturedAt = typeof obj.captured_at === "string" && Number.isFinite(Date.parse(obj.captured_at))
    ? obj.captured_at
    : new Date().toISOString();

  const timeframe = typeof obj.timeframe === "string" ? obj.timeframe.trim().slice(0, ATTACHMENT_LIMITS.timeframe) : undefined;
  const retentionNote = typeof obj.retention_note === "string" ? obj.retention_note.trim().slice(0, ATTACHMENT_LIMITS.retention_note) : undefined;

  return {
    id,
    kind: "chart_screenshot",
    label,
    mime_type: mimeType,
    byte_size: byteSize,
    ...(storagePath ? { storage_path: storagePath } : {}),
    ...(localDataUrl ? { local_data_url: localDataUrl } : {}),
    captured_at: capturedAt,
    ...(timeframe ? { timeframe } : {}),
    ...(retentionNote ? { retention_note: retentionNote } : {}),
  };
}

export type LevelVerificationStatus = "verified" | "out_of_range" | "unverified";

export interface LevelVerificationResult {
  status: LevelVerificationStatus;
  reason?: string;
  observed_min?: number;
  observed_max?: number;
}

/**
 * Verifies proposed plan levels against observed bar range or structured price bounds.
 * Returns verified | out_of_range | unverified. Never silently overwrites user-entered prices.
 */
export function verifyProposedPlanLevels(
  levels: readonly { price: number; symbol?: string }[],
  barsOrBounds?: readonly { low: number; high: number }[] | { min: number; max: number }
): LevelVerificationResult {
  if (!levels || levels.length === 0) return { status: "unverified", reason: "No levels provided" };
  if (!barsOrBounds) return { status: "unverified", reason: "No reference price range provided" };

  let min: number;
  let max: number;

  if (Array.isArray(barsOrBounds)) {
    if (barsOrBounds.length === 0) return { status: "unverified", reason: "Empty bar range" };
    min = Math.min(...barsOrBounds.map(b => b.low));
    max = Math.max(...barsOrBounds.map(b => b.high));
  } else {
    const bObj = barsOrBounds as { min: number; max: number };
    min = bObj.min;
    max = bObj.max;
  }

  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) {
    return { status: "unverified", reason: "Invalid price range boundaries" };
  }

  // Allow a small tolerance for tick bounds or minor level extensions (e.g. 1.0 point or 4 ticks)
  const tolerance = 2.0;
  const effectiveMin = min - tolerance;
  const effectiveMax = max + tolerance;

  for (const lvl of levels) {
    if (!Number.isFinite(lvl.price)) continue;
    if (lvl.price < effectiveMin || lvl.price > effectiveMax) {
      return {
        status: "out_of_range",
        reason: `Level price ${lvl.price} is outside observed price range [${min}, ${max}]`,
        observed_min: min,
        observed_max: max,
      };
    }
  }

  return {
    status: "verified",
    observed_min: min,
    observed_max: max,
  };
}

export interface VisiblePlansQuery {
  plans: readonly PlanningSession[];
  workspace: "trading" | "practice" | "lab";
  sessionDate: string; // YYYY-MM-DD
  symbol?: string;
  accountId?: string | null;
  practiceSessionId?: string | null;
  replayCursorTime?: number | string | null; // ISO string or timestamp
}

/**
 * Pure visiblePlansForContext implementing specs from docs/30 §3.4 & §4 D6:
 * - In Trading: shows shared prep for (sessionDate, symbol) plus matching account intentions without blending outcomes.
 * - In Practice: shows the pass's own plan PLUS shared prep for (market_date, symbol) strictly only when created/available at or before replayCursorTime (never leaking future post-cursor prep into replay!).
 */
export function visiblePlansForContext(query: VisiblePlansQuery): PlanningSession[] {
  const { plans, workspace, sessionDate, symbol, accountId, practiceSessionId, replayCursorTime } = query;
  if (!Array.isArray(plans)) return [];

  const cursorMs = replayCursorTime != null ? (typeof replayCursorTime === "number" ? replayCursorTime : Date.parse(replayCursorTime)) : null;

  return plans.filter((plan) => {
    if (plan.archived) return false;
    // Date must match session_date
    if (plan.session_date !== sessionDate) return false;
    
    // If symbol is specified on query, plan symbol must match if plan has symbol
    if (symbol && plan.symbol && plan.symbol.toUpperCase() !== symbol.toUpperCase()) {
      return false;
    }

    const scopeKind = plan.scope_kind ?? (plan.practice_session_id ? "practice_pass" : plan.account_id ? "account_intention" : "shared_prep");

    if (workspace === "trading") {
      // Trading workspace: show shared prep for sessionDate+symbol OR account intentions for this account
      if (scopeKind === "shared_prep") {
        return true;
      }
      if (scopeKind === "account_intention") {
        if (!accountId) return false;
        return plan.account_id === accountId;
      }
      return false;
    }

    if (workspace === "practice") {
      // Practice workspace: show the pass's own plan PLUS shared prep strictly at or before cursor time
      if (scopeKind === "practice_pass") {
        if (!practiceSessionId) return false;
        return plan.practice_session_id === practiceSessionId;
      }
      if (scopeKind === "shared_prep") {
        // Replay is fail-closed: an absent/invalid cursor or availability timestamp cannot
        // accidentally make post-cursor preparation visible.
        if (cursorMs == null || !Number.isFinite(cursorMs)) return false;
        const createdAtMs = Date.parse(plan.created_at);
        if (!Number.isFinite(createdAtMs) || createdAtMs > cursorMs) return false;
        const attachments: readonly PlanAttachment[] = plan.attachments ?? [];
        if (attachments.some((attachment) => {
          const capturedAtMs = Date.parse(attachment.captured_at);
          return !Number.isFinite(capturedAtMs) || capturedAtMs > cursorMs;
        })) return false;
        return true;
      }
      return false;
    }

    // Lab or other workspaces
    return scopeKind === "shared_prep";
  });
}
