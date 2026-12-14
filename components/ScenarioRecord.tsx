"use client";
// The after-page record (docs/44): what Chris already said on this card —
// his call, corrections, and the review after the seal, with attributed
// agent research ideas beside them — read back from the append-only
// revision chain under his own RLS and folded by
// lib/scenario/after-page.ts. Research ideas render under their author's
// name, never as his words; the sealed
// outcome still arrives solely through the gated reveal. A history that
// can't be trusted hides the record rather than guessing (fail closed),
// and an unanswered card shows nothing here at all.
import { useEffect, useState } from "react";
import { rowsToRecord } from "@/lib/scenario/after-page";
import type { ScenarioRecord } from "@/lib/scenario/after-page";

type State =
  | { kind: "loading" }
  | { kind: "hidden" }
  | { kind: "ready"; record: ScenarioRecord };

const when = (iso: string) => new Date(iso).toLocaleString("en-US", {
  timeZone: "America/Chicago", month: "short", day: "numeric",
  hour: "numeric", minute: "2-digit",
});

/** refreshKey bumps after a save in this sitting so the new revision
 *  joins the record without reopening the card. */
export function ScenarioRecordView({ scenarioId, refreshKey }: {
  scenarioId: string; refreshKey: number;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const { getBrowserSupabaseClient } = await import("@/lib/persistence/supabase-client");
        const { data, error } = await getBrowserSupabaseClient()
          .from("mogmine_scenario_revisions")
          .select("revision,kind,payload,created_at").eq("scenario_id", scenarioId)
          .order("revision", { ascending: true }).limit(200);
        if (!live) return;
        const record = error ? null : rowsToRecord(data);
        setState(record ? { kind: "ready", record } : { kind: "hidden" });
      } catch {
        if (live) setState({ kind: "hidden" });
      }
    })();
    return () => { live = false; };
  }, [scenarioId, refreshKey]);

  if (state.kind !== "ready" || state.record.entries.length === 0) return null;
  return (
    <div className="scn-record" aria-label="Your record on this card">
      <h3>Your record</h3>
      <ol>
        {state.record.entries.map((entry) => (
          <li key={entry.revision}>
            <p className="scn-record-head">
              <b>{entry.headline}</b>
              <span>revision {entry.revision}
                {entry.createdAt ? ` · ${when(entry.createdAt)} CT` : ""}</span>
            </p>
            {entry.lines.map((line) => (
              <p key={line} className="scn-record-line">{line}</p>
            ))}
            {entry.note && <p className="scn-record-note">{entry.note}</p>}
          </li>
        ))}
      </ol>
      <p className="scn-inbox-note">
        Corrections, reviews and research ideas append — nothing above is ever edited.
      </p>
    </div>
  );
}
