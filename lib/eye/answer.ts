// Saves one EYE answer through mogmine_eye_answer (docs/47): the server numbers it and marks the item answered in one
// step. The page never picks a revision number; it only says which answer it could see.
import type { EyeAnswerInput } from "./model.ts";

export interface EyeAnswerClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
}

export type EyeAnswerResult =
  | { ok: true; revision: number }
  /** `reload` is true when the page is out of date and should show the newer answer before he tries again. */
  | { ok: false; reload: boolean; message: string };

export async function saveEyeAnswer(
  db: EyeAnswerClient, itemId: string, seenRevision: number, input: EyeAnswerInput,
): Promise<EyeAnswerResult> {
  let reply: Awaited<ReturnType<EyeAnswerClient["rpc"]>>;
  try {
    reply = await db.rpc("mogmine_eye_answer", {
      p_item_id: itemId, p_expected_revision: seenRevision, p_choice: input.choice, p_free_text: input.freeText,
      p_explanation: input.explanation, p_assistance: input.assistance,
    });
  } catch {
    reply = { data: null, error: { message: "no reply" } };
  }
  if (reply.error?.code === "40001") {
    return {
      ok: false, reload: true,
      message: "A newer answer landed first, so this one didn't save. Check the latest answer above before recording yours. Your draft text is still here.",
    };
  }
  if (reply.error?.code === "PGRST202") {
    return { ok: false, reload: false, message: "That answer didn't save: the database needs an update first. Your draft text is still here." };
  }
  if (reply.error || typeof reply.data !== "number") {
    // The reply may have been lost after the save, so do not claim nothing was stored. Trying again cannot store it twice.
    return { ok: false, reload: false, message: "Couldn't confirm that answer saved. Check the connection and try again; it won't be stored twice." };
  }
  return { ok: true, revision: reply.data };
}
