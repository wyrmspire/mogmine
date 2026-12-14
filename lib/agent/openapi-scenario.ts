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
  "/scenario": {
    get: {
      operationId: "listScenarios",
      summary: "List imported scenarios awaiting judgment (the read-only agent inbox)",
      description:
        "Returns { items: [{ id, decisionId, policyVersion, blindSha256, currentRevision, " +
        "awaitingJudgment, createdAt }], awaitingJudgment } newest first (limit 1-200, default 50). " +
        "Identity and revision state only — no blind bodies, never outcome bytes. awaitingJudgment " +
        "means no response revision has landed yet (docs/45 inbox, judgment requested).",
      "x-mogmine-scope": "read",
      parameters: [{
        name: "limit", in: "query", required: false,
        description: "Maximum items, 1-200 (default 50).",
        schema: { type: "integer", minimum: 1, maximum: 200, default: 50 },
      }],
      responses: {
        "200": {
          description: "{ items, awaitingJudgment }.",
          content: json(ok),
        },
        ...errors([401, 403, 422, 429, 500, 503]),
      },
    },
  },
  "/scenario/{id}": {
    parameters: [idParam],
    get: {
      operationId: "getScenario",
      summary: "Read the blind card for a scenario (never outcome bytes)",
      description:
        "Returns { card: { id, decisionId, policyVersion, blind, blindSha256 }, currentRevision } — " +
        "the same card the mog CLI prints locally, plus the revision an answer builds on. The stored " +
        "blind record is re-checked against its SHA pin and leak-scanned before returning; a tampered " +
        "row fails closed. The sealed outcome opens only through POST /scenario/{id}/reveal.",
      "x-mogmine-scope": "read",
      responses: {
        "200": {
          description: "{ card, currentRevision }.",
          content: json(ok),
        },
        ...errors([401, 403, 404, 429, 500, 503]),
      },
    },
  },
  "/scenario/{id}/record": {
    parameters: [idParam],
    get: {
      operationId: "getScenarioRecord",
      summary: "Read the after-page record: call, corrections, review, and research ideas, oldest first",
      description:
        "Returns { scenarioId, record: { entries: [{ revision, kind: response|review|note, headline, " +
        "lines, note, createdAt }], latestCall, latestVerdict }, currentRevision } — the same fold " +
        "the answered card renders, so agents read his corrections back exactly as shown. Only " +
        "response/review revisions and attributed note research ideas surface; scenario and " +
        "authorless-note bookkeeping and the sealed outcome never " +
        "do. An unanswered card returns an empty record; an unknown id is 404; a malformed or " +
        "truncated chain fails closed instead of presenting a partial record.",
      "x-mogmine-scope": "read",
      responses: {
        "200": {
          description: "{ scenarioId, record, currentRevision }.",
          content: json(ok),
        },
        ...errors([401, 403, 404, 429, 500, 503]),
      },
    },
  },
  "/scenario/{id}/import": {
    parameters: [idParam],
    post: {
      operationId: "importScenario",
      summary: "Import one runner export envelope: blind card + sealed reveal, create-only",
      description:
        "Body is the docs/43 export envelope itself ({ schemaVersion: 1, kind: mogmine.scenario-export, " +
        "visibility: private, policyVersion, decisionId, blind, blindSha256, reveal, revealSha256 }); " +
        "pins and blind hygiene are validated before any write, and blind/reveal land in separate rows. " +
        "Re-importing the same envelope replays (replayed: true) and resumes a partial import; the same " +
        "id with a different blind record is 409 scenario_conflict, never an overwrite. Receipt pins are " +
        "what is stored: when a seal already existed (sealReplayed: true) revealSha256 is null, because " +
        "the insert-only seal cannot be re-read to verify the incoming pin matches it.",
      "x-mogmine-scope": "write",
      requestBody: {
        required: true,
        description: "The scenario export envelope (docs/43).",
        content: json({
          type: "object", additionalProperties: false,
          required: ["schemaVersion", "kind", "visibility", "policyVersion", "decisionId", "blind", "blindSha256", "reveal", "revealSha256"],
          properties: {
            schemaVersion: { type: "integer", const: 1 },
            kind: { type: "string", const: "mogmine.scenario-export" },
            visibility: { type: "string", const: "private" },
            policyVersion: { type: "string" },
            decisionId: { type: "string" },
            blind: { type: "object" },
            blindSha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
            reveal: { type: "object" },
            revealSha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
          },
        }),
      },
      responses: {
        "200": {
          description: "{ scenarioId, decisionId, policyVersion, blindSha256, revealSha256 (null on seal replay), sealReplayed, replayed, currentRevision }.",
          content: json(ok),
        },
        ...errors([400, 401, 403, 409, 413, 422, 429, 500, 503]),
      },
    },
  },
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
  "/scenario/{id}/review": {
    parameters: [idParam],
    post: {
      operationId: "reviewScenario",
      summary: "Append a review revision after reveal (the lesson, pinned to gate answer and seal)",
      description:
        "Body: { requestId (idempotency, required), expectedRevision, responseRevision (the answer " +
        "that opened the reveal gate), revealSha256 (pin of the sealed outcome shown), note?, " +
        "verdict?: take-again|pass-next-time|cant-tell, correctsRevision? }. A review with no note " +
        "and no verdict is refused; a second review corrects the first, never edits it. The stored " +
        "payload matches the route form and the mog CLI byte for byte, so hashes agree across modes.",
      "x-mogmine-scope": "write",
      requestBody: {
        required: true,
        description: "{ requestId, expectedRevision, responseRevision, revealSha256, note?, verdict?, correctsRevision? }",
        content: json({
          type: "object", additionalProperties: false,
          required: ["requestId", "expectedRevision", "responseRevision", "revealSha256"],
          properties: {
            requestId: { type: "string", maxLength: 200 },
            expectedRevision: { type: "integer", minimum: 0 },
            responseRevision: { type: "integer", minimum: 1 },
            revealSha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
            note: { type: "string", maxLength: 4000 },
            verdict: { type: "string", enum: ["take-again", "pass-next-time", "cant-tell"] },
            correctsRevision: { type: "integer", minimum: 1 },
          },
        }),
      },
      responses: {
        "200": {
          description: "{ scenarioId, revision, replayed, payloadSha256, responseRevision, revealSha256, correctsRevision }.",
          content: json(ok),
        },
        ...errors([400, 401, 403, 409, 413, 422, 429, 500, 503]),
      },
    },
  },
  "/scenario/{id}/note": {
    parameters: [idParam],
    post: {
      operationId: "noteScenario",
      summary: "Append an attributed agent research idea beside the record (pinned to gate answer and seal)",
      description:
        "Body: { requestId (idempotency, required), expectedRevision, responseRevision (the answer " +
        "that opened the reveal gate), revealSha256 (pin of the sealed outcome shown), author " +
        "(required — a research idea is attributed words, never the trader's), note (required), " +
        "correctsRevision? }. Unattributed or empty notes are refused; a second note by the same " +
        "author corrects the first, never edits it. The stored payload matches the mog CLI byte " +
        "for byte, so hashes agree across modes. It surfaces on the after-page record under its " +
        "author's name.",
      "x-mogmine-scope": "write",
      requestBody: {
        required: true,
        description: "{ requestId, expectedRevision, responseRevision, revealSha256, author, note, correctsRevision? }",
        content: json({
          type: "object", additionalProperties: false,
          required: ["requestId", "expectedRevision", "responseRevision", "revealSha256", "author", "note"],
          properties: {
            requestId: { type: "string", maxLength: 200 },
            expectedRevision: { type: "integer", minimum: 0 },
            responseRevision: { type: "integer", minimum: 1 },
            revealSha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
            author: { type: "string", maxLength: 80 },
            note: { type: "string", maxLength: 4000 },
            correctsRevision: { type: "integer", minimum: 1 },
          },
        }),
      },
      responses: {
        "200": {
          description: "{ scenarioId, revision, replayed, payloadSha256, author, responseRevision, revealSha256, correctsRevision }.",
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
