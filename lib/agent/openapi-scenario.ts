// docs/44: scenario answer/reveal paths for the discovery document. Kept as a
// fragment like openapi-convergence.ts so the main spec stays under its ceiling.
const ok = { $ref: "#/components/schemas/Ok" };
const error = { $ref: "#/components/schemas/Error" };
const json = (schema: Record<string, unknown>) => ({ "application/json": { schema } });
const errors = (statuses: readonly number[]) => Object.fromEntries(statuses.map((status) => [String(status), {
  description: "The request could not be completed; error.reason carries the specific scenario code.",
  content: json(error),
}]));

const idParam = {
  name: "id", in: "path", required: true,
  description: "The scenario id, URL-encoded.",
  schema: { type: "string" },
};

export const SCENARIO_OPENAPI_PATHS: Record<string, unknown> = {
  "/scenario/{id}/answer": {
    parameters: [idParam],
    post: {
      operationId: "answerScenario",
      summary: "Append a response revision to a scenario (corrections are new revisions, never edits)",
      description:
        "Body: { action: long|short|wait|no-trade|discuss, requestId (idempotency, required), " +
        "expectedRevision (the revision this builds on), note?, geometry?: { entry, stop, target, tick? } " +
        "(long/short only, all-or-none, on the tick grid, crossing refused), correctsRevision? }. " +
        "A retry with the same requestId and content replays the landed revision; the same id with " +
        "different content is 409 request_id_reused; a stale expectedRevision is 409 revision_conflict. " +
        "The stored payload matches the mog CLI local-file mode byte for byte, so hashes agree across modes.",
      "x-mogmine-scope": "write",
      requestBody: {
        required: true,
        description: "{ action, requestId, expectedRevision, note?, geometry?, correctsRevision? }",
        content: json({
          type: "object", additionalProperties: false,
          required: ["action", "requestId", "expectedRevision"],
          properties: {
            action: { type: "string", enum: ["long", "short", "wait", "no-trade", "discuss"] },
            requestId: { type: "string", maxLength: 200 },
            expectedRevision: { type: "integer", minimum: 0 },
            note: { type: "string", maxLength: 4000 },
            correctsRevision: { type: "integer", minimum: 1 },
            geometry: {
              type: "object", additionalProperties: false, required: ["entry", "stop", "target"],
              properties: {
                entry: { type: "number", exclusiveMinimum: 0 },
                stop: { type: "number", exclusiveMinimum: 0 },
                target: { type: "number", exclusiveMinimum: 0 },
                tick: { type: "number", exclusiveMinimum: 0, default: 0.25 },
              },
            },
          },
        }),
      },
      responses: {
        "200": {
          description: "{ scenarioId, revision, replayed, payloadSha256, correctsRevision, geometry?, readout? }.",
          content: json(ok),
        },
        ...errors([400, 401, 403, 409, 413, 422, 429, 500, 503]),
      },
    },
  },
  "/scenario/{id}/reveal": {
    parameters: [idParam],
    post: {
      operationId: "revealScenario",
      summary: "Open the sealed outcome, only after a durable response revision exists",
      description:
        "Answer-before-reveal is enforced in the database: before any response revision this is " +
        "403 with error.reason answer_required and no outcome bytes. A successful reveal is logged " +
        "with the response revision that unlocked it and re-checked against its SHA pin before returning.",
      "x-mogmine-scope": "write",
      responses: {
        "200": {
          description: "{ scenarioId, reveal, revealSha256, responseRevision }.",
          content: json(ok),
        },
        ...errors([401, 403, 429, 500, 503]),
      },
    },
  },
};
