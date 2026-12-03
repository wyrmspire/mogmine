// MM-W16: the `include` query parameter of GET /records/{type}/{id} (the list endpoint keeps `derived` only).
export const RECORD_INCLUDE_PARAM = {
  name: "include",
  in: "query",
  required: false,
  schema: { type: "string", pattern: "^(derived|excursions)(,(derived|excursions))?$" },
  description:
    "Comma-separated extras. `derived` (trades, accounts): computed fields. `excursions` (trades only): MAE/MFE from archived bars, "
    + "`{ mae_price, mfe_price, mae_points, mfe_points, coverage, timeframe, source: \"archive\", open? }`, or `{ status: \"unavailable\", reason }` "
    + "when bars are missing (the read itself never fails for this). Practice trades never use bars after their pass's replay cursor.",
};
