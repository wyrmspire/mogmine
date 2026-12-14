// Comparative investigation specimen consumer (docs/38). Read-only.
//
// MogMine consumes MogMech investigation results as one structured JSON
// document (`mogmine.investigation.v1`), not as scalar skill outputs:
// premise transitions, both exit lenses with their divergence intervals,
// level-contact episodes, and target obstacles travel together with the
// exact settings and evidence that produced them, so an investigation can
// be re-read and reproduced later.
//
// Boundaries enforced here, not by convention:
// - synthetic/dev specimens only; a journal reference is refused outright
//   (real-journal investigations need their own authorization);
// - the decision picture contains only bars closed by decision time and
//   levels known by then -- after-entry bars live in `observation`,
//   labelled hindsight, and are never painted;
// - no verdict: a document declaring a better/winning lens is refused.
//   Both lenses are reported; judgment stays with the trader;
// - clocks agree (Astra harm 10): every required time is finite, ISO
//   and epoch-ms forms of the same instant agree, bars last exactly
//   the stated timeframe and run in order without overlap, picture
//   bars open and close by decision time, observation bars open at
//   or after it.  Malformed/contradictory clocks refuse, never parse
//   as NaN comparisons that quietly pass.

export interface InvestigationBar {
  index: number;
  open_at: string;
  known_at: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export interface InvestigationLevel {
  name: string;
  price: number;
  known_at_ms: number;
  known_at: string;
  frozen: boolean;
  source: string;
  session_scope: string;
}

export interface LensExit {
  index: number;
  known_at_ms: number;
  trigger_price: number;
  close_price: number;
  distance_from_anchor_pts: number;
  giveback_pts: number;
  reason: string;
}

export interface Investigation {
  schema: "mogmine.investigation.v1";
  id: string;
  specimen_kind: "synthetic_dev";
  read_only: true;
  journal_ref: null;
  title: string;
  trade_shape: {
    instrument: string;
    timeframe: string;
    side: "long" | "short";
    entry: number;
    stop: number;
    risk_pts: number;
    tick_pts: number;
    note: string;
  };
  decision: { at: string; at_ms: number; label: string };
  picture: { kind: "decision_time"; note: string; bars: InvestigationBar[]; levels: InvestigationLevel[] };
  observation: { kind: "after_entry_hindsight"; note: string; bars: InvestigationBar[] };
  settings: {
    premise: Record<string, unknown>;
    exit_lenses: Record<string, unknown>;
    level_contact: Record<string, unknown>;
    target: Record<string, unknown>;
  };
  results: {
    premise: {
      premise: Record<string, unknown>;
      final_state: string;
      transitions: { from_state: string; to_state: string; index: number; known_at_ms: number; reason: string }[];
      states: Record<string, unknown>[];
      cant_tell: string[];
    };
    exit_lenses: {
      kind: string;
      bar_delta: number | null;
      geometry_delta_pts: number | null;
      divergence: { start_index: number; end_index: number; exited_lens: string; still_in_lens: string }[];
      cant_tell: string[];
      structural: { exit: LensExit | null; states: Record<string, unknown>[]; cant_tell: string[] };
      statistical: { exit: LensExit | null; states: Record<string, unknown>[]; cant_tell: string[] };
    };
    level_contact: {
      level: InvestigationLevel;
      from_side: string;
      episodes: Record<string, unknown>[];
      states: Record<string, unknown>[];
      cant_tell: string[];
    }[];
    target: {
      price: number | null;
      source: string;
      level_name: string | null;
      reward_pts: number | null;
      reward_r: number | null;
      obstacles_in_path: {
        name: string; price: number; distance_pts: number; distance_r: number; reason_excluded: string;
      }[];
      reason: string;
      target_semantics: string;
      eligibility_policy: string;
      cant_tell_reasons: string[];
    };
  };
  evidence: {
    producer: { repo: string; commit: string; modules: string[] };
    tape: string;
    conclusions: string[];
  };
}

export type ParseResult =
  | { ok: true; value: Investigation }
  | { ok: false; errors: string[] };

const VERDICT_KEYS = ["verdict", "better_lens", "winner", "win_rate", "pnl", "pnl_r"];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function findVerdictKeys(v: unknown, path: string, out: string[]): void {
  if (Array.isArray(v)) v.forEach((x, i) => findVerdictKeys(x, `${path}[${i}]`, out));
  else if (isRecord(v)) {
    for (const [k, x] of Object.entries(v)) {
      if (VERDICT_KEYS.includes(k)) out.push(`${path}.${k}`);
      findVerdictKeys(x, `${path}.${k}`, out);
    }
  }
}

function parseTimeMs(v: unknown): number {
  return typeof v === "string" && v ? Date.parse(v) : NaN;
}

/** Bar duration from the stated timeframe ("5m" -> 300000). NaN if unstated. */
function timeframeMs(timeframe: unknown): number {
  const m = typeof timeframe === "string" ? /^(\d+)m$/.exec(timeframe) : null;
  return m ? Number(m[1]) * 60_000 : NaN;
}

function validateBars(
  bars: unknown, path: string, durationMs: number, errors: string[],
): InvestigationBar[] {
  if (!Array.isArray(bars)) {
    errors.push(`${path} must be a sequence of bars`);
    return [];
  }
  let prev: { index: number; openMs: number; knownMs: number } | null = null;
  for (const [i, bar] of bars.entries()) {
    const at = `${path}[${i}]`;
    if (!isRecord(bar)) { errors.push(`${at} must be a bar object`); continue; }
    const openMs = parseTimeMs(bar.open_at);
    const knownMs = parseTimeMs(bar.known_at);
    if (!Number.isFinite(openMs)) errors.push(`${at}.open_at must be a finite time`);
    if (!Number.isFinite(knownMs)) errors.push(`${at}.known_at must be a finite time`);
    if (!Number.isInteger(bar.index)) errors.push(`${at}.index must be an integer`);
    if (Number.isFinite(openMs) && Number.isFinite(knownMs)) {
      if (knownMs <= openMs)
        errors.push(`${at} closes at or before it opens`);
      else if (Number.isFinite(durationMs) && knownMs - openMs !== durationMs)
        errors.push(`${at} duration ${knownMs - openMs}ms does not match the stated timeframe`);
      if (prev && Number.isFinite(prev.openMs)) {
        if (openMs <= prev.openMs || knownMs <= prev.knownMs)
          errors.push(`${at} is out of order after ${path}[${i - 1}]`);
        else if (openMs < prev.knownMs)
          errors.push(`${at} overlaps the previous bar`);
      }
    }
    if (prev && Number.isInteger(bar.index) && (bar.index as number) <= prev.index)
      errors.push(`${at}.index is out of order`);
    prev = { index: bar.index as number, openMs, knownMs };
  }
  return bars as InvestigationBar[];
}

function validateLevelTime(level: unknown, path: string, errors: string[]): number {
  if (!isRecord(level)) { errors.push(`${path} must be a level object`); return NaN; }
  const ms = level.known_at_ms;
  const isoMs = parseTimeMs(level.known_at);
  if (!Number.isFinite(ms)) errors.push(`${path}.known_at_ms must be a finite epoch ms`);
  if (!Number.isFinite(isoMs)) errors.push(`${path}.known_at must be a finite time`);
  if (Number.isFinite(ms) && Number.isFinite(isoMs) && ms !== isoMs)
    errors.push(`${path} known_at and known_at_ms disagree`);
  return Number.isFinite(ms) ? (ms as number) : NaN;
}

/** Validate an investigation document. Refuses, never repairs. */
export function parseInvestigation(input: unknown): ParseResult {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ["document must be a JSON object"] };
  const doc = input as unknown as Investigation;

  if (doc.schema !== "mogmine.investigation.v1") errors.push("schema must be mogmine.investigation.v1");
  if (doc.specimen_kind !== "synthetic_dev")
    errors.push("specimen_kind must be synthetic_dev (real-journal investigations are not accepted here)");
  if (doc.read_only !== true) errors.push("read_only must be true");
  if (doc.journal_ref !== null) errors.push("journal_ref must be null: no real journal entry may be attached");
  if (!doc.trade_shape?.instrument || !doc.trade_shape?.timeframe)
    errors.push("trade_shape needs instrument and timeframe");
  if (doc.trade_shape?.side !== "long" && doc.trade_shape?.side !== "short")
    errors.push("trade_shape.side must be long or short");
  const durationMs = timeframeMs(doc.trade_shape?.timeframe);
  if (!Number.isFinite(durationMs) || durationMs <= 0)
    errors.push("trade_shape.timeframe must state a bar duration like 5m");
  const decisionMs = doc.decision?.at_ms;
  if (!Number.isFinite(decisionMs)) errors.push("decision.at_ms must be a finite epoch ms");
  const decisionIsoMs = parseTimeMs(doc.decision?.at);
  if (!Number.isFinite(decisionIsoMs)) errors.push("decision.at must be a finite time");
  if (Number.isFinite(decisionMs) && Number.isFinite(decisionIsoMs) && decisionMs !== decisionIsoMs)
    errors.push("decision.at and decision.at_ms disagree");

  // Decision-time truthfulness: nothing in the picture may be known later,
  // and no picture bar may open at/after the decision it informs.
  if (doc.picture?.kind !== "decision_time") errors.push("picture.kind must be decision_time");
  const pictureBars = validateBars(doc.picture?.bars, "picture.bars", durationMs, errors);
  for (const bar of pictureBars) {
    if (parseTimeMs(bar.known_at) > decisionMs)
      errors.push(`picture bar ${bar.index} is known after decision time (future leak)`);
    if (parseTimeMs(bar.open_at) >= decisionMs)
      errors.push(`picture bar ${bar.index} opens at or after decision time`);
  }
  if (!Array.isArray(doc.picture?.levels)) errors.push("picture.levels must be a sequence");
  for (const [i, level] of (doc.picture?.levels ?? []).entries()) {
    const knownMs = validateLevelTime(level, `picture.levels[${i}]`, errors);
    if (knownMs > decisionMs)
      errors.push(`picture level ${level.name} is known after decision time (future leak)`);
  }
  if (doc.observation?.kind !== "after_entry_hindsight")
    errors.push("observation.kind must be after_entry_hindsight");
  const observationBars = validateBars(doc.observation?.bars, "observation.bars", durationMs, errors);
  for (const bar of observationBars) {
    if (parseTimeMs(bar.known_at) <= decisionMs)
      errors.push(`observation bar ${bar.index} closes by decision time; it belongs in the picture`);
    if (parseTimeMs(bar.open_at) < decisionMs)
      errors.push(`observation bar ${bar.index} opens before decision time; it straddles the cutoff`);
  }
  const lastPicture = pictureBars[pictureBars.length - 1];
  const firstObservation = observationBars[0];
  if (lastPicture && firstObservation
      && parseTimeMs(firstObservation.open_at) < parseTimeMs(lastPicture.known_at))
    errors.push("observation bars overlap the decision picture");

  // Settings and evidence are part of the result, not metadata to drop.
  for (const key of ["premise", "exit_lenses", "level_contact", "target"] as const) {
    if (!isRecord(doc.settings?.[key]) || Object.keys(doc.settings[key]).length === 0)
      errors.push(`settings.${key} must preserve the dials used`);
  }
  if (!doc.evidence?.producer?.commit || !doc.evidence?.tape)
    errors.push("evidence must name the producer commit and the tape");

  // Structured results beyond scalars: sequences and episodes, both lenses.
  if (!Array.isArray(doc.results?.premise?.transitions))
    errors.push("results.premise.transitions must be a sequence");
  const lenses = doc.results?.exit_lenses;
  if (!lenses?.structural || !lenses?.statistical || !Array.isArray(lenses?.divergence))
    errors.push("results.exit_lenses must carry both lenses and divergence intervals");
  if (!Array.isArray(doc.results?.level_contact) || doc.results.level_contact.length === 0)
    errors.push("results.level_contact must carry at least one contact report");
  if (!Array.isArray(doc.results?.target?.obstacles_in_path))
    errors.push("results.target.obstacles_in_path must be disclosed (possibly empty)");
  for (const [i, t] of (doc.results?.premise?.transitions ?? []).entries())
    if (!Number.isFinite(t?.known_at_ms))
      errors.push(`results.premise.transitions[${i}].known_at_ms must be a finite epoch ms`);
  for (const lensName of ["structural", "statistical"] as const) {
    const exit = lenses?.[lensName]?.exit;
    if (exit != null && !Number.isFinite(exit.known_at_ms))
      errors.push(`results.exit_lenses.${lensName}.exit.known_at_ms must be a finite epoch ms`);
  }
  for (const [i, report] of (doc.results?.level_contact ?? []).entries())
    validateLevelTime(report?.level, `results.level_contact[${i}].level`, errors);
  const targetPrice = doc.results?.target?.price;
  if (targetPrice !== null && !Number.isFinite(targetPrice))
    errors.push("results.target.price must be finite or null (absent target)");

  const verdicts: string[] = [];
  findVerdictKeys(input, "$", verdicts);
  for (const path of verdicts) errors.push(`${path}: verdict/P&L fields are not part of an observation`);

  return errors.length ? { ok: false, errors } : { ok: true, value: doc };
}

/** Plain-words comparison. Reports what each lens did; never which is better. */
export function summarizeInvestigation(inv: Investigation): string[] {
  const { premise, exit_lenses: lenses, level_contact: contact, target } = inv.results;
  const lines: string[] = [
    `${inv.decision.label} — synthetic specimen, read-only, no journal entry.`,
    `Premise: ${premise.transitions.map((t) => `${t.from_state} → ${t.to_state} (bar ${t.index})`).join(", ")}; final ${premise.final_state}.`,
  ];
  const fmt = (name: string, exit: LensExit | null) =>
    exit
      ? `${name} lens exits bar ${exit.index} at close ${exit.close_price} (trigger ${exit.trigger_price}): ${exit.reason}.`
      : `${name} lens never exits on this tape.`;
  lines.push(fmt("Structural", lenses.structural.exit));
  lines.push(fmt("Statistical", lenses.statistical.exit));
  lines.push(
    `Lens diff: ${lenses.kind}` +
      (lenses.bar_delta ? ` (statistical ${lenses.bar_delta > 0 ? "+" : ""}${lenses.bar_delta} bars vs structural)` : "") +
      ".",
  );
  for (const iv of lenses.divergence)
    lines.push(`Bars ${iv.start_index}–${iv.end_index}: ${iv.exited_lens} already out, ${iv.still_in_lens} still in.`);
  for (const report of contact)
    for (const ep of report.episodes)
      lines.push(
        `Contact at ${report.level.name} ${report.level.price} from ${report.from_side}: ${String(ep.outcome)} ` +
          `(first touch bar ${String(ep.first_touch_index)}, closes beyond ${String(ep.closes_beyond)}, ` +
          `wick penetration ${String(ep.max_penetration_wick_pts)} pts).`,
      );
  lines.push(
    target.price === null
      ? `Target: can't tell — ${target.reason}.`
      : `Target: ${target.level_name ?? target.source} at ${target.price} (${target.reward_r}R, ${target.target_semantics}); ` +
          `eligibility: ${target.eligibility_policy}.`,
  );
  for (const o of target.obstacles_in_path)
    lines.push(`Obstacle in path: ${o.name} at ${o.price} (${o.distance_pts} pts, ${o.distance_r}R) — ${o.reason_excluded}.`);
  const cantTell = [
    ...premise.cant_tell, ...lenses.cant_tell,
    ...contact.flatMap((c) => c.cant_tell), ...target.cant_tell_reasons,
  ];
  for (const reason of cantTell) lines.push(`Can't tell: ${reason}`);
  return lines;
}

/**
 * Decision-time picture as SVG: pre-decision candles only, the position
 * box behind them (entry→target / entry→stop), obstacle and level lines
 * hairline-dashed with tiny labels at the left. No after-entry bars, no
 * excursion readouts -- the candles show the run.
 */
export function renderDecisionPictureSvg(inv: Investigation, width = 720, height = 360): string {
  const bars = inv.picture.bars;
  const { entry, stop, side } = inv.trade_shape;
  // Absent target stays absent: never replaced with entry (harm 10).
  const targetPrice = inv.results.target.price;
  const prices = [
    ...bars.flatMap((b) => [b.high, b.low]), entry, stop,
    ...(targetPrice === null ? [] : [targetPrice]),
    ...inv.picture.levels.map((l) => l.price),
  ];
  const lo = Math.min(...prices) - 2;
  const hi = Math.max(...prices) + 2;
  const padL = 64, padR = 56, padT = 28, padB = 22;
  const x = (i: number) => padL + ((i + 0.5) / (bars.length + 2)) * (width - padL - padR);
  const y = (p: number) => padT + ((hi - p) / (hi - lo)) * (height - padT - padB);
  const slot = (width - padL - padR) / (bars.length + 2);
  const boxX = x(bars.length - 1);
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">`,
    `<rect width="${width}" height="${height}" fill="#101418"/>`,
    `<text x="${padL}" y="18" fill="#c8d0d8" font-size="12" font-family="monospace">${esc(inv.decision.label)} · ${side} ${entry} · stop ${stop}${targetPrice === null ? " · target can't tell" : ` · target ${targetPrice}`}</text>`,
    // Position box behind candles: muted opaque washes.  Reward wash
    // only when a target exists; risk wash follows the supplied side
    // (stop above entry on a short, below on a long).
    ...(targetPrice === null ? [] : [
      `<rect x="${boxX}" y="${y(Math.max(entry, targetPrice))}" width="${slot * 2}" height="${Math.abs(y(entry) - y(targetPrice))}" fill="#2e5d43"/>`,
    ]),
    `<rect x="${boxX}" y="${y(Math.max(entry, stop))}" width="${slot * 2}" height="${Math.abs(y(entry) - y(stop))}" fill="#6d3436"/>`,
  ];
  for (const level of inv.picture.levels) {
    const obstacle = inv.results.target.obstacles_in_path.some((o) => o.name === level.name);
    parts.push(
      `<line x1="${padL}" x2="${width - padR}" y1="${y(level.price)}" y2="${y(level.price)}" ` +
        `stroke="${obstacle ? "#c9a227" : "#7a8794"}" stroke-width="1" stroke-dasharray="4 3"/>`,
      `<text x="4" y="${y(level.price) + 3}" fill="#9aa7b1" font-size="9" font-family="monospace">${esc(level.name)} ${level.price}</text>`,
    );
  }
  bars.forEach((bar, i) => {
    const up = bar.close >= bar.open;
    const color = up ? "#7fb069" : "#c1666b";
    parts.push(
      `<line x1="${x(i)}" x2="${x(i)}" y1="${y(bar.high)}" y2="${y(bar.low)}" stroke="${color}" stroke-width="1"/>`,
      `<rect x="${x(i) - slot * 0.3}" y="${y(Math.max(bar.open, bar.close))}" width="${slot * 0.6}" ` +
        `height="${Math.max(1, Math.abs(y(bar.open) - y(bar.close)))}" fill="${color}"/>`,
    );
  });
  parts.push(
    `<line x1="${boxX}" x2="${boxX}" y1="${padT}" y2="${height - padB}" stroke="#c8d0d8" stroke-width="1" stroke-dasharray="2 3"/>`,
    `<text x="${width - 8}" y="${height - 6}" text-anchor="end" fill="#9aa7b1" font-size="9" font-family="monospace">decision — nothing after this is painted</text>`,
    `</svg>`,
  );
  return parts.join("\n");
}
