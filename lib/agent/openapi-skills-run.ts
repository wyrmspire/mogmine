// MM-W12 K: OpenAPI path fragment for POST /strategy-lab/skills/run. The lead spreads SKILLS_RUN_OPENAPI_PATHS into the spec.
const json = (schema: Record<string, unknown>) => ({ "application/json": { schema } });
const errorBody = { description: "The request could not be completed.", content: json({ $ref: "#/components/schemas/Error" }) };

export const SKILLS_RUN_OPENAPI_PATHS: Record<string, unknown> = {
  "/strategy-lab/skills/run": {
    post: {
      operationId: "runStrategyLabSkills",
      summary: "Run approved Strategy Lab skills at a point in time or on a closed trade's entry (read scope, nothing is written)",
      description:
        "Discover skills with GET /strategy-lab/skills, then run them by id@major. Point in time: { symbol: \"MES\", timeframe?: \"1m\", at, skills, params? }. " +
        "Trade: { trade_id, skills, params? } (the owner's closed MES trade; its entry time is `at`). No lookahead: only 1m bars whose span ended by `at` " +
        "are visible, and each result states inputs.data_cutoff and bars_used. Feature and label skills (known_at bar-close) run in both modes. " +
        "After-entry measures (bracketOutcome, levelReach, forwardReturn, stopPath; known_at after-entry) run only with trade_id, may read bars up to the trade's exit, " +
        "are marked hindsight, and default side, stop and target from the trade. params is keyed by skill ref and must use the skill's declared parameters; " +
        "unknown skills, undeclared or invalid parameters and measures without a trade are refused with 422. A skill that cannot be computed returns " +
        "status unavailable with a reason, not an error. inputs.recent_coverage describes the 30 UTC minute slots before each skill's cutoff: " +
        "present_bars, missing_bars, bars_missing_volume, latest_close and last_close_age_ms, with from/to/cutoff timestamps. " +
        "Features use the decision cutoff; measures use the exit cutoff. Market closures are not excluded; this is neither full-session completeness nor research eligibility. " +
        "Practice: send practice_session_id (or a trade_id whose trade is linked to a pass). The pass's replay cursor is a hard cutoff: `at` or the trade's entry after it is refused with 422, " +
        "after-entry measures whose exit is after it are refused, and no bar after the cursor is loaded. The response echoes practice_session_id and replay_cursor. " +
        "R: with trade_id, R-based values use the trade's frozen r_size_cents (r_basis \"trade\"); only a trade without one falls back to the account or preferences (r_basis \"preferences\"). trade_frozen echoes r_size_cents, risk_cents, initial_stop_price and stated_risk_r.",
      "x-mogmine-scope": "read",
      requestBody: {
        required: true,
        description: "{ symbol, timeframe?, at, skills, params? } or { trade_id, skills, params? }",
        content: json({
          type: "object", additionalProperties: false, required: ["skills"],
          properties: {
            symbol: { const: "MES" }, timeframe: { const: "1m" }, at: { type: "string", format: "date-time" },
            trade_id: { type: "string" },
            practice_session_id: { type: "string", description: "Practice pass whose replay cursor caps the evaluation. Defaults to the trade's own pass." },
            skills: { type: "array", minItems: 1, maxItems: 30, items: { type: "string", examples: ["sessionClock@1", "researchFindings@1", "premarketContext@1", "eodReview@1"] } },
            params: { type: "object", additionalProperties: { type: "object" } },
          },
        }),
      },
      responses: {
        "200": { description: "results[]: skill, version, known_at, status, values or unavailable{reason,detail}, params, inputs{symbol,timeframe,bars_used,data_cutoff}.", content: json({ $ref: "#/components/schemas/Ok" }) },
        ...Object.fromEntries([401, 403, 404, 422, 429, 500, 503].map((s) => [String(s), errorBody])),
      },
    },
  },
};
