"use client";

import Link from "next/link";
import { basisLabel, confirmerLabel, needsOwnConfirmation, provenanceLabel } from "@/lib/memory-actions";
import { effectiveStatus, type MemoryEntry } from "@/lib/memory";
import { recordRefHref, recordRefLabel } from "./memory-refs";

export type MemoryAction = "confirm" | "reject" | "edit" | "archive";

export function MemoryCard({ entry, onAction }: { entry: MemoryEntry; onAction(action: MemoryAction, entry: MemoryEntry): void }) {
  const scopeChips = Object.entries(entry.scope).filter(([, value]) => value);
  const confirmer = confirmerLabel(entry);
  const basis = basisLabel(entry);
  const asCandidate = effectiveStatus(entry) === "candidate" && entry.status === "confirmed";
  const open = entry.status === "candidate" || entry.status === "confirmed";
  return (
    <article className="specular-card card-pad memory-card" aria-label={entry.title}>
      <div className="memory-meta">
        <span className="eyebrow">{entry.kind}</span>
        <span>v{entry.version}</span>
        {entry.status !== "candidate" && entry.status !== "confirmed" && <span>{entry.status}</span>}
      </div>
      <h3>{entry.title}</h3>
      <p className="memory-body">{entry.body}</p>
      {(scopeChips.length > 0 || entry.tags.length > 0) && (
        <div className="chip-row">
          {scopeChips.map(([key, value]) => <span key={key} className="eyebrow">{key.replace("_id", "")}: {String(value)}</span>)}
          {entry.tags.map((tag) => <span key={tag} className="eyebrow">#{tag}</span>)}
        </div>
      )}
      {entry.evidence.length > 0 && (
        <div className="chip-row" aria-label="Evidence">
          {entry.evidence.map((ref) => <Link key={`${ref.type}:${ref.id}`} href={recordRefHref(ref)} className="btn-ghost">{recordRefLabel(ref)}</Link>)}
        </div>
      )}
      <div className="memory-meta">
        <span>{provenanceLabel(entry)}</span>
        {confirmer && <span>{confirmer}</span>}
        {basis && <span>{basis}</span>}
        {asCandidate && <span>Agent-confirmed outside its authority; treated as a candidate</span>}
        {needsOwnConfirmation(entry) && (
          <button type="button" className="btn-ghost memory-quiet" onClick={() => onAction("confirm", entry)}>Confirm it yourself</button>
        )}
      </div>
      {open && (
        <div className="memory-actions">
          {entry.status === "candidate" && <button type="button" className="btn-primary" onClick={() => onAction("confirm", entry)}>Confirm</button>}
          <button type="button" className="btn-secondary" onClick={() => onAction("edit", entry)}>Edit</button>
          <button type="button" className="btn-ghost" onClick={() => onAction("reject", entry)}>Reject</button>
          <button type="button" className="btn-ghost" onClick={() => onAction("archive", entry)}>Archive</button>
        </div>
      )}
    </article>
  );
}
