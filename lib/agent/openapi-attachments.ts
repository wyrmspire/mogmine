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
      summary: "Begin one private screenshot upload on a record you own (phase 1: pending)",
      description: "The record must exist. Returns a signed upload token and status `pending`: NO metadata row is written, so the attachment is invisible to readers until the binary is uploaded and POST /attachments/confirm verifies it in storage. Saved chart renders are created by POST /charts/render with `save`.",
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
      responses: { "200": { description: "{ bucket, path, token, expires_in, status: \"pending\" }.", content: json(ok) }, ...errors([401, 403, 404, 422, 429, 500, 503]) },
    },
  },
  "/attachments/confirm": {
    post: {
      operationId: "confirmAttachmentUpload",
      summary: "Confirm an uploaded screenshot (phase 2: ready)",
      description: "Call after uploading the binary with the token from POST /attachments/upload. The server verifies the object is in storage and only then writes the metadata row; while unconfirmed the attachment stays pending and invisible. 409 means the object is not in storage yet.",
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
      responses: { "200": { description: "{ attachment_id, status: \"ready\" }.", content: json(ok) }, ...errors([401, 403, 404, 409, 422, 429, 500, 503]) },
    },
  },
  "/attachments/discard": {
    post: {
      operationId: "discardAttachmentUpload",
      summary: "Abandon a pending screenshot upload",
      description: "Removes the uploaded object for a pending (never confirmed) upload. No metadata row exists for it, so ready attachments are never touched.",
      "x-mogmine-scope": "write",
      requestBody: { required: true, content: json({ type: "object", additionalProperties: false, required: ["id", "mime_type"], properties: { id: { type: "string", format: "uuid" }, mime_type: { type: "string", enum: ["image/png", "image/jpeg", "image/webp"] } } }) },
      responses: { "200": { description: "{ discarded: id }", content: json(ok) }, ...errors([401, 403, 422, 429, 500, 503]) },
    },
  },
  "/attachments/delete": {
    post: {
      operationId: "deleteAttachment",
      summary: "Delete one of your attachments (row first; the object outcome is reported)",
      "x-mogmine-scope": "write",
      requestBody: { required: true, content: json({ type: "object", additionalProperties: false, required: ["id"], properties: { id: { type: "string", format: "uuid" } } }) },
      responses: { "200": { description: "{ deleted: id, object_removed: boolean, object_error?: string }", content: json(ok) }, ...errors([401, 403, 404, 422, 429, 500, 503]) },
    },
  },
};
