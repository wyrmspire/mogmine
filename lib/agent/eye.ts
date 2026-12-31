// docs/47 API mode, server half: the agent side of EYE.
//   POST /api/v1/eye                 submit a question (write scope)
//   GET  /api/v1/eye                 read back items + his answers (read scope)
//   GET  /api/v1/eye/{id}            one item, folded (read scope)
//   POST /api/v1/eye/{id}/revision   record what the software did about an answer (write scope)
//   POST /api/v1/eye/{id}/retire     retire a superseded question, naming its replacement (write scope)
//   POST /api/v1/eye/changes         post a bulletin-board change notice (write scope)
//   GET  /api/v1/eye/changes         the board (read scope)
// Agents never write answers: an answer exists only because Chris made it
// on /eye. Auth, rate limits and audit are the house agent pipeline
// (server-auth.ts); storage is the prepared migration behind
// lib/eye/server.ts, and until it is applied every call fails closed as
// unavailable.
import {
  parseEyeChangeInput, parseEyeItemInput, parseEyeRetirementInput, parseEyeRevisionInput,
} from "../eye/model.ts";
import { unseenCount } from "../eye/view.ts";
import {
  appendEyeRevision, listEyeChanges, listEyeItems, postEyeChange, retireEyeItem, showEyeItem, submitEyeItem,
} from "../eye/server.ts";
import type { EyeDb, EyeGateResult } from "../eye/server.ts";
import { AGENT_BODY_LIMIT_BYTES } from "./handle.ts";
import { agentError, agentOk } from "./http.ts";
import type { AgentErrorCode, AgentResponse, RateLimiter } from "./http.ts";
import { agentEnabled, authenticateAgent, defaultAgentDeps, recordAgentUse } from "./server-auth.ts";
import type { AgentServerDeps } from "./server-auth.ts";

export interface EyeRequestOptions {
  /** Tests inject fakes. `null` means the API is off. Omitted: the real clients from the environment. */
  deps?: AgentServerDeps | null;
  limiter?: RateLimiter;
}

export type EyeCommand = "list" | "submit" | "show" | "revise" | "retire" | "changes" | "postChange";

function respond(response: AgentResponse): Response {
  return Response.json(response.body, {
    status: response.status,
    headers: { ...response.headers, "Cache-Control": "no-store" },
  });
}

/** House error shape; `reason` carries the specific docs/47 code the caller prints. */
function fail(status: number, code: AgentErrorCode, reason: string, message: string): AgentResponse {
  return { status, body: { ok: false, error: { code, reason, message } }, headers: {} };
}

function gateFail(gate: Extract<EyeGateResult<never>, { ok: false }>): AgentResponse {
  if (gate.status === 409) return fail(409, "conflict", gate.code, gate.message);
  if (gate.status === 404) return fail(404, "not_found", gate.code, gate.message);
  if (gate.status === 403) return fail(403, "forbidden", gate.code, gate.message);
  if (gate.status === 400) return fail(422, "invalid", gate.code, gate.message);
  return fail(503, "unavailable", gate.code, "EYE storage is unavailable on this deployment (migration prepared, not applied).");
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

function parseLimit(req: Request): number | null {
  const raw = new URL(req.url).searchParams.get("limit");
  if (raw === null) return 50;
  const limit = Number(raw);
  return Number.isInteger(limit) && limit >= 1 && limit <= 200 ? limit : null;
}

export async function handleEyeRequest(
  req: Request,
  command: EyeCommand,
  itemId: string | null,
  options: EyeRequestOptions = {},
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
    const db = ctx.db as unknown as EyeDb;
    const audit = (status: number, outcome: string) =>
      recordAgentUse(deps, ctx, { method: req.method, path, status, outcome, recordType: "eye", recordId: itemId ?? undefined });

    if (command === "list" || command === "changes") {
      const limit = parseLimit(req);
      if (limit === null) {
        await audit(422, "invalid");
        return respond(fail(422, "invalid", "bad_limit", "limit must be an integer between 1 and 200."));
      }
      if (command === "changes") {
        const gate = await listEyeChanges(db, limit);
        if (!gate.ok) {
          const response = gateFail(gate);
          await audit(response.status, gate.code);
          return respond(response);
        }
        await audit(200, "ok");
        return respond(agentOk({ changes: gate.value.changes }));
      }
      const gate = await listEyeItems(db, limit);
      if (!gate.ok) {
        const response = gateFail(gate);
        await audit(response.status, gate.code);
        return respond(response);
      }
      await audit(200, "ok");
      return respond(agentOk({
        items: gate.value.items,
        awaitingJudgment: gate.value.items.filter((i) => i.status === "awaiting").length,
        unseen: unseenCount(gate.value.items),
      }));
    }

    if (command === "submit" || command === "postChange") {
      const body = await readBody(req);
      if (!body.ok) {
        await audit(body.response.status, "invalid");
        return respond(body.response);
      }
      if (command === "submit") {
        const parsed = parseEyeItemInput(body.body);
        if (!parsed.ok) {
          await audit(422, "invalid");
          return respond(fail(422, "invalid", "invalid_item", parsed.errors.join("; ").slice(0, 1000)));
        }
        const gate = await submitEyeItem(db, ctx.userId, parsed.value);
        if (!gate.ok) {
          const response = gateFail(gate);
          await audit(response.status, gate.code);
          return respond(response);
        }
        await audit(200, "ok");
        return respond(agentOk(gate.value));
      }
      const parsed = parseEyeChangeInput(body.body);
      if (!parsed.ok) {
        await audit(422, "invalid");
        return respond(fail(422, "invalid", "invalid_change", parsed.errors.join("; ").slice(0, 1000)));
      }
      const gate = await postEyeChange(db, ctx.userId, parsed.value);
      if (!gate.ok) {
        const response = gateFail(gate);
        await audit(response.status, gate.code);
        return respond(response);
      }
      await audit(200, "ok");
      return respond(agentOk(gate.value));
    }

    if (!itemId || itemId.length > 200) {
      await audit(422, "invalid");
      return respond(fail(422, "invalid", "missing_item", "An eye item id is required."));
    }

    if (command === "show") {
      const gate = await showEyeItem(db, itemId);
      if (!gate.ok) {
        const response = gateFail(gate);
        await audit(response.status, gate.code);
        return respond(response);
      }
      await audit(200, "ok");
      return respond(agentOk({ item: gate.value.item }));
    }

    if (command === "retire") {
      const body = await readBody(req);
      if (!body.ok) {
        await audit(body.response.status, "invalid");
        return respond(body.response);
      }
      const parsed = parseEyeRetirementInput(body.body);
      if (!parsed.ok) {
        await audit(422, "invalid");
        return respond(fail(422, "invalid", "invalid_retirement", parsed.errors.join("; ").slice(0, 1000)));
      }
      const gate = await retireEyeItem(db, itemId, parsed.value);
      if (!gate.ok) {
        const response = gateFail(gate);
        await audit(response.status, gate.code);
        return respond(response);
      }
      await audit(200, "ok");
      return respond(agentOk(gate.value));
    }

    // revise
    const body = await readBody(req);
    if (!body.ok) {
      await audit(body.response.status, "invalid");
      return respond(body.response);
    }
    const parsed = parseEyeRevisionInput(body.body);
    if (!parsed.ok) {
      await audit(422, "invalid");
      return respond(fail(422, "invalid", "invalid_revision", parsed.errors.join("; ").slice(0, 1000)));
    }
    const gate = await appendEyeRevision(db, ctx.userId, itemId, parsed.value);
    if (!gate.ok) {
      const response = gateFail(gate);
      await audit(response.status, gate.code);
      return respond(response);
    }
    await audit(200, "ok");
    return respond(agentOk({ itemId, revision: gate.value.revision }));
  } catch {
    return respond(agentError("unknown", "EYE request failed unexpectedly."));
  }
}
