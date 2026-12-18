import { NO_SETUP_ID, type Playbook } from "./playbooks.ts";

type Setup = Pick<Playbook, "id" | "name" | "archived">;

/** An invalid explicit request must never fall through to unclassified practice. */
export function resolvePracticeSetup(ids: readonly string[], state: { hydrated: boolean; playbooks: readonly Setup[] }) {
  if (!ids.length) return { kind: "plain" } as const;
  if (!state.hydrated) return { kind: "loading" } as const;
  const [id] = ids;
  const setup = ids.length === 1 && id && id !== NO_SETUP_ID
    ? state.playbooks.find((item) => item.id === id && !item.archived)
    : undefined;
  return setup ? { kind: "ready", setup } as const : { kind: "unavailable" } as const;
}
