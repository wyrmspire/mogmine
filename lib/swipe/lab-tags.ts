// The tags that mark a memory entry as part of the Swipe Lab. Kept apart so the Memory page and the briefing can use them
// without loading the lab.
export const CAMPAIGN_TAG = "swipe-campaign";
export const IDEA_TAG = "swipe-idea";
export const OBSERVATION_TAG = "swipe-observation";

/** Plans for swiping, not something remembered about him: they live on the Swipe Lab page only. */
export const isSwipePlan = (entry: { tags?: readonly string[] }): boolean => entry.tags?.some((tag) => tag === CAMPAIGN_TAG || tag === IDEA_TAG) ?? false;
