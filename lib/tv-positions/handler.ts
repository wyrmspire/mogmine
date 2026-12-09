// Server only. The TradingView position-alert receiver: authenticated, idempotent, fail-closed.
// A ping is an OBSERVATION (MogBridge D-002): it lands as a staged `tv_position_events` row and
// NOTHING here creates or modifies a trade. Alerts are live-only (D-008); Bar Replay never fires one.
// Auth reuses the Bar Streamer mechanism (lib/market-data/tradingview.ts): the shared
// TRADINGVIEW_WEBHOOK_SECRET, compared in constant time. TradingView sends no custom headers, so the
// credential rides one of: the `?secret=` query param on the webhook URL (the recommended setup —
// the alert message stays TradingView's default), a `secret` field in a JSON body, an
// `Authorization: Bearer` header, or a `secret: <value>` line appended to a custom message
// (that line is stripped before storage, so the secret never lands in the database).
import { createHash } from "node:crypto";
import { isAuthorizedTradingView } from "../market-data/tradingview.ts";
import { parseTvPositionBody } from "./parse.ts";
import { sanitizeTvPositionEvent, type TvPositionEvent } from "./events.ts";

export interface TvPositionWriter {
  /** The single owner of this deployment (resolved from live agent tokens), or null when ambiguous. */
  resolveOwnerUserId(): Promise<string | null>;
  /** Id of an event with this body hash received at or after `sinceIso`, else null. */
  findRecentEventId(userId: string, bodyHash: string, sinceIso: string): Promise<string | null>;
  insertEvent(event: TvPositionEvent): Promise<void>;
}

const MAX_BODY_BYTES = 8192;
/** MogBridge webhook hardening: a carried event time outside ±5 minutes is not a live ping. */
const MAX_EVENT_SKEW_MS = 5 * 60_000;
/** A redelivery of the identical body inside this window is the same ping, not a new event. */
const DEDUPE_WINDOW_MS = 10 * 60_000;

const TOKEN_LINE = /^[ \t]*secret\s*:\s*(\S+)[ \t]*$/im;

function credentialCandidates(request: Request, rawBody: string): { candidates: string[]; storedBody: string } {
  const candidates: string[] = [];
  const header = request.headers.get("authorization");
  if (header) candidates.push(header);
  try {
    for (const value of new URL(request.url).searchParams.getAll("secret")) candidates.push(`Bearer ${value}`);
  } catch {
    // A malformed URL simply contributes no candidate; auth fails closed below.
  }
  const trimmed = rawBody.trim();
  if (trimmed.startsWith("{")) {
    try {
      const value: unknown = JSON.parse(trimmed);
      if (value && typeof value === "object" && typeof (value as { secret?: unknown }).secret === "string") {
        candidates.push(`Bearer ${(value as { secret: string }).secret}`);
      }
    } catch {
      // Not JSON: no field candidate.
    }
  }
  let storedBody = rawBody;
  const tokenLine = TOKEN_LINE.exec(rawBody);
  if (tokenLine) {
    candidates.push(`Bearer ${tokenLine[1]}`);
    storedBody = rawBody.replace(TOKEN_LINE, "").replace(/\n{3,}/g, "\n\n").trim();
  }
  return { candidates, storedBody };
}

export async function handleTvPositionWebhook(
  request: Request,
  createWriter: () => TvPositionWriter | null,
  secret: string | undefined = process.env.TRADINGVIEW_WEBHOOK_SECRET,
  now = Date.now(),
): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  const fail = (status: number, error: string) => Response.json({ error }, { status, headers });
  if (!secret?.trim()) return fail(503, "Position webhook is not configured");
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return fail(413, "Payload too large");
  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return fail(400, "Body could not be read");
  }
  if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES) return fail(413, "Payload too large");
  const { candidates, storedBody } = credentialCandidates(request, rawBody);
  if (!candidates.some((candidate) => isAuthorizedTradingView(candidate, secret))) return fail(401, "Unauthorized");

  const parsed = parseTvPositionBody(storedBody);
  if (parsed.eventTime) {
    const eventMs = Date.parse(parsed.eventTime);
    if (!Number.isFinite(eventMs) || Math.abs(eventMs - now) > MAX_EVENT_SKEW_MS) {
      return fail(422, "Event time is outside the freshness window");
    }
  }
  try {
    const writer = createWriter();
    if (!writer) return fail(503, "Position event store is not configured");
    const userId = await writer.resolveOwnerUserId();
    if (!userId) return fail(503, "Position event owner could not be resolved");
    const bodyHash = createHash("sha256").update(storedBody).digest("hex");
    const sinceIso = new Date(now - DEDUPE_WINDOW_MS).toISOString();
    const existingId = await writer.findRecentEventId(userId, bodyHash, sinceIso);
    if (existingId) {
      return Response.json({ accepted: true, duplicate: true, event_id: existingId }, { status: 200, headers });
    }
    const event = sanitizeTvPositionEvent({
      id: `tvpos-${typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${now.toString(36)}-${bodyHash.slice(0, 12)}`}`,
      user_id: userId,
      received_at: new Date(now).toISOString(),
      event_time: parsed.eventTime,
      source_format: parsed.sourceFormat,
      raw_body: storedBody,
      body_hash: bodyHash,
      parse_status: parsed.parseStatus,
      ticker: parsed.ticker,
      symbol: parsed.symbol,
      direction: parsed.direction,
      level_hit: parsed.levelHit,
      price: parsed.price,
      qty: parsed.qty,
      pnl: parsed.pnl,
    });
    if (!event) return fail(500, "Position event could not be staged");
    await writer.insertEvent(event);
    return Response.json(
      { accepted: true, duplicate: false, event_id: event.id, parse_status: event.parse_status },
      { status: 200, headers },
    );
  } catch {
    return fail(500, "Position event could not be stored");
  }
}
