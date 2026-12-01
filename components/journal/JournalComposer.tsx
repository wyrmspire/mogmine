"use client";

import { useState } from "react";
import { EMPTY_DRAFT, JOURNAL_KIND_LABELS, JOURNAL_KIND_ORDER, buildJournalEntry, type EntryDraft, type EntryScope } from "@/lib/journal-compose";
import { AttachmentsSection } from "@/components/AttachmentsSection";
import type { JournalEntry } from "@/lib/journal-entries";
import type { LinkCandidate } from "@/lib/journal-links";
import type { RecordRef } from "@/lib/record-ref";

const keyOf = (ref: RecordRef) => `${ref.type}:${ref.id}`;
const SCALES = [["mood", "Mood"], ["energy", "Energy"], ["focus", "Focus"]] as const;

/** Writes a new entry, or edits one (`existing`, seeded through `initial`). Scope for a new entry comes from the workspace. */
export function JournalComposer({ initial = EMPTY_DRAFT, existing, scope, userId, candidates, onSave, onCancel }: {
  initial?: EntryDraft; existing?: JournalEntry; scope: EntryScope; userId: string; candidates: readonly LinkCandidate[];
  onSave: (entry: JournalEntry) => Promise<boolean>; onCancel?: () => void;
}) {
  const [draft, setDraft] = useState<EntryDraft>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const set = (patch: Partial<EntryDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const linked = new Set(draft.refs.map(keyOf));
  const toggle = (ref: RecordRef) => set({ refs: linked.has(keyOf(ref)) ? draft.refs.filter((r) => keyOf(r) !== keyOf(ref)) : [...draft.refs, ref] });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const now = new Date().toISOString();
    const built = buildJournalEntry(draft, { userId, id: existing?.id ?? crypto.randomUUID(), now, scope, existing });
    if (!built.ok) { setError(built.message); return; }
    setBusy(true);
    // Attachments live in their stored rows (D-017); the section writes those directly. The entry's legacy
    // `attachment_ids` is a read fallback and is deliberately NOT rewritten here (buildJournalEntry keeps
    // whatever an existing entry already carries).
    const saved = await onSave(built.entry);
    setBusy(false);
    if (!saved) { setError("Could not save this entry on this device."); return; }
    setError(null);
    if (!existing) setDraft(EMPTY_DRAFT);
  }

  return <form className="journal-composer" onSubmit={submit} aria-label={existing ? "Edit entry" : "Write an entry"}>
    <div className="journal-chips" role="group" aria-label="Entry kind">
      {JOURNAL_KIND_ORDER.map((kind) => <button key={kind} type="button" className="chip" aria-pressed={draft.kind === kind} style={{ minHeight: 44 }} onClick={() => set({ kind })}>{JOURNAL_KIND_LABELS[kind]}</button>)}
    </div>
    <label className="field"><span>Title <i>optional</i></span><input value={draft.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} /></label>
    <label className="field"><span>{draft.kind === "check_in" ? "Notes (optional)" : "Entry"}</span><textarea value={draft.body} maxLength={20000} onChange={(e) => set({ body: e.target.value })} /></label>
    {draft.kind === "check_in" && <div className="journal-scale-row">
      {SCALES.map(([key, label]) => <label key={key} className="field"><span>{label} 1-5</span>
        <select value={draft[key]} onChange={(e) => set({ [key]: e.target.value })}><option value="">-</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>)}
      <label className="field"><span>Sleep hours</span><input inputMode="decimal" value={draft.sleepHours} onChange={(e) => set({ sleepHours: e.target.value })} /></label>
    </div>}
    {candidates.length > 0 && <fieldset className="field"><span>Link to <i>optional</i></span>
      <div className="journal-chips">{candidates.map((c) => <button key={keyOf(c.ref)} type="button" className="chip" aria-pressed={linked.has(keyOf(c.ref))} style={{ minHeight: 44 }} onClick={() => toggle(c.ref)}>{c.label}</button>)}</div></fieldset>}
    {existing && <fieldset className="field"><span>Attachments <i>optional</i></span>
      <AttachmentsSection ownerType="journal_entries" ownerId={existing.id} onBusyChange={setUploading} /></fieldset>}
    {!existing && <p className="muted text-sm">Saves to {scope.workspace}{scope.practice_session_id ? " · resumed pass" : scope.account_id ? " · active account" : ""}.</p>}
    {error && <p role="alert" className="text-sm">{error}</p>}
    <div className="journal-actions">
      <button className="btn-primary" type="submit" disabled={busy || uploading}>{existing ? "Save changes" : "Save entry"}</button>
      {onCancel && <button className="btn-ghost" type="button" onClick={onCancel}>Cancel</button>}
    </div>
  </form>;
}
