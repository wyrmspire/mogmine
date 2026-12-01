// W14 lane M (RM-P8, docs/35 §2): substance behind agent memory confirmations. W13 stamped the authority-tier
// basis from the kind alone, so a `procedure` read as verified_procedure with nothing behind it. Here the
// evidence is actually checked before a confirmation stands:
//   - every evidence ref must resolve to a record this owner has (read through the owner-bound command layer);
//   - a `procedure` additionally needs a recorded successful agent operation on at least one evidence record —
//     the agent audit log (mogmine_agent_audit, written by recordAgentUse for every API call) is the operation
//     log; the route handler injects the lookup, dispatch and the preparers stay pure over interfaces.
//   - an `observation` (basis deterministic) stands on its refs resolving to real records/values alone.
// Anything that cannot be checked — no refs, a dangling ref, no operation log wired, a failed lookup — fails
// closed: the confirmation does not stand and the entry is stored as a candidate (the proposal is never lost).
import type { JournalCommands } from "../commands/journal-commands.ts";
import { agentConfirmationBasis, type MemoryConfirmationBasis, type MemoryEntry } from "../memory.ts";
import { isRecordRef, type RecordRef } from "../record-ref.ts";

/** True when the agent operation log holds a successful (2xx, outcome "ok") operation by this owner on the record. */
export type SuccessfulOperationLookup = (ref: RecordRef) => Promise<boolean>;

/** The evidence refs of a raw write body; null when the field is present but malformed (cannot be checked). */
export function evidenceRefsOf(value: unknown): RecordRef[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || !value.every((item) => isRecordRef(item))) return null;
  const seen = new Map<string, RecordRef>();
  for (const item of value as RecordRef[]) seen.set(`${item.type}:${item.id}`, { type: item.type, id: item.id });
  return [...seen.values()];
}

async function evidenceResolves(commands: JournalCommands, evidence: readonly RecordRef[]): Promise<boolean> {
  for (const ref of evidence) {
    const found = await commands.read(ref.type, ref.id);
    if (!found.ok) return false;
  }
  return true;
}

/**
 * The basis an agent confirmation of this kind and evidence actually earns, or null when it must read as a
 * candidate: outside the tiers, unresolvable evidence, or a procedure with no recorded successful operation.
 */
export async function verifyAgentConfirmation(
  input: { kind: MemoryEntry["kind"]; evidence: readonly RecordRef[] },
  commands: JournalCommands,
  successfulOperation?: SuccessfulOperationLookup,
): Promise<MemoryConfirmationBasis | null> {
  const basis = agentConfirmationBasis(input.kind, input.evidence.length);
  if (!basis) return null;
  if (!(await evidenceResolves(commands, input.evidence))) return null;
  if (basis === "deterministic") return basis;
  // verified_procedure: the procedure must be backed by an operation that demonstrably ran and succeeded.
  if (!successfulOperation) return null;
  for (const ref of input.evidence) {
    try {
      if (await successfulOperation(ref)) return basis;
    } catch {
      // A failed lookup is not evidence; keep checking the remaining refs, and fail closed if none verify.
    }
  }
  return null;
}
