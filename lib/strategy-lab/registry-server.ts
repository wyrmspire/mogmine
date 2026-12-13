// Server-only registry: same skills as registry.ts, but Bridge-artifact skills
// (researchFindings, levelInteraction, premarketContext, eodReview) carry their real
// implementations, which read lib/bridge-artifacts/* via node:fs. Never import this
// from client components — that is what broke the production Turbopack build
// (node:fs external pulled into the client chunk, 2026-12-13).
import { createSkillRegistry, SKILLS, type SkillRegistry } from "./registry.ts";
import { DAILY_FLOW_SKILLS } from "./skills/daily-flow.ts";
import { researchFindingsSkill } from "./skills/findings.ts";
import { levelInteraction } from "./skills/interaction.ts";
import type { Skill } from "./types.ts";

const SERVER_SKILL_LIST: readonly Skill[] = [
  levelInteraction,
  researchFindingsSkill,
  ...DAILY_FLOW_SKILLS,
];

export const SERVER_SKILLS: SkillRegistry = createSkillRegistry([
  ...Object.values(SKILLS).filter(
    (skill) => !SERVER_SKILL_LIST.some((server) => server.meta.id === skill.meta.id),
  ),
  ...SERVER_SKILL_LIST,
]);
