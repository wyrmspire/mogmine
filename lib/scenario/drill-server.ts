// Scenario drill, server side (docs/39, docs/43). Local-only: it needs MOGMINE_SCENARIO_BARS (a 1m bar file on this
// machine) and refuses to run on Vercel. Answers go to an append-only file of their own: no journal,
// no database. The save contract is docs/43's (hash-chained revisions, retry-safe, no reveal without a saved answer),
// so moving to the prepared tables later changes this file only.
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Candle } from "../trades.ts";
import { aggregate, buildCard, buildDeck, hiddenBars, nextHour, parseAnswer, replayAnswer } from "./drill.ts";
import type { DrillAnswer, DrillCard, DrillLevel, DrillResult } from "./drill.ts";
import { appendRevision, canonicalSha256, revealGate } from "./persistence.ts";
import type { ScenarioRevision } from "./persistence.ts";

/** Bars from this instant on are held back for honest testing later and never shown (2026-08-31). */
const HELD_BACK_FROM = Date.parse("2026-08-30T22:00:00Z");

export interface DrillProgress { answered: number; total: number }
export type NextCard = { card: DrillCard | null; progress: DrillProgress };
export interface DrillReveal {
  answer: DrillAnswer; result: DrillResult; hidden5: Candle[]; hour: { up: number; down: number } | null;
  /** Corrections in the order they landed. The original answer above never changes. */
  corrections: DrillAnswer[];
}
export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };

type Env = Record<string, string | undefined>;
export const drillEnabled = (env: Env = process.env): boolean => Boolean(env.MOGMINE_SCENARIO_BARS) && !env.VERCEL;

/** Reads `[[openMs, open, high, low, close, volume], ...]`, sorted, and drops the held-back stretch. */
export function parseBars(text: string): Candle[] {
  const rows = JSON.parse(text) as unknown;
  if (!Array.isArray(rows)) throw new Error("The bar file must be a list of bars.");
  const out: Candle[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6 || !row.every((v) => typeof v === "number" && Number.isFinite(v))) throw new Error("The bar file has a bad row.");
    const [time, open, high, low, close, volume] = row as number[];
    if (time >= HELD_BACK_FROM) continue;
    if (out.length && time <= out[out.length - 1].time) throw new Error("The bar file is out of order.");
    out.push({ time, open, high, low, close, volume });
  }
  return out;
}

export class DrillDesk {
  private bars: Candle[];
  private deck: Array<{ id: string; at: number; levels: DrillLevel[] }>;
  private file: string;
  constructor(bars: Candle[], file: string) {
    this.bars = bars;
    this.file = file;
    this.deck = buildDeck(bars);
  }

  private chains(): Map<string, ScenarioRevision[]> {
    const map = new Map<string, ScenarioRevision[]>();
    if (!existsSync(/* turbopackIgnore: true */ this.file)) return map;
    for (const line of readFileSync(/* turbopackIgnore: true */ this.file, "utf8").split("\n")) {
      if (!line) continue;
      let rev: ScenarioRevision;
      // A line a crash cut short was never confirmed as saved, so that card is simply still unanswered.
      try { rev = JSON.parse(line) as ScenarioRevision; } catch { continue; }
      map.set(rev.scenarioId, [...(map.get(rev.scenarioId) ?? []), rev]);
    }
    return map;
  }

  /** Writes one line and waits until it is on disk. */
  private write(rev: ScenarioRevision) {
    mkdirSync(dirname(this.file), { recursive: true });
    const cut = existsSync(/* turbopackIgnore: true */ this.file) && !/(^|\n)$/.test(readFileSync(/* turbopackIgnore: true */ this.file, "utf8"));
    const fd = openSync(/* turbopackIgnore: true */ this.file, "a");
    try {
      writeSync(fd, `${cut ? "\n" : ""}${JSON.stringify(rev)}\n`);
      fsyncSync(fd);
    } finally { closeSync(fd); }
  }

  private card(id: string): DrillCard | null {
    const entry = this.deck.find((d) => d.id === id);
    return entry ? buildCard(this.bars, entry.id, entry.at, entry.levels) : null;
  }

  next(): NextCard {
    const chains = this.chains();
    const open = this.deck.filter((d) => revealGate(chains.get(d.id) ?? []).allowed === false);
    return { card: open.length ? this.card(open[0].id) : null, progress: { answered: this.deck.length - open.length, total: this.deck.length } };
  }

  /** Saves the first answer for a card. Sending the same request again is safe; changing the answer later is refused. */
  answer(id: string, requestId: string, raw: unknown): Reply<{ replayed: boolean }> {
    const card = this.card(id);
    if (!card) return { ok: false, error: "That card doesn't exist." };
    const parsed = parseAnswer(raw);
    if (!parsed.ok) return parsed;
    const chain = this.chains().get(id) ?? [];
    const retry = chain.some((r) => r.requestId === requestId);
    if (!retry && revealGate(chain).allowed) return { ok: false, error: "This card already has an answer." };
    const saved = appendRevision(chain, {
      scenarioId: id, expectedRevision: chain.length, requestId, kind: "response",
      payload: { ...parsed.value, card_sha256: canonicalSha256(card), decision_at: card.decisionAt, last_price: card.lastPrice },
    });
    if (!saved.ok) return { ok: false, error: saved.message };
    if (!saved.replayed) this.write(saved.revision);
    return { ok: true, value: { replayed: saved.replayed } };
  }

  /**
   * A correction after the reveal: appended as a new response revision naming
   * the revision it corrects (docs/44, correction travels). The original
   * answer stays first in the chain and keeps gating the reveal; retrying the
   * same request replays instead of correcting the correction.
   */
  correct(id: string, requestId: string, raw: unknown): Reply<{ replayed: boolean; revision: number; correctsRevision: number }> {
    const card = this.card(id);
    if (!card) return { ok: false, error: "That card doesn't exist." };
    const parsed = parseAnswer(raw);
    if (!parsed.ok) return parsed;
    const chain = this.chains().get(id) ?? [];
    if (!revealGate(chain).allowed) return { ok: false, error: "Answer first — a correction comes after your first answer." };
    const prior = chain.find((r) => r.requestId === requestId);
    const latest = [...chain].reverse().find((r) => r.kind === "response")!;
    const correctsRevision = typeof prior?.payload.corrects_revision === "number"
      ? prior.payload.corrects_revision : latest.revision;
    const saved = appendRevision(chain, {
      scenarioId: id, expectedRevision: chain.length, requestId, kind: "response",
      payload: { ...parsed.value, card_sha256: canonicalSha256(card), decision_at: card.decisionAt, last_price: card.lastPrice, corrects_revision: correctsRevision },
    });
    if (!saved.ok) return { ok: false, error: saved.message };
    if (!saved.replayed) this.write(saved.revision);
    return { ok: true, value: { replayed: saved.replayed, revision: saved.revision.revision, correctsRevision } };
  }

  /** What happened next. Refused until an answer is on disk. */
  reveal(id: string): Reply<DrillReveal> {
    const card = this.card(id);
    if (!card) return { ok: false, error: "That card doesn't exist." };
    const chain = this.chains().get(id) ?? [];
    const gate = revealGate(chain);
    if (!gate.allowed) return { ok: false, error: "Answer first, then you can see what happened." };
    const parsed = parseAnswer(chain[gate.responseRevision - 1].payload);
    if (!parsed.ok) return parsed;
    const corrections: DrillAnswer[] = [];
    for (const rev of chain) {
      if (rev.kind !== "response" || typeof rev.payload.corrects_revision !== "number") continue;
      const fixed = parseAnswer(rev.payload);
      if (!fixed.ok) return fixed;
      corrections.push(fixed.value);
    }
    const hidden = hiddenBars(this.bars, card.decisionAt);
    return { ok: true, value: { answer: parsed.value, result: replayAnswer(parsed.value, hidden, card.lastPrice), hidden5: aggregate(hidden, 5), hour: nextHour(hidden, card.lastPrice), corrections } };
  }
}

let desk: DrillDesk | null = null;
/** The one desk for this server. Throws when the drill is not set up here. */
export function drillDesk(): DrillDesk {
  if (!drillEnabled()) throw new Error("The scenario drill is not available here.");
  const source = process.env.MOGMINE_SCENARIO_BARS!;
  desk ??= new DrillDesk(parseBars(readFileSync(/* turbopackIgnore: true */ source, "utf8")), process.env.MOGMINE_SCENARIO_ANSWERS || join(/* turbopackIgnore: true */ dirname(source), "scenario-answers.jsonl"));
  return desk;
}
