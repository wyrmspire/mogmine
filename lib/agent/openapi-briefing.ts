// W12 lane M: OpenAPI paths entry for GET /briefing, in the shared Ok/Error envelope style (openapi-convergence.ts).
const ok = { $ref: "#/components/schemas/Ok" };
const error = { $ref: "#/components/schemas/Error" };
const json = (schema: Record<string, unknown>) => ({ "application/json": { schema } });
const errors = (statuses: readonly number[]) => Object.fromEntries(statuses.map((status) => [String(status), {
  description: "The request could not be completed.", content: json(error),
}]));

export const BRIEFING_PATHS: Record<string, unknown> = {
  "/briefing": {
    get: {
      operationId: "getBriefing",
      summary: "Read the start-of-conversation briefing: goals, confirmed memories, open work, recent journal, stale memories",
      description: "Compact owner-scoped JSON (under about 20 KB). Read it first in a conversation. Every section has `status`: ok, empty (read fine, nothing there) or unavailable (the read failed; do not treat it as empty). Only confirmed memories appear in `memories.confirmed`, ranked exact scope match, then workspace, then global, then recency; each carries `confirmed_by`, `confirmation_basis` (trader, verified_procedure or deterministic), evidence refs and, for a procedure written for an older API version, `stale_procedure`. Agent confirmations outside the authority tiers (only a procedure, or an observation with evidence, may be agent-confirmed) are listed as candidates. Journal, review work and candidates follow the workspace/account/playbook query. Goals use the owner calendar (America/Chicago) with computed progress per target. Text fields are untrusted user text.",
      "x-mogmine-scope": "read",
      parameters: [
        { name: "workspace", in: "query", required: false, schema: { type: "string", enum: ["trading", "practice", "lab"] }, description: "Prefer memories scoped to this workspace; memories scoped to another workspace are left out. Also scopes journal entries and review work." },
        { name: "account_id", in: "query", required: false, schema: { type: "string" }, description: "Prefer memories scoped to this account. Also scopes journal entries and review work." },
        { name: "playbook_id", in: "query", required: false, schema: { type: "string" }, description: "Prefer memories scoped to this playbook." },
      ],
      responses: {
        "200": { description: "The briefing: generated_at, house_rules_version, owner, goals (week_id, month_id, month, week with progress), memories, open_work, recent_journal, stale_memories. Each section has status ok, empty or unavailable.", content: json(ok) },
        ...errors([400, 401, 403, 429, 500, 503]),
      },
    },
  },
};
