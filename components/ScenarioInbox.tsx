"use client";
// Scenario inbox (docs/44/45): imported scenarios awaiting judgment, read
// under the signed-in owner's RLS. Identity + revision state only — blind
// bodies and outcomes never render here. Until the docs/43 migration is
// applied the table does not exist and this says so plainly (honest badge,
// fail closed) instead of pretending an empty inbox.
import { useEffect, useState } from "react";
import { groupInbox, revisionLabel, rowsToInboxItems } from "@/lib/scenario/inbox-view";
import type { ScenarioInboxItem } from "@/lib/scenario/inbox-view";

type State =
  | { kind: "loading" }
  | { kind: "unavailable"; message: string }
  | { kind: "ready"; items: ScenarioInboxItem[] };

export function ScenarioInbox() {
  const [state, setState] = useState<State>({ kind: "loading" });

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
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
