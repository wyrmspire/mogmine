# Swipe Lab

Chris, 2027-01-01: one place to manage swipes, with campaigns, types of swipe, observations, and ideas from the bots that
become waves. Page: `/experiences/swipe-lab`. Design source: MogSort Nerd Out 88, parts 5 and 6.

Everything he reads or answers here is a memory entry, told apart by tags. There is no new table.

| Entry | Tags | Title and body |
|---|---|---|
| Campaign | `swipe-campaign`, `campaign:<slug>`, `deck:<deck_id>` for each deck, `type:<key>` for each way of asking, `idea:<memory id>` for each idea it builds | What we want to learn, and why |
| Idea | `swipe-idea`, `type:<key>`, `by:<agent>`, `campaign:<slug>` if it fits one | The question he would see, and what it teaches us |
| Observation | `swipe-observation`, `campaign:<slug>`, `deck:<deck_id>`, `cards:<n>` | What we think, and the evidence in counts |

Type keys are in `lib/swipe/lab.ts` (`SWIPE_TYPES`). Agents add entries with `POST /api/v1/records/memories`, status `candidate`.
Use kind `hypothesis` for a campaign or idea and `observation` for an observation.

**Rules for agents**

- Write an observation only after its deck is finished. The lab also holds it back until then, but the Memory page does not.
- A campaign on an unfinished deck says what it is about in general. Never our guesses, or which cards are repeats or checks.
- Say what he did, in counts. Say nothing about what pays.
- His replies: "That's me" confirms the entry, "You've got me wrong" rejects it, and "Depends" keeps it open with the tag
  `reply:depends` and his words at the end of the body.
- "Add to the wave" confirms an idea. It leaves the wave when a campaign names it with `idea:<memory id>`.

Decks come from `GET /api/v1/swipe/lab` (signed-in owner): counts only, never an answer.
