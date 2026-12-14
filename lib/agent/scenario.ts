// docs/44 API mode, server half: POST /api/v1/scenario/{id}/import,
// GET /api/v1/scenario/{id} (blind card), POST .../answer and .../reveal.
// Same commands the `mog` CLI runs on local files, against the
// sealed persistence of docs/43: answer appends a hash-chained response
// revision (a correction is a new revision naming corrects_revision, never
// an edit), reveal opens the seal only after a durable response exists.
// The database RPCs are the authority (lib/scenario/server-gate.ts); this
// handler owns auth, body validation, and the HTTP shape. Until the docs/43
// migration is applied (owner call), the RPCs do not exist and every call
// fails closed as unavailable — no reveal bytes can leak through here.
import { geometryIssues, geometryReadout, snapToTick } from "../chart-svg/drag-handles.ts";
import { parseScenarioExport, RESPONSE_ACTIONS } from "../scenario/persistence.ts";
import { buildReviewPayload, REVIEW_VERDICTS } from "../scenario/review-submit.ts";
import { buildNotePayload } from "../scenario/note-submit.ts";
import { appendRevisionRpc, importScenario, listScenarios, recordScenario, revealScenarioRpc, showScenario } from "../scenario/server-gate.ts";
import type { GateResult } from "../scenario/server-gate.ts";
import { AGENT_BODY_LIMIT_BYTES } from "./handle.ts";
import { agentError, agentOk } from "./http.ts";
import type { AgentErrorCode, AgentResponse, RateLimiter } from "./http.ts";
import { agentEnabled, authenticateAgent, defaultAgentDeps, recordAgentUse } from "./server-auth.ts";
import type { AgentServerDeps } from "./server-auth.ts";

export interface ScenarioRequestOptions {
  /** Tests inject fakes. `null` means the API is off. Omitted: the real clients from the environment. */
  deps?: AgentServerDeps | null;
  limiter?: RateLimiter;
}

function respond(response: AgentResponse): Response {
  return Response.json(response.body, {
    status: response.status,
    headers: { ...response.headers, "Cache-Control": "no-store" },
  });
}

/** House error shape; `reason` carries the specific docs/43/44 code the CLI prints. */
function fail(status: number, code: AgentErrorCode, reason: string, message: string): AgentResponse {
  return { status, body: { ok: false, error: { code, reason, message } }, headers: {} };
}

/** Gate failure → HTTP. A missing/unreachable RPC (migration not applied) is unavailable, never a leak. */
function gateFail(gate: Extract<GateResult<never>, { ok: false }>): AgentResponse {
  if (gate.status === 409) return fail(409, "conflict", gate.code, gate.message);
  if (gate.status === 404) return fail(404, "not_found", gate.code, gate.message);
  if (gate.status === 403) return fail(403, "forbidden", gate.code, gate.message);
  if (gate.status === 400) return fail(422, "invalid", gate.code, gate.message);
  return fail(503, "unavailable", gate.code, "Scenario persistence is unavailable on this deployment.");
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

interface AnswerInput {
  payload: Record<string, unknown>;
  requestId: string;
  expectedRevision: number;
  geometry?: { entry: number; stop: number; target: number; tick: number };
  action: string;
}

/** Validate an answer body into the exact payload the CLI would append, so hashes match across modes. */
function parseAnswer(body: unknown): { ok: true; value: AnswerInput } | { ok: false; response: AgentResponse } {
  const bad = (reason: string, message: string) => ({ ok: false as const, response: fail(422, "invalid", reason, message) });
  if (!isRecord(body)) return bad("bad_body", "Body must be a JSON object.");
  const { action, requestId, expectedRevision, note, geometry, correctsRevision } = body;
  if (typeof action !== "string" || !(RESPONSE_ACTIONS as readonly string[]).includes(action)) {
    return bad("bad_action", `action must be one of ${RESPONSE_ACTIONS.join("/")}`);
  }
  if (typeof requestId !== "string" || !requestId || requestId.length > 200) {
    return bad("missing_request_id", "requestId is required (<=200 chars, idempotency)");
  }
  if (!Number.isInteger(expectedRevision) || (expectedRevision as number) < 0) {
    return bad("bad_expected_revision", "expectedRevision must be a non-negative integer");
  }
  if (note !== undefined && (typeof note !== "string" || note.length > 4000)) {
    return bad("bad_note", "note must be a string of at most 4000 chars");
  }
  if (correctsRevision !== undefined && (!Number.isInteger(correctsRevision) || (correctsRevision as number) < 1)) {
    return bad("bad_corrects_revision", "correctsRevision must be a positive integer revision");
  }
  let geo: AnswerInput["geometry"];
  if (geometry !== undefined) {
    // Same contract as the CLI (docs/42 drag handles): long/short only,
    // all-or-none, on the tick grid, crossing refused — never clamped.
    if (action !== "long" && action !== "short") return bad("bad_geometry", `action ${action} carries no entry/stop/target`);
    if (!isRecord(geometry)) return bad("bad_geometry", "geometry must be { entry, stop, target, tick? }");
    const tick = geometry.tick === undefined ? 0.25 : geometry.tick;
    if (typeof tick !== "number" || !Number.isFinite(tick) || tick <= 0) return bad("bad_tick", "geometry.tick must be a positive number");
    const prices = [geometry.entry, geometry.stop, geometry.target];
    if (!prices.every((p) => typeof p === "number" && Number.isFinite(p) && p > 0)) {
      return bad("bad_geometry", "geometry entry, stop and target are all required positive prices");
    }
    const [entry, stop, target] = prices as number[];
    const offTick = (["entry", "stop", "target"] as const).filter((k, i) => snapToTick(prices[i] as number, tick) !== prices[i]);
    if (offTick.length) return bad("bad_geometry", `${offTick.join("/")} off the ${tick} tick grid`);
    const issues = geometryIssues({ side: action, entry, stop, target });
    if (issues.length) {
      return bad("bad_geometry",
        `stop must be ${action === "long" ? "below" : "above"} entry and target ${action === "long" ? "above" : "below"} it (${issues.join(", ")})`);
    }
    geo = { entry, stop, target, tick };
  }
  const payload: Record<string, unknown> = { action };
  if (note !== undefined) payload.note = note;
  if (geo) payload.geometry = geo;
  if (correctsRevision !== undefined) payload.corrects_revision = correctsRevision;
  return { ok: true, value: { payload, requestId, expectedRevision: expectedRevision as number, geometry: geo, action } };
}

async function readBody(req: Request): Promise<{ ok: true; body: unknown } | { ok: false; response: AgentResponse }> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > AGENT_BODY_LIMIT_BYTES) {
    return { ok: false, response: fail(413, "invalid", "body_too_large", "The request body is larger than 256 KB.") };
  }
  const text = await req.text();
  if (new TextEncoder().encode(text).byteLength > AGENT_BODY_LIMIT_BYTES) {
    return { ok: false, response: fail(413, "invalid", "body_too_large", "The request body is larger than 256 KB.") };
  }
  if (text.trim() === "") return { ok: true, body: undefined };
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: false, response: fail(400, "invalid", "bad_json", "Body must be a JSON object.") };
  }
}

/**
 * Runs one scenario answer/reveal request: off switch → auth (write scope;
 * reveal is a POST because it writes the reveal log and must never be
 * prefetched or cached) → validation → gate RPC → audit.
 */
export async function handleScenarioRequest(
  req: Request,
  command: "answer" | "reveal" | "review" | "note" | "import" | "show" | "list" | "record",
  scenarioId: string | null,
  options: ScenarioRequestOptions = {},
): Promise<Response> {
  const deps = options.deps === undefined ? defaultAgentDeps() : options.deps;
  if (!deps || !agentEnabled(deps.env)) {
    return respond(agentError("unavailable", "The agent API is off on this deployment."));
  }
  const path = new URL(req.url).pathname.slice(0, 300);
  try {
    const auth = await authenticateAgent(req, deps, options.limiter);
    if (!auth.ok) {
      if (auth.identity) await recordAgentUse(deps, auth.identity, { method: req.method, path, status: auth.status, outcome: auth.code });
      return respond(auth);
    }
    const ctx = auth.ctx;
    const audit = (status: number, outcome: string) =>
      recordAgentUse(deps, ctx, { method: req.method, path, status, outcome, recordType: "scenario", recordId: scenarioId ?? undefined });

    if (command === "list") {
      const raw = new URL(req.url).searchParams.get("limit");
      const limit = raw === null ? 50 : Number(raw);
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
        await audit(422, "invalid");
        return respond(fail(422, "invalid", "bad_limit", "limit must be an integer between 1 and 200."));
      }
      const gate = await listScenarios(ctx.db, limit);
      if (!gate.ok) {
        const response = gateFail(gate);
        await audit(response.status, gate.code);
        return respond(response);
      }
      await audit(200, "ok");
      return respond(agentOk({
        items: gate.value.items,
        awaitingJudgment: gate.value.items.filter((i) => i.awaitingJudgment).length,
      }));
    }

    if (!scenarioId || scenarioId.length > 200) {
      await audit(422, "invalid");
      return respond(fail(422, "invalid", "missing_scenario", "A scenario id is required."));
    }

    if (command === "show") {
      const gate = await showScenario(ctx.db, scenarioId);
      if (!gate.ok) {
        const response = gateFail(gate);
        await audit(response.status, gate.code);
        return respond(response);
      }
      await audit(200, "ok");
      // Same card shape the CLI prints locally, plus the revision to answer against.
      return respond(agentOk({
        card: {
          id: scenarioId,
          decisionId: gate.value.decisionId,
          policyVersion: gate.value.policyVersion,
          blind: gate.value.blind,
          blindSha256: gate.value.blindSha256,
        },
        currentRevision: gate.value.currentRevision,
      }));
    }

    if (command === "record") {
      // After-page read-back (read scope): the folded call/corrections/
      // review the card shows, same fold (after-page.ts via server-gate).
      // His words plus attributed research ideas — the seal still opens
      // solely through reveal.
      const gate = await recordScenario(ctx.db, scenarioId);
      if (!gate.ok) {
        const response = gateFail(gate);
        await audit(response.status, gate.code);
        return respond(response);
      }
      await audit(200, "ok");
      return respond(agentOk({
        scenarioId,
        record: gate.value.record,
        currentRevision: gate.value.currentRevision,
      }));
    }

    if (command === "import") {
      const body = await readBody(req);
      if (!body.ok) {
        await audit(body.response.status, "invalid");
        return respond(body.response);
      }
      const parsed = parseScenarioExport(body.body);
      if (!parsed.ok) {
        await audit(422, "invalid_export");
        return respond(fail(422, "invalid", "invalid_export", parsed.errors.join("; ").slice(0, 1000)));
      }
      const gate = await importScenario(ctx.db, scenarioId, parsed.value);
      if (!gate.ok) {
        const response = gateFail(gate);
        await audit(response.status, gate.code);
        return respond(response);
      }
      await audit(200, "ok");
      return respond(agentOk({
        scenarioId,
        decisionId: parsed.value.decisionId,
        policyVersion: parsed.value.policyVersion,
        // Receipt pins come from the gate (what is stored), never the
        // incoming envelope: on a seal replay revealSha256 is null, since
        // the stored seal cannot be re-read to verify it matches.
        blindSha256: gate.value.blindSha256,
        revealSha256: gate.value.revealSha256,
        sealReplayed: gate.value.sealReplayed,
        replayed: gate.value.replayed,
        currentRevision: gate.value.currentRevision,
      }));
    }

    if (command === "reveal") {
      const gate = await revealScenarioRpc(ctx.db, scenarioId);
      if (!gate.ok) {
        const response = gateFail(gate);
        await audit(response.status, gate.code);
        return respond(response);
      }
      await audit(200, "ok");
      return respond(agentOk({
        scenarioId,
        reveal: gate.value.reveal,
        revealSha256: gate.value.revealSha256,
        responseRevision: gate.value.responseRevision,
      }));
    }

    const body = await readBody(req);
    if (!body.ok) {
      await audit(body.response.status, "invalid");
      return respond(body.response);
    }
    if (command === "review") {
      // Learning half over the API: identical payload to the route form and
      // the CLI (review-submit.ts), pinned to the gate answer + seal pin the
      // reveal returned. Empty reviews refuse before any RPC.
      const b = isRecord(body.body) ? body.body : {};
      const { requestId, expectedRevision, note, verdict, responseRevision, revealSha256, correctsRevision } = b;
      if (typeof requestId !== "string" || !requestId || requestId.length > 200) {
        await audit(422, "missing_request_id");
        return respond(fail(422, "invalid", "missing_request_id", "requestId is required (<=200 chars, idempotency)"));
      }
      if (!Number.isInteger(expectedRevision) || (expectedRevision as number) < 0) {
        await audit(422, "bad_expected_revision");
        return respond(fail(422, "invalid", "bad_expected_revision", "expectedRevision must be a non-negative integer"));
      }
      if (note !== undefined && typeof note !== "string") {
        await audit(422, "bad_note");
        return respond(fail(422, "invalid", "bad_note", "note must be a string"));
      }
      if (verdict !== undefined && !(REVIEW_VERDICTS as readonly string[]).includes(verdict as string)) {
        await audit(422, "bad_verdict");
        return respond(fail(422, "invalid", "bad_verdict", `verdict must be one of ${REVIEW_VERDICTS.join("/")}`));
      }
      const built = buildReviewPayload({
        note: note as string | undefined, verdict: verdict as never,
        responseRevision: responseRevision as number,
        revealSha256: typeof revealSha256 === "string" ? revealSha256 : "",
        correctsRevision: correctsRevision as number | undefined,
      });
      if (!built.ok) {
        await audit(422, "bad_review");
        return respond(fail(422, "invalid", "bad_review", built.error));
      }
      const gate = await appendRevisionRpc(ctx.db, {
        scenarioId, expectedRevision: expectedRevision as number,
        requestId, kind: "review", payload: built.payload,
      });
      if (!gate.ok) {
        const response = gateFail(gate);
        await audit(response.status, gate.code);
        return respond(response);
      }
      await audit(200, "ok");
      return respond(agentOk({
        scenarioId,
        revision: gate.value.revision,
        replayed: gate.value.replayed,
        payloadSha256: gate.value.payloadSha256,
        responseRevision,
        revealSha256,
        correctsRevision: built.payload.corrects_revision ?? null,
      }));
    }
    if (command === "note") {
      // Agent research idea beside the record: identical payload to the
      // CLI (note-submit.ts), attributed and pinned to the gate answer +
      // seal pin the reveal returned. Unattributed/empty notes refuse
      // before any RPC.
      const b = isRecord(body.body) ? body.body : {};
      const { requestId, expectedRevision, author, note, responseRevision, revealSha256, correctsRevision } = b;
      if (typeof requestId !== "string" || !requestId || requestId.length > 200) {
        await audit(422, "missing_request_id");
        return respond(fail(422, "invalid", "missing_request_id", "requestId is required (<=200 chars, idempotency)"));
      }
      if (!Number.isInteger(expectedRevision) || (expectedRevision as number) < 0) {
        await audit(422, "bad_expected_revision");
        return respond(fail(422, "invalid", "bad_expected_revision", "expectedRevision must be a non-negative integer"));
      }
      if (author !== undefined && typeof author !== "string") {
        await audit(422, "bad_note");
        return respond(fail(422, "invalid", "bad_note", "author must be a string"));
      }
      if (note !== undefined && typeof note !== "string") {
        await audit(422, "bad_note");
        return respond(fail(422, "invalid", "bad_note", "note must be a string"));
      }
      const built = buildNotePayload({
        author: author as string | undefined, note: note as string | undefined,
        responseRevision: responseRevision as number,
        revealSha256: typeof revealSha256 === "string" ? revealSha256 : "",
        correctsRevision: correctsRevision as number | undefined,
      });
      if (!built.ok) {
        await audit(422, "bad_note");
        return respond(fail(422, "invalid", "bad_note", built.error));
      }
      const gate = await appendRevisionRpc(ctx.db, {
        scenarioId, expectedRevision: expectedRevision as number,
        requestId, kind: "note", payload: built.payload,
      });
      if (!gate.ok) {
        const response = gateFail(gate);
        await audit(response.status, gate.code);
        return respond(response);
      }
      await audit(200, "ok");
      return respond(agentOk({
        scenarioId,
        revision: gate.value.revision,
        replayed: gate.value.replayed,
        payloadSha256: gate.value.payloadSha256,
        author: built.payload.author,
        responseRevision,
        revealSha256,
        correctsRevision: built.payload.corrects_revision ?? null,
      }));
    }
    const parsed = parseAnswer(body.body);
    if (!parsed.ok) {
      await audit(parsed.response.status, "invalid");
      return respond(parsed.response);
    }
    const { payload, requestId, expectedRevision, geometry, action } = parsed.value;
    const gate = await appendRevisionRpc(ctx.db, {
      scenarioId, expectedRevision, requestId, kind: "response", payload,
    });
    if (!gate.ok) {
      const response = gateFail(gate);
      await audit(response.status, gate.code);
      return respond(response);
    }
    await audit(200, "ok");
    return respond(agentOk({
      scenarioId,
      revision: gate.value.revision,
      replayed: gate.value.replayed,
      payloadSha256: gate.value.payloadSha256,
      correctsRevision: payload.corrects_revision ?? null,
      ...(geometry ? {
        geometry,
        readout: geometryReadout({ side: action as "long" | "short", ...geometry }, geometry.tick),
      } : {}),
    }));
  } catch {
    // Nothing about the failure leaves the server: no message, stack or cause.
    return respond(agentError("unknown", "Something went wrong. Try again."));
  }
}
