"use client";
// Research-idea prompt (docs/44): rendered under the review form once
// the seal is open. It does not save anything — it hands Chris a
// copyable, pin-carrying ask for any agent, whose attributed note then
// appends beside the record (note-submit.ts). Fails closed: a malformed
// pin renders nothing rather than a prompt against the wrong card.
import { useState } from "react";
import { buildResearchPrompt } from "@/lib/scenario/research-prompt";

export function ScenarioResearchPrompt({ scenarioId, responseRevision, revealSha256 }: {
  scenarioId: string;
  /** The answer revision that opened the reveal gate. */
  responseRevision: number;
  revealSha256: string;
}) {
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const prompt = buildResearchPrompt({ scenarioId, responseRevision, revealSha256 });
  if (prompt === null) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  };

  return (
    <div className="scn-research">
      <p className="scn-inbox-note">
        Want an agent&apos;s research idea beside this record? Copy the
        pinned prompt — its note appends under its own name, tied to the
        answer and seal above, never as your words.
      </p>
      <pre className="scn-research-prompt">{prompt}</pre>
      <button type="button" className="scn-inbox-open" onClick={copy}>
        {copied === "done" ? "Copied" : "Copy research-idea prompt"}
      </button>
      {copied === "failed" && (
        <p className="scn-inbox-note" role="alert">
          Copy didn&apos;t work from this session — select the prompt text
          above and copy it by hand.
        </p>
      )}
    </div>
  );
}
