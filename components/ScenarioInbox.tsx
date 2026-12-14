"use client";
// Scenario inbox (docs/44/45): imported scenarios awaiting judgment, read
// under the signed-in owner's RLS. The list is identity + revision state
// only; opening a card fetches that row's blind record (the reveal table
// grants authenticated no select at all) and renders it through the same
// chart pair as the local drill, agent proposal stripped (blind-card.ts).
// Until the docs/43 migration is applied the table does not exist and this
// says so plainly (honest badge, fail closed) instead of an empty inbox.
import { useEffect, useMemo, useRef, useState } from "react";
import { blindToDrillCard } from "@/lib/scenario/blind-card";
import { cardPicture } from "@/lib/scenario/drill-chart";
import type { DrillCard } from "@/lib/scenario/drill";
import { groupInbox, revisionLabel, rowsToInboxItems } from "@/lib/scenario/inbox-view";
import type { ScenarioInboxItem } from "@/lib/scenario/inbox-view";

type State =
  | { kind: "loading" }
  | { kind: "unavailable"; message: string }
  | { kind: "ready"; items: ScenarioInboxItem[] };

type OpenState =
  | { kind: "loading" }
  | { kind: "refused"; message: string }
  | { kind: "card"; card: DrillCard };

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
      setOpen(card
        ? { kind: "card", card }
        : { kind: "refused", message: "That stored card is malformed or carries outcome data, so it stays closed rather than rendering a guess." });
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
                {openId === item.id && open?.kind === "card" && <BlindCardView card={open.card} />}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** The imported card at decision time: 15m over 5m, stacked full-width. */
function BlindCardView({ card }: { card: DrillCard }) {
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
    </div>
  );
}
