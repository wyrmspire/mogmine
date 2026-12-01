"use client";

import Link from "next/link";
import { useState } from "react";
import { getJournalEntriesState } from "@/lib/journal-entries-store";
import { lessonFromJournalEntry } from "@/lib/memory-actions";
import { saveMemory } from "@/lib/memories-store";
import { DEFAULT_OWNER_USER_ID } from "@/lib/trades";

/** One tap from a reflection to a candidate lesson in Memory, with the journal entry as its evidence (docs/34 P1-7). */
export function KeepAsLessonButton({ entryId }: { entryId: string }) {
  const [state, setState] = useState<"idle" | "saving" | "kept" | "error">("idle");
  async function keep() {
    const entry = getJournalEntriesState().items.find((item) => item.id === entryId);
    if (!entry) { setState("error"); return; }
    setState("saving");
    const lesson = lessonFromJournalEntry(entry, DEFAULT_OWNER_USER_ID, new Date().toISOString(), globalThis.crypto.randomUUID());
    setState(lesson.ok && (await saveMemory(lesson.value)) ? "kept" : "error");
  }
  if (state === "kept") return <span className="muted text-sm">Kept as a lesson for you to confirm. <Link href="/memory">Open Memory</Link></span>;
  return <>
    <button className="btn-ghost" type="button" disabled={state === "saving"} onClick={() => { void keep(); }}>Keep as lesson</button>
    {state === "error" && <span className="muted text-sm" role="alert">Could not keep it. Try again.</span>}
  </>;
}
