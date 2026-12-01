// W12: server-side rules for agent writes to the learning-loop collections (docs/33 §4). Pure over the command layer.
// The server, never the caller, stamps owner, times, `created_by` (journal entries, goals) and memory `provenance`.
// Memories: an agent may write `candidate` or `confirmed` entries (a confirmation is stamped confirmed_by "agent" with the
// server clock), but only in the authority tiers of docs/34 §3: a `procedure` (basis verified_procedure) or an `observation`
// with at least one evidence ref (basis deterministic). W14 (RM-P8): the tier alone no longer stamps the confirmation —
// memory-verification.ts checks the evidence first (refs resolve; a procedure needs a recorded successful operation in
// the agent audit log). A confirmed request that fails verification, or is for any other kind, is stored as a `candidate`
// (not refused), so the proposal is never lost. It may not edit or archive an entry the trader confirmed; rejecting and superseding stay trader actions.
import type { CollectionKey } from "../persistence/contract.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import { agentWriteProvenance, tradeOrigin } from "./provenance.ts";
import type { MemoryEntry } from "../memory.ts";
import { evidenceRefsOf, verifyAgentConfirmation, type SuccessfulOperationLookup } from "./memory-verification.ts";

export const LEARNING_LOOP_TYPES = ["journal_entries", "goals", "memories", "week_reviews"] as const;
export type LearningLoopType = (typeof LEARNING_LOOP_TYPES)[number];

export const isLearningLoopType = (type: CollectionKey): type is LearningLoopType =>
  (LEARNING_LOOP_TYPES as readonly string[]).includes(type);

export type LearningWrite = { ok: true; body: Record<string, unknown> } | { ok: false; message: string };
const refuse = (message: string): { ok: false; message: string } => ({ ok: false, message });

export const MEMORY_CONFIRMED_MESSAGE =
  "The trader confirmed this memory, so an agent may not change it. Submit a new memory with supersedes_id set to this entry's id; the trader decides whether it replaces this one.";
const STATUS_MESSAGE = "Agents may write memories with status \"candidate\" or \"confirmed\" only. Rejecting and superseding are trader actions in the app.";

/** Fields the server owns on every update: an agent can neither set nor clear them. */
const SERVER_OWNED_ON_UPDATE = ["id", "user_id", "created_at", "created_by"] as const;

/** A confirmed entry is the trader's unless the server stamped the confirmation as the agent's. */
const lockedForAgents = (memory: MemoryEntry) => memory.status === "confirmed" && memory.confirmed_by !== "agent";

export async function prepareLearningCreate(
  type: LearningLoopType, body: unknown, who: { userId: string; tokenId: string }, commands: JournalCommands, now = new Date().toISOString(),
  successfulOperation?: SuccessfulOperationLookup,
): Promise<LearningWrite> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return refuse("Body must be a JSON object.");
  const input = body as Record<string, unknown>;
  const stamped: Record<string, unknown> = { ...input, user_id: who.userId, created_at: now, updated_at: now };
  if (type === "journal_entries" || type === "goals" || type === "week_reviews") {
    stamped.created_by = tradeOrigin(who.tokenId, now);
    return { ok: true, body: stamped };
  }
  if (input.status !== "candidate" && input.status !== "confirmed") return refuse(STATUS_MESSAGE);
  stamped.provenance = { source: "agent", ...agentWriteProvenance(who.tokenId, now) };
  const refs = evidenceRefsOf(input.evidence);
  const basis = input.status === "confirmed" && typeof input.kind === "string" && refs
    ? await verifyAgentConfirmation({ kind: input.kind as MemoryEntry["kind"], evidence: refs }, commands, successfulOperation)
    : null;
  stamped.status = basis ? "confirmed" : "candidate";
  stamped.confirmed_at = basis ? now : null;
  stamped.confirmed_by = basis ? "agent" : null;
  stamped.confirmation_basis = basis;
  const supersedes = typeof input.supersedes_id === "string" ? input.supersedes_id : null;
  if (supersedes) {
    const previous = await commands.read("memories", supersedes);
    if (!previous.ok) return refuse(`supersedes_id "${supersedes}" does not name a memory of this owner.`);
    if (input.version === undefined) stamped.version = previous.value.record.version + 1;
  } else if (input.version === undefined) {
    stamped.version = 1;
  }
  return { ok: true, body: stamped };
}

export async function prepareLearningUpdate(
  type: LearningLoopType, id: string, patch: Record<string, unknown>, who: { tokenId: string }, commands: JournalCommands, now = new Date().toISOString(),
  successfulOperation?: SuccessfulOperationLookup,
): Promise<LearningWrite> {
  const body: Record<string, unknown> = { ...patch, updated_at: now };
  for (const field of SERVER_OWNED_ON_UPDATE) delete body[field];
  if (type !== "memories") return { ok: true, body };
  const current = await commands.read("memories", id);
  if (!current.ok) return refuse(`Memory "${id}" was not found.`);
  if (lockedForAgents(current.value.record)) return refuse(MEMORY_CONFIRMED_MESSAGE);
  if ("status" in patch && patch.status !== "candidate" && patch.status !== "confirmed") return refuse(STATUS_MESSAGE);
  delete body.confirmed_at;
  delete body.confirmed_by;
  delete body.confirmation_basis;
  const record = current.value.record;
  const requested = (patch.status ?? record.status) as MemoryEntry["status"];
  const kind = (typeof patch.kind === "string" ? patch.kind : record.kind) as MemoryEntry["kind"];
  const refs = "evidence" in patch ? evidenceRefsOf(patch.evidence) : record.evidence;
  const basis = requested === "confirmed" && refs
    ? await verifyAgentConfirmation({ kind, evidence: refs }, commands, successfulOperation)
    : null;
  if (requested !== "candidate" && requested !== "confirmed") {
    Object.assign(body, { confirmed_at: record.confirmed_at ?? null, confirmed_by: record.confirmed_by ?? null, confirmation_basis: record.confirmation_basis ?? null });
  } else if (basis) {
    Object.assign(body, { status: "confirmed", confirmed_by: "agent", confirmation_basis: basis,
      confirmed_at: record.status === "confirmed" ? record.confirmed_at ?? now : now });
  } else {
    Object.assign(body, { status: "candidate", confirmed_at: null, confirmed_by: null, confirmation_basis: null });
  }
  body.provenance = { source: "agent", ...agentWriteProvenance(who.tokenId, now) };
  return { ok: true, body };
}

/** Archiving a trader-confirmed memory is an edit of it, so it is refused for agents like any other change. */
export async function checkLearningArchive(type: LearningLoopType, id: string, commands: JournalCommands): Promise<string | null> {
  if (type !== "memories") return null;
  const current = await commands.read("memories", id);
  return current.ok && lockedForAgents(current.value.record) ? MEMORY_CONFIRMED_MESSAGE : null;
}
