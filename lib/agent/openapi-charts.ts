// RM-X4: the OpenAPI path for the SVG chart renderer. The lead merges CHARTS_OPENAPI_PATHS into lib/agent/openapi.ts.
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: Record<string, unknown>) => ({ "application/json": { schema } });
const err = (description: string) => ({ description, content: json(ref("Error")) });
const price = { type: "number", exclusiveMinimum: 0 };
const iso = { type: "string", format: "date-time" };
const extent = {
  from: { ...iso, description: "Drawing extent start (inclusive). Omit for unbounded; the drawing then spans the window." },
  to: { ...iso, description: "Drawing extent end (exclusive); must be after from." },
  known_at: { ...iso, description: "When the level first became knowable (docs/42). The ray never starts before it: from defaults to known_at, and a from earlier than known_at is refused. Canonical { key } levels are stamped by the server and the stamp overrides any caller claim." },
};
const levelKey = { type: "string", pattern: "^[a-z][a-z0-9_]{0,23}$", example: "pdh_globex" };
const truth = { type: "string", enum: ["plan", "hypothetical", "annotation"], description: "How much the item can be trusted (docs/35 §5): plan draws dashed, hypothetical dotted and tagged, annotation muted with an agent marker. verified exists but is stamped by the server only (stored trade, canonical level) and is refused in requests." };

export const CHART_DOCUMENT_SCHEMA = {
  type: "object", additionalProperties: false, required: ["layers"],
  anyOf: [{ required: ["symbol", "timeframe", "from", "to", "width", "height"] }, { required: ["trade_id"] }],
  description: "What to show. Every coordinate is computed from archived candles for symbol, timeframe and window; the document carries no OHLC. With trade_id, symbol, timeframe, window and size may be omitted: the chart frames itself around the stored trade (about 4 px per candle) and draws its position.",
  properties: {
    trade_id: { type: "string", description: "A stored trade. Its entry, stop (first stop when known), target, exit, side and times become a position, with its stated stop moves drawn as a stepped path and its partial exits as fills; the position is stamped verified by the server and the trade is cited in the manifest." },
    practice_session_id: { type: "string", description: "A Practice pass. The window ends at the pass's cursor; nothing after it reaches bars, scale, indicators, levels, marks or the manifest." },
    shield: { type: "boolean", description: "Removes dollars, size and quantity from every text in the SVG, manifest and telemetry." },
    preview: { type: "string", enum: ["png"], description: "With Accept: application/json, also return png_base64: the same chart rasterized at the SVG's own pixel size (bundled rasterizer), for visual self-inspection." },
    previous: { type: "object", description: "Agent redraw: the previous chart document this drawing replaces. The response gains redraw {line, changes, same_decision, invalidation, known_from} - a one-line plain-words diff (for example 'Same decision: stop 5,989.00 -> 5,990.00 (+1.00)') - and the line becomes the chart title when none was set and it fits. A redraw states what changed; it never smuggles a new opinion in as a new chart." },
    save: { type: "object", additionalProperties: false, required: ["owner_type", "owner_id"], description: "Attach the rendered SVG and its manifest to a record. Needs write scope; answers 503 until saving is wired.",
      properties: { owner_type: { type: "string", enum: ["journal_entries", "plans", "playbooks", "daily_reviews", "memories"] }, owner_id: { type: "string" } } },
    symbol: { type: "string", example: "MES" }, timeframe: { type: "string", enum: ["1m", "5m", "15m"] },
    from: { ...iso, description: "Inclusive UTC start." }, to: { ...iso, description: "Exclusive UTC end. At most 5 days after from." },
    width: { type: "integer", minimum: 200, maximum: 2400 }, height: { type: "integer", minimum: 120, maximum: 1600 },
    theme: { type: "string", enum: ["dark", "light"], default: "dark" }, title: { type: "string", maxLength: 120 },
    decision_at: { ...iso, description: "Scenario decision instant (docs/42): drawn as a dashed marker with a tiny label; must lie inside [from, to). One decision_at per card; multi-timeframe cards share it and state forming state per timeframe. The chart is cut at the decision: bars after it and the completed bar containing it never render, and canonical levels resolve no later than it." },
    forming_bar_elapsed_minutes: { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 15, description: "The last bar is still forming, this many minutes in: above 0 and below the timeframe's bar length (1, 5 or 15). It renders hollow/dashed, named in the header; absent means every bar is closed. Never present a forming bar as closed evidence. With decision_at it must equal the decision's offset inside its bar, and the forming bar is synthesized from the closed 1m bars inside it — refused can't-tell if those minutes are not all present." },
    levels_at: { type: "string", enum: ["entry", "chart_end"], description: "When canonical levels resolve: at the trade's entry (what was knowable) or at the chart end (hindsight). Default entry with trade_id, otherwise chart_end." },
    level_keys: { type: "array", maxItems: 50, description: "Canonical levels to resolve at the chart's time, as bare key strings or { key } objects carrying an optional from/to/known_at extent; the same entries may ride in layers.levels. Duplicates collapse.", items: { oneOf: [
      levelKey,
      { type: "object", additionalProperties: false, required: ["key"], properties: { key: levelKey, ...extent } },
    ] } },
    cluster_shelves: { description: "Cluster resolved canonical levels into shelves and lines instead of drawing every one (defaults 5 points, 14 objects). Members that never coexist in time stay separate; a clustered shelf claims an origin only when every member states known_at (latest wins).", oneOf: [
      { type: "boolean", enum: [true] },
      { type: "object", additionalProperties: false, properties: { threshold_points: { type: "number", exclusiveMinimum: 0, maximum: 500 }, max_objects: { type: "integer", minimum: 1, maximum: 50 } } },
    ] },
    layers: {
      type: "object", additionalProperties: false,
      properties: {
        candles: { type: "boolean", default: true },
        volume: { oneOf: [{ type: "string", enum: ["overlay", "pane"] }, { type: "boolean", enum: [false] }] },
        vwap: { type: "boolean", description: "Session-anchored VWAP (needs real volume). Seeded from the session start before the window, so a value at a timestamp does not depend on the viewport." },
        vwap_bands: { type: "boolean", description: "One band each side of session VWAP; VWAP is a wave with bands, never a flat level." },
        weekly_vwap: { type: "boolean", description: "Week-anchored VWAP, hairline dashed with a tiny wVWAP label (wVWAP~ when coverage is partial), distinct from solid session VWAP; pre-window points seed but do not draw." },
        overnight_vwap: { type: "boolean", description: "Overnight-session VWAP; pre-window points seed but do not draw." },
        value_area: { type: "boolean", description: "Value area (VAH/VAL drawn as lines, not a zone)." },
        opening_range: { type: "integer", enum: [15, 30], description: "Opening range in minutes." },
        settlement_zone: { type: "boolean", description: "Settlement zone around the settlement reference (turquoise)." },
        qqe: { type: "boolean", description: "QQE/MomoTV oscillator pane under the price plot (fixed 0-100 scale, bands 33/50/67; smoothed RSI + trailing band from lib/qqe-momo.ts; TradingView parity not claimed)." },
        session_marks: { type: "boolean", description: "Faint vertical lines at the 08:30 open, noon and 15:00 close (Central, MES and MNQ), named on the time axis. On by default; false leaves them out." },
        standard: { type: "boolean", description: "Indicator standard (Chris, 2026-12-25): default true — the parser fills vwap, vwap_bands, weekly_vwap, ema [20, 200], qqe, session_marks and volume overlay for any layer key the document does not name; a named key (including false) is that layer's opt-out. false opts the whole picture out of the standard." },
        settlement_half_width: { ...price, description: "Half-width of the settlement zone in points." },
        ema: { type: "array", maxItems: 6, items: { type: "integer", minimum: 2, maximum: 400 }, description: "EMA periods, seeded from at least 3 periods of history before the window." },
        levels: { type: "array", maxItems: 50, description: "Either a canonical level { key } (pdh_globex, pdl_globex, pdh_rth, pdl_rth, onh, onl, pdc, week_high, ...) resolved at the chart's time, or your own { price, label, role }, which is labelled (agent) on the chart.", items: { oneOf: [
          { type: "object", additionalProperties: false, required: ["key"], properties: { key: levelKey, ...extent } },
          { type: "object", additionalProperties: false, required: ["price", "label", "role"], properties: { price, label: { type: "string", maxLength: 120 }, role: { type: "string", enum: ["resistance", "support", "adr", "neutral"] }, truth, ...extent } },
        ] } },
        shelves: { type: "array", maxItems: 50, items: { type: "object", additionalProperties: false, required: ["low", "high", "label"], properties: { low: price, high: price, label: { type: "string", maxLength: 120 }, constituents: { type: "array", maxItems: 20, items: { type: "string", maxLength: 60 } }, ...extent } } },
        positions: { type: "array", maxItems: 20, items: { type: "object", required: ["entry", "side", "entry_at"], properties: { entry: price, stop: price, target: price, exit: price, side: { type: "string", enum: ["long", "short"] }, entry_at: iso, exit_at: iso, truth, stop_moves: { type: "array", maxItems: 24, description: "Stated stop movements after entry; drawn as a stepped stop path.", items: { type: "object", required: ["price", "at"], properties: { price, at: iso } } }, partial_exits: { type: "array", maxItems: 24, description: "Partial exit fills before the final exit. qty is size and is stripped under Shield.", items: { type: "object", required: ["price", "at"], properties: { price, at: iso, qty: { type: "integer", minimum: 1 } } } } } } },
        annotations: { type: "array", maxItems: 50, items: { type: "object", required: ["at", "price", "text"], properties: { at: iso, price, text: { type: "string", maxLength: 120 }, truth } } },
      },
    },
  },
} as const;

export const CHART_TELEMETRY_SCHEMA = {
  type: "object", description: "What the renderer measured about its own picture. Framing defaults: about 4 px per candle for execution views, at least 2.5 for dense ones, core price action at least 50% of the vertical range.",
  properties: {
    bars: { type: "integer" }, px_per_candle: { type: "number" },
    price_range: { type: "object", description: "core_* is the bars' own range; scale_* the drawn scale; core_share = core / scale.", properties: { core_low: { type: "number" }, core_high: { type: "number" }, scale_low: { type: "number" }, scale_high: { type: "number" }, core_share: { type: "number" } } },
    collisions: { type: "integer", description: "Price pills pushed off their level to avoid overlap." },
    dropped_labels: { type: "array", description: "Labels left out on purpose (not a failure).", items: { type: "object", properties: { label: { type: "string" }, reason: { type: "string", enum: ["overlap", "under_level_pill", "off_scale", "badge_cap"] } } } },
    off_scale_levels: { type: "array", description: "Levels outside the scale, drawn as directional badges.", items: { type: "object", properties: { label: { type: "string" }, price: { type: "number" }, direction: { type: "string", enum: ["above", "below"] } } } },
    off_scale_annotations: { type: "array", description: "Annotations priced outside the scale, drawn as edge markers at their own time. Annotations never stretch the scale.", items: { type: "object", properties: { label: { type: "string" }, price: { type: "number" }, direction: { type: "string", enum: ["above", "below"] } } } },
    warnings: { type: "array", description: "Framing problems one correction can fix.", items: { type: "object", properties: { code: { type: "string", enum: ["dense", "compressed", "no_bars"] }, message: { type: "string" } } } },
  },
} as const;

export const CHART_MANIFEST_SCHEMA = {
  type: "object", description: "Enough to re-render the chart identically: data source, cutoff, calculation versions, normalized parameters (the document as rendered), bar digest, warm-up, evidence refs, renderer version.",
  properties: {
    manifest_version: { type: "integer" }, renderer_version: { type: "string" },
    data_source: { type: "object", properties: { provider: { type: "string" }, symbol: { type: "string" }, timeframe: { type: "string" } } },
    data_cutoff: { ...iso, description: "The Practice cursor when sealed, else the end of the window." },
    calculation_versions: { type: "object", properties: { vwap: { type: ["string", "null"] }, ema: { type: ["string", "null"] }, levels: { type: ["string", "null"] }, qqe: { type: ["string", "null"] } } },
    parameters: { type: "object", description: "The normalized chart document." },
    bars: { type: "object", properties: { count: { type: "integer" }, first: { type: ["string", "null"] }, last: { type: ["string", "null"] }, digest: { type: "string" } } },
    warmup: { type: "object", properties: { bars: { type: "integer" }, complete: { type: "boolean" } } },
    evidence_refs: { type: "array", items: { type: "object", properties: { type: { type: "string" }, id: { type: "string" } } } },
    sealed: { type: ["object", "null"], properties: { practice_session_id: { type: "string" }, cursor: iso } },
    shield: { type: "boolean" },
  },
} as const;

export const CHARTS_OPENAPI_PATHS: Record<string, unknown> = {
  "/charts/render": {
    post: {
      operationId: "renderChart", summary: "Render a portable SVG chart from archived candles", "x-mogmine-scope": "read",
      description: "Read-only computation (a save target needs write scope). Send Accept: application/json to receive the SVG, layout telemetry and the render manifest inside the standard envelope instead of image/svg+xml. Agent loop: render, read telemetry.warnings, fix at most one framing problem, render again.",
      requestBody: { required: true, content: json(CHART_DOCUMENT_SCHEMA) },
      responses: {
        "200": {
          description: "The chart. image/svg+xml by default; {ok, data:{svg, bars, telemetry, manifest, png_base64?, preview_unavailable?, attachment_id?, redraw?}} with Accept: application/json.",
          content: { "image/svg+xml": { schema: { type: "string" } }, ...json(ref("Ok")) },
        },
        "401": err("Missing or invalid key."), "403": err("The key lacks read scope, or save was requested without write scope."),
        "404": err("No archived bars in that window, or no such trade_id / practice_session_id."), "422": err("The chart document is invalid."),
        "429": err("Rate limited."), "500": err("Unexpected error."), "503": err("The agent API is off, market data is unavailable, or saving charts is not wired yet."),
      },
    },
  },
};
