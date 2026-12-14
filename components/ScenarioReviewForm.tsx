"use client";
// Review-after-reveal form (docs/44): rendered under an opened seal in
// the scenario inbox. Saving appends a `review` revision through the
// docs/43 RPC, pinned to the answer that opened the gate and the exact
// sealed outcome shown (review-submit.ts); saving again is a correction
// naming the last review, never an edit. The head revision is read
// fresh at save time, so a correction appended above since the card
// opened doesn't stale the optimistic lock. Same request-id-per-draft
// rule as the answer form: a retry replays instead of double-saving.
import { useRef, useState } from "react";
import { parseAppendReceipt } from "@/lib/scenario/answer-submit";
import { canonicalJson, canonicalSha256Hex } from "@/lib/scenario/canonical";
import {
  appendReviewArgs, buildReviewPayload, headRevision,
  lastReviewRevision, reviewErrorMessage,
} from "@/lib/scenario/review-submit";
import type { ReviewVerdict } from "@/lib/scenario/review-submit";

const VERDICT_BUTTONS: Array<[ReviewVerdict, string]> = [
  ["take-again", "Take it again"],
  ["pass-next-time", "Pass next time"],
  ["cant-tell", "Can't tell"],
];

export function ScenarioReviewForm({ scenarioId, responseRevision, revealSha256, onSaved }: {
  scenarioId: string;
  /** The answer revision that opened the reveal gate. */
  responseRevision: number;
  revealSha256: string;
  onSaved(revision: number): void;
}) {
  const [verdict, setVerdict] = useState<ReviewVerdict | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ revision: number; replayed: boolean } | null>(null);
  const pending = useRef<{ key: string; id: string } | null>(null);

  const submit = async () => {
    if (saving) return;
    setSaving(true); setError(null);
    try {
      const { getBrowserSupabaseClient } = await import("@/lib/persistence/supabase-client");
      const db = getBrowserSupabaseClient();
      const revisions = await db.from("mogmine_scenario_revisions")
        .select("revision,kind").eq("scenario_id", scenarioId)
        .order("revision", { ascending: true }).limit(200);
      const head = revisions.error ? undefined : headRevision(revisions.data);
      const corrects = revisions.error ? undefined : lastReviewRevision(revisions.data);
      if (head === undefined || corrects === undefined) {
        setError("This card's history couldn't be read, so the review stays unsaved rather than guessing which review a correction would name.");
        return;
      }
      const built = buildReviewPayload({
        note, responseRevision, revealSha256,
        ...(verdict ? { verdict } : {}),
        ...(corrects !== null ? { correctsRevision: corrects } : {}),
      });
      if (!built.ok) { setError(built.error); return; }
      const payloadSha256 = await canonicalSha256Hex(built.payload);
      const key = `${scenarioId}:${head}:${canonicalJson(built.payload)}`;
      if (pending.current?.key !== key) {
        pending.current = { key, id: `route-${crypto.randomUUID()}` };
      }
      const { data, error: rpcError } = await db.rpc(
        "mogmine_scenario_append_revision",
        appendReviewArgs(scenarioId, head, pending.current.id, built.payload, payloadSha256));
      if (rpcError) { setError(reviewErrorMessage(rpcError)); return; }
      const receipt = parseAppendReceipt(data);
      if (!receipt || receipt.payloadSha256 !== payloadSha256) {
        setError("The save came back with a mismatched pin, so it isn't counted as saved here — reopen the card to see what's on record.");
        return;
      }
      setSaved(receipt);
      pending.current = null;
      onSaved(receipt.revision);
    } catch {
      setError("That review couldn't be saved from this session.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="scn-answer">
      <p className="scn-inbox-note">
        What did this one teach you? Judgment and outcome stay separate —
        a good call can still lose, and can't-tell is a real answer.
      </p>
      <div className="scn-actions">
        {VERDICT_BUTTONS.map(([value, label]) => (
          <button key={value} type="button" className={value}
            aria-pressed={verdict === value}
            onClick={() => { setVerdict(verdict === value ? null : value); setSaved(null); }}>
            {label}
          </button>
        ))}
      </div>
      <textarea className="scn-text" rows={3} value={note}
        placeholder="What you saw right, what fooled you, what you'd need to see next time…"
        onChange={(e) => { setNote(e.target.value); setSaved(null); }} />
      {error && <p className="scn-inbox-note" role="alert">{error}</p>}
      {saved && (
        <p className="scn-inbox-note">
          Review saved as revision {saved.revision}
          {saved.replayed ? " (already on record — the retry replayed it)" : ""}.
          Saving again appends a correction — this one stays.
        </p>
      )}
      <button type="button" className="scn-lock" disabled={saving} onClick={submit}>
        {saving ? "Saving…" : saved ? "Save review correction" : "Save my review"}
      </button>
    </div>
  );
}
