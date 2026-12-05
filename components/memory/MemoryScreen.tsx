"use client";

import { useEffect, useMemo, useState } from "react";
import { hydrateGoals, useGoalsStore } from "@/lib/goals-store";
import { MEMORY_KINDS, type MemoryEntry, type MemoryKind } from "@/lib/memory";
import {
  archiveMemoryEntry, confirmMemory, createManualMemory, editMemory, groupMemories, rejectMemory,
  type MemoryFilter,
} from "@/lib/memory-actions";
import { hydrateMemories, saveMemory, useMemoriesStore } from "@/lib/memories-store";
import { DEFAULT_OWNER_USER_ID } from "@/lib/trades";
import { MemoryCard, type MemoryAction } from "./MemoryCard";
import { MemoryForm, type MemoryFormValue } from "./MemoryForm";

type Mode = { type: "add" } | { type: "edit"; entry: MemoryEntry } | null;
const SCOPES = ["all", "workspace", "account", "playbook"] as const;
const newId = () => globalThis.crypto.randomUUID();

export function MemoryScreen() {
  const memories = useMemoriesStore();
  const goals = useGoalsStore();
  const [filter, setFilter] = useState<MemoryFilter>({ kind: "all", scope: "all" });
  const [mode, setMode] = useState<Mode>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { hydrateMemories(); hydrateGoals(); }, []);
  const groups = useMemo(() => groupMemories(memories.items, filter), [memories.items, filter]);
  const activeGoals = goals.items.filter((goal) => !goal.archived && goal.status === "active");

  async function persist(...entries: MemoryEntry[]) {
    for (const entry of entries) {
      if (!(await saveMemory(entry))) { setError("That change could not be saved. Try again."); return false; }
    }
    setError(null);
    return true;
  }

  async function act(action: MemoryAction, entry: MemoryEntry) {
    const now = new Date().toISOString();
    if (action === "edit") { setError(null); setMode({ type: "edit", entry }); return; }
    const result = action === "confirm" ? confirmMemory(entry, now) : action === "reject" ? rejectMemory(entry, now) : archiveMemoryEntry(entry, now);
    if (!result.ok) { setError(result.message); return; }
    await persist(result.value);
  }

  async function submit(value: MemoryFormValue) {
    const now = new Date().toISOString();
    if (mode?.type === "edit") {
      const result = editMemory(mode.entry, { kind: value.kind, title: value.title, body: value.body }, now, newId());
      if (!result.ok) { setError(result.message); return; }
      if (await persist(result.value.next, result.value.previous)) setMode(null);
      return;
    }
    const result = createManualMemory({ ...value }, DEFAULT_OWNER_USER_ID, now, newId());
    if (!result.ok) { setError(result.message); return; }
    if (await persist(result.value)) setMode(null);
  }

  const section = (title: string, list: MemoryEntry[], empty: string, anchor?: string) => (
    <section className="memory-group" aria-label={title} data-guide={anchor}>
      <h2>{title} <span className="muted">({list.length})</span></h2>
      {list.length === 0 ? <p className="muted">{empty}</p> : list.map((entry) => <MemoryCard key={entry.id} entry={entry} onAction={act} />)}
    </section>
  );

  return (
    <div className="page">
      <div className="page-head">
        <div><span className="eyebrow">Memory</span><h1>What your agent and you remember</h1></div>
        <button type="button" className="btn-primary" onClick={() => { setError(null); setMode({ type: "add" }); }} data-guide="memory-add">Add a memory</button>
      </div>
      <p className="muted">Your agent can only propose. Nothing becomes a lasting rule until it is confirmed, and you can reject or replace anything.</p>
      {activeGoals.length > 0 && <p className="muted">Active goals: {activeGoals.map((goal) => goal.title).join(" · ")}</p>}
      {mode && (
        <section className="specular-card card-pad" aria-label={mode.type === "add" ? "Add a memory" : "Edit memory"}>
          <MemoryForm
            key={mode.type === "edit" ? mode.entry.id : "add"}
            initial={mode.type === "edit" ? { kind: mode.entry.kind, title: mode.entry.title, body: mode.entry.body, scope: mode.entry.scope } : undefined}
            submitLabel={mode.type === "add" ? "Save memory" : "Save as new version"}
            lockScope={mode.type === "edit"} error={error} onSubmit={submit} onCancel={() => { setMode(null); setError(null); }}
          />
        </section>
      )}
      {error && !mode && <p className="memory-error" role="alert">{error}</p>}
      <div className="memory-filters" data-guide="memory-filters">
        <label className="muted" htmlFor="memory-filter-kind">Kind</label>
        <select id="memory-filter-kind" value={filter.kind} onChange={(event) => setFilter({ ...filter, kind: event.target.value as MemoryKind | "all" })}>
          <option value="all">All kinds</option>
          {MEMORY_KINDS.map((kind) => <option key={kind} value={kind}>{kind}</option>)}
        </select>
        <label className="muted" htmlFor="memory-filter-scope">Scope</label>
        <select id="memory-filter-scope" value={filter.scope} onChange={(event) => setFilter({ ...filter, scope: event.target.value as MemoryFilter["scope"] })}>
          {SCOPES.map((scope) => <option key={scope} value={scope}>{scope === "all" ? "All scopes" : scope}</option>)}
        </select>
      </div>
      {!memories.hydrated ? <p className="muted">Loading memory…</p> : <>
        {section("Needs review", groups.review, "Nothing is waiting for you.", "memory-needs-review")}
        {section("Confirmed", groups.confirmed, "No confirmed memories yet.", "memory-confirmed")}
        {groups.closed.length > 0 && (
          <details className="memory-group">
            <summary>Superseded and rejected ({groups.closed.length})</summary>
            {groups.closed.map((entry) => <MemoryCard key={entry.id} entry={entry} onAction={act} />)}
          </details>
        )}
      </>}
    </div>
  );
}
