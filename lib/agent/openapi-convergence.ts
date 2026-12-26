// Small, self-contained route fragments keep the main discovery document below its file-size ceiling.
import { BRIEFING_PATHS } from "./openapi-briefing.ts";
import { CHARTS_OPENAPI_PATHS } from "./openapi-charts.ts";
import { SKILLS_RUN_OPENAPI_PATHS } from "./openapi-skills-run.ts";
import { ATTACHMENTS_OPENAPI_PATHS } from "./openapi-attachments.ts";
import { SCENARIO_OPENAPI_PATHS } from "./openapi-scenario.ts";
const ok = { $ref: "#/components/schemas/Ok" };
const error = { $ref: "#/components/schemas/Error" };
const json = (schema: Record<string, unknown>) => ({ "application/json": { schema } });
const errors = (statuses: readonly number[]) => Object.fromEntries(statuses.map((status) => [String(status), {
  description: "The request could not be completed.", content: json(error),
}]));

function readOperation(operationId: string, summary: string, extraErrors: readonly number[] = []) {
  return {
    operationId, summary, "x-mogmine-scope": "read",
    responses: {
      "200": { description: "Owner-scoped result.", content: json(ok) },
      ...errors([401, 403, 429, 500, 503, ...extraErrors]),
    },
  };
}

export const CONVERGENCE_OPENAPI_PATHS: Record<string, unknown> = {
  ...CHARTS_OPENAPI_PATHS, ...SKILLS_RUN_OPENAPI_PATHS, ...BRIEFING_PATHS, ...ATTACHMENTS_OPENAPI_PATHS, ...SCENARIO_OPENAPI_PATHS,
  "/state": {
    get: readOperation("getState", "Read the owner journal's aggregate State snapshot"),
  },
  "/swipe/answers": {
    get: {
      ...readOperation("getSwipeAnswers", "Read how far a swipe deck has got, and its answers once every card is answered", [400, 404, 409]),
      parameters: [
        { name: "deck_id", in: "query", required: true, schema: { type: "string" }, description: "The deck's id." },
        { name: "version", in: "query", required: false, schema: { type: "string", pattern: "^[0-9a-f]{64}$" }, description: "Needed only when the deck has more than one version." },
        { name: "partial", in: "query", required: false, schema: { type: "string", enum: ["1"] }, description: "Give the answers saved so far on an unfinished deck. Use it only when the owner asks: the deck is meant to be answered blind." },
      ],
    },
  },
  "/plan-attachments/read": {
    get: {
      ...readOperation("getPlanAttachment", "Authorize a short-lived read of one private plan attachment", [404]),
      parameters: [{ name: "path", in: "query", required: true, schema: { type: "string" }, description: "The owner-prefixed immutable storage path returned by the upload authorization." }],
    },
  },
  "/plan-attachments/upload": {
    post: {
      operationId: "createPlanAttachmentUpload", summary: "Authorize one private plan attachment upload (phase 1: pending)", "x-mogmine-scope": "write",
      requestBody: {
        required: true,
        description: "Metadata for a PNG, JPEG or WebP image no larger than 5 MB. The binary is uploaded directly with the returned token. No metadata row is written until POST /plan-attachments/confirm verifies the object in storage, so the attachment stays invisible (`pending`) until then.",
        content: json({
          type: "object", additionalProperties: false,
          required: ["id", "plan_id", "captured_at", "mime_type", "byte_size"],
          properties: {
            id: { type: "string", format: "uuid" }, plan_id: { type: "string" }, captured_at: { type: "string", format: "date-time" },
            mime_type: { type: "string", enum: ["image/png", "image/jpeg", "image/webp"] },
            byte_size: { type: "integer", minimum: 1, maximum: 5 * 1024 * 1024 }, label: { type: "string", maxLength: 80 }, timeframe: { type: "string", maxLength: 20 },
          },
        }),
      },
      responses: {
        "200": { description: "{ bucket, path, token, expires_in, status: \"pending\" }.", content: json(ok) },
        ...errors([400, 401, 403, 404, 409, 413, 422, 429, 500, 503]),
      },
    },
  },
  "/plan-attachments/confirm": {
    post: {
      operationId: "confirmPlanAttachmentUpload", summary: "Confirm an uploaded plan attachment (phase 2: ready)", "x-mogmine-scope": "write",
      requestBody: {
        required: true,
        description: "Same metadata as the upload authorization. The server verifies the object is in storage and only then writes the metadata row; 409 means the object is not in storage yet.",
        content: json({
          type: "object", additionalProperties: false,
          required: ["id", "plan_id", "captured_at", "mime_type", "byte_size"],
          properties: {
            id: { type: "string", format: "uuid" }, plan_id: { type: "string" }, captured_at: { type: "string", format: "date-time" },
            mime_type: { type: "string", enum: ["image/png", "image/jpeg", "image/webp"] },
            byte_size: { type: "integer", minimum: 1, maximum: 5 * 1024 * 1024 }, label: { type: "string", maxLength: 80 }, timeframe: { type: "string", maxLength: 20 },
          },
        }),
      },
      responses: {
        "200": { description: "{ attachment_id, status: \"ready\" }.", content: json(ok) },
        ...errors([400, 401, 403, 404, 409, 413, 422, 429, 500, 503]),
      },
    },
  },
};
