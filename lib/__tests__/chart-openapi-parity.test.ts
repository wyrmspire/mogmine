// docs/42 gap 4: the OpenAPI chart schema must describe every field the
// validator accepts, so a CLI wrapping the API is never silently behind the
// document. Parity is mechanical: schema keys vs the validator's own lists.
import test from "node:test";
import assert from "node:assert/strict";
import { CHART_DOCUMENT_SCHEMA } from "../agent/openapi-charts.ts";
import { CHART_DOCUMENT_KEYS, CHART_LAYER_KEYS } from "../chart-svg/document.ts";

type Schema = {
  properties?: Record<string, Schema>;
  items?: Schema;
  oneOf?: Schema[];
};
const schema = CHART_DOCUMENT_SCHEMA as unknown as Schema;
const props = schema.properties ?? {};
const sorted = (xs: Iterable<string>) => [...xs].sort();

test("OpenAPI top-level keys = validator keys + request extras preview/save/previous", () => {
  assert.deepEqual(sorted(Object.keys(props)), sorted([...CHART_DOCUMENT_KEYS, "preview", "save", "previous"]));
});

test("OpenAPI layer keys = validator layer keys", () => {
  assert.deepEqual(sorted(Object.keys(props.layers?.properties ?? {})), sorted(CHART_LAYER_KEYS));
});

test("scenario causal fields are described, not just accepted", () => {
  for (const key of ["decision_at", "forming_bar_elapsed_minutes", "levels_at", "level_keys", "cluster_shelves"]) {
    assert.ok(props[key], `missing ${key}`);
  }
  for (const key of ["vwap_bands", "weekly_vwap", "overnight_vwap", "value_area", "opening_range", "settlement_zone", "settlement_half_width"]) {
    assert.ok(props.layers?.properties?.[key], `missing layers.${key}`);
  }
});

test("from/to/known_at extents ride on key levels, explicit levels, shelves, level_keys", () => {
  const levelForms = props.layers?.properties?.levels?.items?.oneOf ?? [];
  assert.equal(levelForms.length, 2);
  for (const form of levelForms) {
    for (const key of ["from", "to", "known_at"]) assert.ok(form.properties?.[key], `level form missing ${key}`);
  }
  const shelf = props.layers?.properties?.shelves?.items;
  for (const key of ["from", "to", "known_at"]) assert.ok(shelf?.properties?.[key], `shelf missing ${key}`);
  const keyObjectForm = (props.level_keys?.items?.oneOf ?? []).find((f) => f.properties?.key);
  assert.ok(keyObjectForm, "level_keys object form missing");
  for (const key of ["from", "to", "known_at"]) assert.ok(keyObjectForm.properties?.[key], `level_keys form missing ${key}`);
});
