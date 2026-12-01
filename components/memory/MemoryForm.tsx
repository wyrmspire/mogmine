"use client";

import { useState } from "react";
import { MEMORY_KINDS, MEMORY_LIMITS, MEMORY_WORKSPACES, type MemoryKind, type MemoryScope } from "@/lib/memory";

export interface MemoryFormValue { kind: MemoryKind; title: string; body: string; scope?: MemoryScope }

/** Add (all fields) or edit (`lockScope`: kind, title and body only). Shows the reason when a save is refused. */
export function MemoryForm({ initial, submitLabel, lockScope, error, onSubmit, onCancel }: {
  initial?: MemoryFormValue; submitLabel: string; lockScope?: boolean; error?: string | null;
  onSubmit(value: MemoryFormValue): void; onCancel(): void;
}) {
  const [kind, setKind] = useState<MemoryKind>(initial?.kind ?? "lesson");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [body, setBody] = useState(initial?.body ?? "");
  const [workspace, setWorkspace] = useState<string>(initial?.scope?.workspace ?? "");
  const submit = () => onSubmit({
    kind, title: title.trim(), body: body.trim(),
    ...(lockScope ? {} : { scope: workspace ? { workspace: workspace as MemoryScope["workspace"] } : {} }),
  });
  return (
    <form className="memory-form" onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <label className="eyebrow" htmlFor="memory-kind">Kind</label>
      <select id="memory-kind" value={kind} onChange={(event) => setKind(event.target.value as MemoryKind)}>
        {MEMORY_KINDS.map((value) => <option key={value} value={value}>{value}</option>)}
      </select>
      {!lockScope && <>
        <label className="eyebrow" htmlFor="memory-workspace">Applies to</label>
        <select id="memory-workspace" value={workspace} onChange={(event) => setWorkspace(event.target.value)}>
          <option value="">Everywhere</option>
          {MEMORY_WORKSPACES.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </>}
      <label className="eyebrow" htmlFor="memory-title">Title</label>
      <input id="memory-title" value={title} maxLength={MEMORY_LIMITS.title} onChange={(event) => setTitle(event.target.value)} />
      <label className="eyebrow" htmlFor="memory-body">What to remember</label>
      <textarea id="memory-body" value={body} maxLength={MEMORY_LIMITS.body} onChange={(event) => setBody(event.target.value)} />
      {error && <p className="memory-error" role="alert">{error}</p>}
      <div className="memory-actions">
        <button type="submit" className="btn-primary">{submitLabel}</button>
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
