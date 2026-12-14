// Research-idea prompt on the card after reveal (docs/44): the seal is
// open and Chris's review form sits above; this hands any agent the exact
// pinned ask so its research idea lands beside the record under its own
// name (note-submit.ts), never as Chris's words and never floating free
// of the answer/seal pair. The prompt sends the agent to the tape first
// (blind show, then gated reveal verified against these pins) so the
// idea is drawn from the actual chart and aftermath, not the record
// alone. Pure and client-safe, same rule as
// note-submit.ts. Fails closed (null) on a malformed id/pin rather than
// handing out a prompt that would append against the wrong card.

export interface ResearchPromptInput {
  scenarioId: string;
  /** The response revision that opened the reveal gate. */
  responseRevision: number;
  /** SHA pin of the sealed reveal the idea is drawn from. */
  revealSha256: string;
}

/** The copyable agent prompt, or null when the pins don't validate.
 *  The scenario id is restricted to a shell-safe charset so the command
 *  in the prompt can never smuggle shell syntax onto the card. */
export function buildResearchPrompt(input: ResearchPromptInput): string | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(input.scenarioId)) return null;
  if (!Number.isInteger(input.responseRevision) || input.responseRevision < 1) return null;
  if (!/^[0-9a-f]{64}$/.test(input.revealSha256)) return null;
  const id = input.scenarioId;
  return [
    "Research idea for one revealed MogMine scenario card.",
    "",
    `Scenario: ${id}`,
    `The answer that opened the seal: revision ${input.responseRevision}`,
    `Sealed outcome pin (reveal_sha256): ${input.revealSha256}`,
    "",
    "1. Look at the tape he decided on — the blind card with its",
    "   visible bars and decision-time context:",
    `   mog scenario show --api <base-url> --scenario ${id}`,
    "2. Then the aftermath behind the seal:",
    `   mog scenario reveal --api <base-url> --scenario ${id}`,
    "   The reveal must come back with the exact reveal_sha256 and",
    `   gate-answer revision ${input.responseRevision} named above. If either differs,`,
    "   stop and say so — do not append an idea against a different",
    "   card or seal than the one this prompt pins.",
    "3. Read the record — his call, every correction, his review,",
    "   and any research ideas already beside it:",
    `   mog scenario record --api <base-url> --scenario ${id}`,
    "4. Challenge the call, don't just agree with it. Judgment and",
    "   outcome stay separate: a good call can still lose. Name what",
    "   would have to be true for the other side, and one falsifiable",
    "   research idea or better suggestion drawn from this card.",
    "5. Append it under your own name (never as Chris's words), pinned",
    "   to the answer and seal above. <expected-revision> is the head",
    "   revision the record read returned; <request-id> is yours to",
    "   mint once per draft so a retry replays instead of double-saving:",
    `   mog scenario note --api <base-url> --scenario ${id} \\`,
    "     --request-id <request-id> --expected-revision <head-revision> \\",
    `     --response-revision ${input.responseRevision} --reveal-sha256 ${input.revealSha256} \\`,
    "     --author <your name> --note <the research idea>",
    "   Correcting your own earlier idea? Add --corrects-revision <n>",
    "   naming it — corrections append, nothing is ever edited.",
  ].join("\n");
}
