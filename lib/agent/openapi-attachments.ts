// MM-W13 P1-2: owner-typed private attachments (screenshots and saved chart renders) on plans, journal entries,
// goals, memories and Playbooks. Same Ok/Error envelope as openapi-convergence.ts.
const ok = { $ref: "#/components/schemas/Ok" };
const error = { $ref: "#/components/schemas/Error" };
const json = (schema: Record<string, unknown>) => ({ "application/json": { schema } });
const errors = (statuses: readonly number[]) => Object.fromEntries(statuses.map((status) => [String(status), {
  description: "The request could not be completed.", content: json(error),
}]));
const ownerType = { type: "string", enum: ["plans", "journal_entries", "daily_reviews", "week_reviews", "goals", "memories", "playbooks"] };

export const ATTACHMENTS_OPENAPI_PATHS: Record<string, unknown> = {
  "/attachments/read": {
    get: {
      operationId: "listAttachments",
      summary: "List the private attachments on one record, each with a short-lived signed URL",
      "x-mogmine-scope": "read",
      parameters: [
        { name: "owner_type", in: "query", required: true, schema: ownerType },
        { name: "owner_id", in: "query", required: true, schema: { type: "string" } },
      ],
      responses: { "200": { description: "attachments[] (id, kind, label, mime_type, storage_path, manifest, signed_url) and expires_in.", content: json(ok) }, ...errors([401, 403, 422, 429, 500, 503]) },
    },
  },
  "/attachments/upload": {
    post: {
      operationId: "createAttachmentUpload",
      summary: "Authorize one private screenshot upload on a record you own",
      description: "The record must exist. Upload the binary directly with the returned token. Saved chart renders are created by POST /charts/render with `save`.",
      "x-mogmine-scope": "write",
      requestBody: {
        required: true,
        content: json({
          type: "object", additionalProperties: false,
          required: ["id", "owner_type", "owner_id", "captured_at", "mime_type", "byte_size"],
          properties: {
            id: { type: "string", format: "uuid" }, owner_type: ownerType, owner_id: { type: "string" },
            captured_at: { type: "string", format: "date-time" }, mime_type: { type: "string", enum: ["image/png", "image/jpeg", "image/webp"] },
            byte_size: { type: "integer", minimum: 1, maximum: 5 * 1024 * 1024 }, label: { type: "string", maxLength: 80 }, timeframe: { type: "string", maxLength: 20 },
          },
        }),
      },
      responses: { "200": { description: "Private bucket path and signed upload token.", content: json(ok) }, ...errors([401, 403, 404, 409, 422, 429, 500, 503]) },
    },
  },
  "/attachments/delete": {
    post: {
      operationId: "deleteAttachment",
      summary: "Delete one of your attachments (stored object first, then its row)",
      "x-mogmine-scope": "write",
      requestBody: { required: true, content: json({ type: "object", additionalProperties: false, required: ["id"], properties: { id: { type: "string", format: "uuid" } } }) },
      responses: { "200": { description: "{ deleted: id }", content: json(ok) }, ...errors([401, 403, 404, 422, 429, 500, 503]) },
    },
  },
};
