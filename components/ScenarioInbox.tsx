"use client";
// Scenario inbox (docs/44/45): imported scenarios awaiting judgment, read
// under the signed-in owner's RLS. The list is identity + revision state
// only; opening a card fetches that row's blind record (the reveal table
// grants authenticated no select at all) and renders it through the same
// chart pair as the local drill, agent proposal stripped (blind-card.ts).
// Until the docs/43 migration is applied the table does not exist and this
// says so plainly (honest badge, fail closed) instead of an empty inbox.
// Answering appends a hash-chained response revision through the docs/43
// RPC (answer-submit.ts builds the CLI/API-identical payload); a second
// answer is a correction naming the first, never an edit. Only then does
// the reveal button appear: it calls the seal RPC, which refuses in the
// database until that durable response exists, and the returned outcome
// is pin-checked before anything renders (reveal-view.ts). Under the
// opened seal, the review form (ScenarioReviewForm.tsx) appends the
// learning half as a `review` revision pinned to that answer and seal.
// Above the answer form, the after-page record (ScenarioRecord.tsx) reads
// the chain back so an answered card shows his call, corrections and
// review in order — his words only, never the sealed outcome.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  appendErrorMessage, appendRevisionArgs, buildAnswerPayload,
  lastResponseRevision, parseAppendReceipt,
} from "@/lib/scenario/answer-submit";
import type { AnswerAction } from "@/lib/scenario/answer-submit";
import { blindToDrillCard } from "@/lib/scenario/blind-card";
import { canonicalJson, canonicalSha256Hex } from "@/lib/scenario/canonical";
import { aftermathPicture, cardPicture } from "@/lib/scenario/drill-chart";
import { DRILL_TICK, startingGeometry } from "@/lib/scenario/drill";
import type { DrillCard } from "@/lib/scenario/drill";
import { groupInbox, revisionLabel, rowsToInboxItems } from "@/lib/scenario/inbox-view";
import type { ScenarioInboxItem } from "@/lib/scenario/inbox-view";
import { parseRevealReceipt, revealErrorMessage } from "@/lib/scenario/reveal-view";
import { ScenarioRecordView } from "./ScenarioRecord";
import { ScenarioResearchPrompt } from "./ScenarioResearchPrompt";
import { ScenarioReviewForm } from "./ScenarioReviewForm";
import type { RevealView } from "@/lib/scenario/reveal-view";

type State =
  | { kind: "loading" }
  | { kind: "unavailable"; message: string }
  | { kind: "ready"; items: ScenarioInboxItem[] };

type OpenState =
  | { kind: "loading" }
  | { kind: "refused"; message: string }
  // correctsRevision: last response revision a new answer corrects, null
  // when unanswered, undefined when the revision list couldn't be trusted
  // (card renders, answering stays closed rather than guessing the link).
  | { kind: "card"; card: DrillCard; correctsRevision: number | null | undefined };

const clock = (ms: number) => new Date(ms).toLocaleString("en-US", {
  timeZone: "America/Chicago", weekday: "short", month: "short", day: "numeric",
  hour: "numeric", minute: "2-digit",
});

export function ScenarioInbox() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [openId, setOpenId] = useState<string | null>(null);
  const [open, setOpen] = useState<OpenState | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const { getBrowserSupabaseClient } = await import("@/lib/persistence/supabase-client");
        const db = getBrowserSupabaseClient();
        const { data, error } = await db.from("mogmine_scenarios")
          .select("id,decision_id,policy_version,blind_sha256,current_revision,created_at")
          .order("created_at", { ascending: false }).limit(50);
        if (!live) return;
        if (error) {
          setState({ kind: "unavailable", message: "Scenario storage isn't live yet — the prepared migration hasn't been applied, so imported scenarios can't be listed here." });
          return;
        }
        const items = rowsToInboxItems(data);
        setState(items
          ? { kind: "ready", items }
          : { kind: "unavailable", message: "A stored scenario row is malformed, so the inbox is hidden rather than guessed at." });
      } catch {
        if (live) setState({ kind: "unavailable", message: "Scenario storage isn't reachable from this session." });
      }
    })();
    return () => { live = false; };
  }, []);

  const toggle = async (item: ScenarioInboxItem) => {
    if (openId === item.id) { setOpenId(null); setOpen(null); return; }
    setOpenId(item.id);
    setOpen({ kind: "loading" });
    try {
      const { getBrowserSupabaseClient } = await import("@/lib/persistence/supabase-client");
      const db = getBrowserSupabaseClient();
      const { data, error } = await db.from("mogmine_scenarios")
        .select("blind").eq("id", item.id).single();
      if (error || !data) {
        setOpen({ kind: "refused", message: "That card couldn't be loaded from storage." });
        return;
      }
      const card = blindToDrillCard(item.id, (data as { blind: unknown }).blind);
      if (!card) {
        setOpen({ kind: "refused", message: "That stored card is malformed or carries outcome data, so it stays closed rather than rendering a guess." });
        return;
      }
      const revisions = await db.from("mogmine_scenario_revisions")
        .select("revision,kind").eq("scenario_id", item.id)
        .order("revision", { ascending: true }).limit(200);
      setOpen({
        kind: "card", card,
        correctsRevision: revisions.error ? undefined : lastResponseRevision(revisions.data),
      });
    } catch {
      setOpen({ kind: "refused", message: "That card couldn't be loaded from this session." });
    }
  };

  return (
    <section className="scn-inbox" aria-label="Scenario inbox">
      <div className="scn-head">
        <h1>Inbox</h1>
        <span>{state.kind === "ready"
          ? `${state.items.filter((i) => i.awaitingJudgment).length} awaiting judgment`
          : "imported scenarios"}</span>
      </div>
      {state.kind === "loading" && <p className="scn-inbox-note">Loading…</p>}
      {state.kind === "unavailable" && <p className="scn-inbox-note">{state.message}</p>}
      {state.kind === "ready" && state.items.length === 0 && (
        <p className="scn-inbox-note">Nothing imported yet. An agent export lands here as a card awaiting your call.</p>
      )}
      {state.kind === "ready" && groupInbox(state.items).map((group) => (
        <div key={group.label} className="scn-inbox-group">
          <h2>{group.label}</h2>
          <ul>
            {group.items.map((item) => (
              <li key={item.id}>
                <span className="scn-inbox-id">{item.decisionId}</span>
                <span>{revisionLabel(item)}</span>
                <span className="scn-inbox-meta">{item.policyVersion} · rev {item.currentRevision}</span>
                <button type="button" className="scn-inbox-open" onClick={() => toggle(item)}>
                  {openId === item.id ? "Close card" : "Open blind card"}
                </button>
                {openId === item.id && open?.kind === "loading" && (
                  <p className="scn-inbox-note">Loading the blind card…</p>
                )}
                {openId === item.id && open?.kind === "refused" && (
                  <p className="scn-inbox-note">{open.message}</p>
                )}
                {openId === item.id && open?.kind === "card" && (
                  <BlindCardView card={open.card} item={item}
                    correctsRevision={open.correctsRevision}
                    onSaved={(revision) => setState((prev) => prev.kind !== "ready" ? prev : {
                      kind: "ready",
                      items: prev.items.map((i) => i.id === item.id
                        ? { ...i, currentRevision: revision, awaitingJudgment: false } : i),
                    })} />
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** The imported card at decision time: 15m over 5m, stacked full-width,
 *  with the answer form under it (your call before any reveal exists). */
function BlindCardView({ card, item, correctsRevision, onSaved }: {
  card: DrillCard; item: ScenarioInboxItem;
  correctsRevision: number | null | undefined; onSaved(revision: number): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    const watch = new ResizeObserver(([entry]) => {
      const w = Math.max(260, Math.floor(entry.contentRect.width));
      setWidth((prev) => (prev === w ? prev : w));
    });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  const pictures = useMemo(() => (width === null ? null : {
    big: cardPicture(card, "15m", width, 230, []),
    entry: cardPicture(card, "5m", width, 320, []),
  }), [card, width]);
  // Last response revision on record; reveal appears only once one exists
  // (undefined = history unreadable, stays closed like answering does).
  const [answered, setAnswered] = useState<number | null | undefined>(correctsRevision);
  // Bumped on every save in this sitting so the record refolds the chain.
  const [recordKey, setRecordKey] = useState(0);
  const saved = (revision: number) => { setRecordKey((k) => k + 1); onSaved(revision); };
  return (
    <div className="scn-inbox-card" ref={ref}>
      <p className="scn-inbox-note">
        MES · decision {clock(card.decisionAt)} CT · last {card.lastPrice.toFixed(2)} ·
        blind card — nothing after the decision is in this picture.
      </p>
      {pictures && (
        <>
          <div className="scn-svg" dangerouslySetInnerHTML={{ __html: pictures.big.svg }} />
          <div className="scn-svg" dangerouslySetInnerHTML={{ __html: pictures.entry.svg }} />
        </>
      )}
      <ScenarioRecordView scenarioId={item.id} refreshKey={recordKey} />
      <AnswerForm card={card} item={item} correctsRevision={correctsRevision}
        onSaved={(revision) => { setAnswered(revision); saved(revision); }} />
      {answered !== null && answered !== undefined && (
        <RevealSection card={card} item={item} width={width} onSaved={saved} />
      )}
    </div>
  );
}

const ANSWER_BUTTONS: Array<[AnswerAction, string]> = [
  ["long", "Long"], ["short", "Short"], ["wait", "Wait"],
  ["no-trade", "No trade"], ["discuss", "Discuss"],
];

/** Your call on the blind card, saved as an append-only response revision.
 *  The same unchanged draft keeps its request id, so pressing save again
 *  after a dropped connection replays instead of double-saving; changing
 *  anything mints a new id. Saving again after a save is a correction. */
function AnswerForm({ card, item, correctsRevision, onSaved }: {
  card: DrillCard; item: ScenarioInboxItem;
  correctsRevision: number | null | undefined; onSaved(revision: number): void;
}) {
  const [action, setAction] = useState<AnswerAction | null>(null);
  const [prices, setPrices] = useState<{ entry: string; stop: string; target: string } | null>(null);
  const [note, setNote] = useState("");
  const [expected, setExpected] = useState(item.currentRevision);
  const [corrects, setCorrects] = useState<number | null | undefined>(correctsRevision);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ revision: number; replayed: boolean } | null>(null);
  const pending = useRef<{ key: string; id: string } | null>(null);

  if (corrects === undefined) {
    return <p className="scn-inbox-note">The answer history for this card couldn&rsquo;t be read, so answering stays closed rather than guessing which answer a correction would name.</p>;
  }

  const pick = (next: AnswerAction) => {
    setAction(next); setError(null); setSaved(null);
    if (next === "long" || next === "short") {
      const start = startingGeometry(next, card);
      setPrices((prev) => prev && action === next ? prev : {
        entry: String(start.entry), stop: String(start.stop), target: String(start.target),
      });
    }
  };
  const trading = action === "long" || action === "short";
  const geometry = trading && prices ? {
    entry: Number(prices.entry), stop: Number(prices.stop),
    target: Number(prices.target), tick: DRILL_TICK,
  } : undefined;
  const risk = geometry ? Math.abs(geometry.entry - geometry.stop) : 0;
  const reward = geometry ? Math.abs(geometry.target - geometry.entry) : 0;

  const submit = async () => {
    if (!action || saving) return;
    const built = buildAnswerPayload({
      action, note, geometry,
      ...(corrects !== null ? { correctsRevision: corrects } : {}),
    });
    if (!built.ok) { setError(built.error); return; }
    setSaving(true); setError(null);
    try {
      const payloadSha256 = await canonicalSha256Hex(built.payload);
      const key = `${item.id}:${expected}:${canonicalJson(built.payload)}`;
      if (pending.current?.key !== key) {
        pending.current = { key, id: `route-${crypto.randomUUID()}` };
      }
      const { getBrowserSupabaseClient } = await import("@/lib/persistence/supabase-client");
      const { data, error: rpcError } = await getBrowserSupabaseClient().rpc(
        "mogmine_scenario_append_revision",
        appendRevisionArgs(item.id, expected, pending.current.id, built.payload, payloadSha256));
      if (rpcError) { setError(appendErrorMessage(rpcError)); return; }
      const receipt = parseAppendReceipt(data);
      if (!receipt || receipt.payloadSha256 !== payloadSha256) {
        setError("The save came back with a mismatched pin, so it isn't counted as saved here — reopen the card to see what's on record.");
        return;
      }
      setSaved(receipt);
      setExpected(receipt.revision);
      setCorrects(receipt.revision);
      pending.current = null;
      onSaved(receipt.revision);
    } catch {
      setError("That answer couldn't be saved from this session.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="scn-answer">
      <p className="scn-inbox-note">
        {corrects === null
          ? "Your call, before anything is revealed:"
          : `Already answered (revision ${corrects}). Saving again appends a correction — the original stays.`}
      </p>
      <div className="scn-actions">
        {ANSWER_BUTTONS.map(([value, label]) => (
          <button key={value} type="button" className={value}
            aria-pressed={action === value} onClick={() => pick(value)}>{label}</button>
        ))}
      </div>
      {trading && prices && (
        <div className="scn-geo">
          {(["entry", "stop", "target"] as const).map((name) => (
            <label key={name}>{name}
              <input type="number" inputMode="decimal" step={DRILL_TICK} value={prices[name]}
                onChange={(e) => { setPrices({ ...prices, [name]: e.target.value }); setSaved(null); }} />
            </label>
          ))}
          <span className="scn-readout">
            risk {risk.toFixed(2)} pts · reward {reward.toFixed(2)} pts
            {risk > 0 ? ` · ${(reward / risk).toFixed(1)}R` : ""}
          </span>
        </div>
      )}
      <textarea className="scn-text" rows={3} value={note}
        placeholder="Why — terrain, what you'd need to see, what would prove you wrong…"
        onChange={(e) => { setNote(e.target.value); setSaved(null); }} />
      {error && <p className="scn-inbox-note" role="alert">{error}</p>}
      {saved && (
        <p className="scn-inbox-note">
          Saved as revision {saved.revision}{saved.replayed ? " (already on record — the retry replayed it)" : ""}.
          Your answer is on record first — the reveal below can open now.
        </p>
      )}
      <button type="button" className="scn-lock" disabled={!action || saving} onClick={submit}>
        {saving ? "Saving…" : corrects === null ? "Save my answer" : "Save correction"}
      </button>
    </div>
  );
}

type RevealState =
  | { kind: "sealed" }
  | { kind: "opening" }
  | { kind: "refused"; message: string }
  | { kind: "shown"; view: RevealView };

const signed = (v: number, digits = 2) => `${v > 0 ? "+" : ""}${v.toFixed(digits)}`;

/** The seal, opened only from an answered card. The database gate is the
 *  authority (no durable response, no reveal — and no reveal-log row);
 *  this button merely asks, then pin-checks what came back before any of
 *  it renders. One open per mount: re-asking would log another reveal. */
function RevealSection({ card, item, width, onSaved }: {
  card: DrillCard; item: ScenarioInboxItem; width: number | null;
  onSaved(revision: number): void;
}) {
  const [state, setState] = useState<RevealState>({ kind: "sealed" });
  const picture = useMemo(() => (
    state.kind === "shown" && width !== null && state.view.aftermath5.length
      ? aftermathPicture(card, state.view.aftermath5, width, 320) : null
  ), [card, width, state]);

  const open = async () => {
    if (state.kind === "opening" || state.kind === "shown") return;
    setState({ kind: "opening" });
    try {
      const { getBrowserSupabaseClient } = await import("@/lib/persistence/supabase-client");
      const { data, error } = await getBrowserSupabaseClient().rpc(
        "mogmine_scenario_reveal", { p_scenario_id: item.id });
      if (error) { setState({ kind: "refused", message: revealErrorMessage(error) }); return; }
      const view = parseRevealReceipt(data, item.decisionId, card.decisionAt);
      if (!view) {
        setState({ kind: "refused", message: "The sealed outcome came back malformed or for a different decision, so it stays closed rather than rendering a guess." });
        return;
      }
      if (await canonicalSha256Hex(view.reveal) !== view.revealSha256) {
        setState({ kind: "refused", message: "The sealed outcome doesn't match its SHA pin, so it isn't shown — what's stored may have been tampered with." });
        return;
      }
      setState({ kind: "shown", view });
    } catch {
      setState({ kind: "refused", message: "The reveal couldn't be opened from this session." });
    }
  };

  if (state.kind !== "shown") {
    return (
      <div className="scn-reveal">
        {state.kind === "refused" && <p className="scn-inbox-note" role="alert">{state.message}</p>}
        <button type="button" className="scn-reveal-open"
          disabled={state.kind === "opening"} onClick={open}>
          {state.kind === "opening" ? "Opening the seal…" : "Reveal what happened"}
        </button>
      </div>
    );
  }

  const { view } = state;
  const replay = view.replay;
  const stats: Array<[string, string]> = [];
  if (replay?.entryPrice !== null && replay?.entryPrice !== undefined) stats.push(["Machine entry", replay.entryPrice.toFixed(2)]);
  if (replay?.exitPrice !== null && replay?.exitPrice !== undefined) stats.push(["Machine exit", replay.exitPrice.toFixed(2)]);
  if (replay?.netPoints !== null && replay?.netPoints !== undefined) stats.push(["Net", `${signed(replay.netPoints)} pts`]);
  if (replay?.netR !== null && replay?.netR !== undefined) stats.push(["Net R", `${signed(replay.netR)}R`]);
  if (replay?.holdBars !== null && replay?.holdBars !== undefined) stats.push(["Hold", `${replay.holdBars} bars`]);

  return (
    <div className="scn-reveal">
      <p className="scn-inbox-note">
        Revealed — your answer at revision {view.responseRevision} opened the gate.
        {view.outcome ? ` Sealed outcome: ${view.outcome}.` : ""}
        {replay?.outcome && replay.outcome !== view.outcome ? ` Machine replay: ${replay.outcome}.` : ""}
        {replay?.filled === false ? " The machine order never filled." : ""}
      </p>
      {view.explanation && <p className="scn-inbox-note">{view.explanation}</p>}
      {picture
        ? <div className="scn-svg" dangerouslySetInnerHTML={{ __html: picture.svg }} />
        : <p className="scn-inbox-note">The seal carried no aftermath bars to draw.</p>}
      {stats.length > 0 && (
        <div className="scn-stats">
          {stats.map(([label, value]) => (
            <div key={label}><span>{label}</span><b>{value}</b></div>
          ))}
        </div>
      )}
      {replay?.note && <p className="scn-inbox-note">{replay.note}</p>}
      <p className="scn-inbox-note">
        Changing your mind now still appends a correction above — the answer
        that opened this reveal stays on record untouched.
      </p>
      <ScenarioReviewForm scenarioId={item.id}
        responseRevision={view.responseRevision}
        revealSha256={view.revealSha256} onSaved={onSaved} />
      <ScenarioResearchPrompt scenarioId={item.id}
        responseRevision={view.responseRevision}
        revealSha256={view.revealSha256} />
    </div>
  );
}
