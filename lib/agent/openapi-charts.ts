// RM-X4: the OpenAPI path for the SVG chart renderer. The lead merges CHARTS_OPENAPI_PATHS into lib/agent/openapi.ts.
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: Record<string, unknown>) => ({ "application/json": { schema } });
const err = (description: string) => ({ description, content: json(ref("Error")) });
const price = { type: "number", exclusiveMinimum: 0 };
const iso = { type: "string", format: "date-time" };

export const CHART_DOCUMENT_SCHEMA = {
  type: "object", additionalProperties: false, required: ["symbol", "timeframe", "from", "to", "width", "height", "layers"],
  description: "What to show. Every coordinate is computed from archived candles for symbol, timeframe and window; the document carries no OHLC.",
  properties: {
    symbol: { type: "string", example: "MES" }, timeframe: { type: "string", enum: ["1m", "5m", "15m"] },
    from: { ...iso, description: "Inclusive UTC start." }, to: { ...iso, description: "Exclusive UTC end. At most 5 days after from." },
    width: { type: "integer", minimum: 200, maximum: 2400 }, height: { type: "integer", minimum: 120, maximum: 1600 },
    theme: { type: "string", enum: ["dark", "light"], default: "dark" }, title: { type: "string", maxLength: 120 },
    layers: {
      type: "object", additionalProperties: false,
      properties: {
        candles: { type: "boolean", default: true },
        volume: { oneOf: [{ type: "string", enum: ["overlay", "pane"] }, { type: "boolean", enum: [false] }] },
        vwap: { type: "boolean", description: "Session-anchored VWAP (needs real volume)." },
        ema: { type: "array", maxItems: 6, items: { type: "integer", minimum: 2, maximum: 400 } },
        levels: { type: "array", maxItems: 50, items: { type: "object", required: ["price", "label", "role"], properties: { price, label: { type: "string" }, role: { type: "string", enum: ["resistance", "support", "adr", "neutral"] } } } },
        shelves: { type: "array", maxItems: 50, items: { type: "object", required: ["low", "high", "label"], properties: { low: price, high: price, label: { type: "string" }, constituents: { type: "array", maxItems: 20, items: { type: "string" } } } } },
        positions: { type: "array", maxItems: 20, items: { type: "object", required: ["entry", "side", "entry_at"], properties: { entry: price, stop: price, target: price, exit: price, side: { type: "string", enum: ["long", "short"] }, entry_at: iso, exit_at: iso } } },
        annotations: { type: "array", maxItems: 50, items: { type: "object", required: ["at", "price", "text"], properties: { at: iso, price, text: { type: "string", maxLength: 120 } } } },
      },
    },
  },
} as const;

export const CHARTS_OPENAPI_PATHS: Record<string, unknown> = {
  "/charts/render": {
    post: {
      operationId: "renderChart", summary: "Render a portable SVG chart from archived candles", "x-mogmine-scope": "read",
      description: "Read-only computation. Send Accept: application/json to receive the SVG inside the standard envelope instead of image/svg+xml.",
      requestBody: { required: true, content: json(CHART_DOCUMENT_SCHEMA) },
      responses: {
        "200": {
          description: "The chart. image/svg+xml by default; {ok, data:{svg, bars}} with Accept: application/json.",
          content: { "image/svg+xml": { schema: { type: "string" } }, ...json(ref("Ok")) },
        },
        "401": err("Missing or invalid key."), "403": err("The key lacks read scope."),
        "404": err("No archived bars in that window."), "422": err("The chart document is invalid."),
        "429": err("Rate limited."), "500": err("Unexpected error."), "503": err("The agent API is off or market data is unavailable."),
      },
    },
  },
};
