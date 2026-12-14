"use server";
// The scenario page's own server calls. Deliberately not an /api route: nothing else uses them (docs/42).
import { drillDesk } from "@/lib/scenario/drill-server";
import type { DrillReveal, NextCard, Reply } from "@/lib/scenario/drill-server";

export async function nextCard(): Promise<NextCard> {
  return drillDesk().next();
}

/** Saves the answer first; only a saved answer gets the reveal back. */
export async function answerCard(id: string, requestId: string, answer: unknown): Promise<Reply<DrillReveal>> {
  if (typeof id !== "string" || typeof requestId !== "string") return { ok: false, error: "That answer couldn't be read." };
  const desk = drillDesk();
  const saved = desk.answer(id, requestId, answer);
  return saved.ok ? desk.reveal(id) : saved;
}
