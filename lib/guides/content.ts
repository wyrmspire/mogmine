// Guide content for the main pages beyond the guide engine's worked examples
// (home/state and plan, which live with the engine in registry.ts).
//
// The engine (Wave 26 T1) owns lib/guides/registry.ts and exports
// GUIDES: Record<string, GuideStep[]>. This file exports the same shape as
// CONTENT_GUIDES; the two maps are unioned where the engine consumes them
// (engine-side or at merge time), so keys here must not repeat registry keys.
// Each step's `anchor` matches a data-guide="<anchor>" attribute placed on
// the target element in the page's components.

export interface GuideStep {
  id: string;
  anchor: string;
  title: string;
  body: string;
}

export const CONTENT_GUIDES: Record<string, GuideStep[]> = {
  "/trades/[id]": [
    {
      id: "log-a-trade",
      anchor: "add-trade",
      title: "Log a trade",
      body: "Tap the + button whenever a trade closes and log it while it is fresh — it takes about a minute.",
    },
    {
      id: "side-and-prices",
      anchor: "trade-prices",
      title: "Side and prices first",
      body: "Pick long or short, then set your entry, stop and target — the app works out your risk from these.",
    },
    {
      id: "save-the-trade",
      anchor: "trade-save",
      title: "Save and see the chart",
      body: "Tap save and the trade opens here, drawn on the real candles from that session.",
    },
    {
      id: "trade-chart",
      anchor: "trade-chart",
      title: "Your trade on the chart",
      body: "This is your entry, stop and exit on the actual bars — use the controls above the chart to see more bars on either side.",
    },
    {
      id: "how-it-ended",
      anchor: "trade-exit-reason",
      title: "Say how it ended",
      body: "Tap the reason that fits — target, stop, or something else — so your later review starts from what really happened.",
    },
    {
      id: "mark-reviewed",
      anchor: "trade-review-actions",
      title: "Finish with Mark reviewed",
      body: "When you have looked the trade over, tap Mark reviewed to clear it from your queue, or flag it to bring to the weekly review.",
    },
  ],
  "/review": [
    {
      id: "pick-a-day",
      anchor: "review-days",
      title: "Pick a day",
      body: "These chips are your last 14 trading days — tap one to open that day's full review.",
    },
    {
      id: "one-trade-at-a-time",
      anchor: "review-queue-card",
      title: "One trade at a time",
      body: "The queue shows each unreviewed trade on its own card, with the chart as it looked at entry.",
    },
    {
      id: "decide-before-you-peek",
      anchor: "review-take-again",
      title: "Decide before you peek",
      body: "Answer honestly — would you take this trade again? — before the result is shown.",
    },
    {
      id: "blind-review",
      anchor: "review-blind",
      title: "Blind review",
      body: "Keep this on and the outcome stays hidden until you have made your call, so the result can't sway your judgment.",
    },
    {
      id: "mark-it-reviewed",
      anchor: "review-finish",
      title: "Mark it reviewed",
      body: "Tap Reviewed when you are done with a card and the next trade in the queue appears.",
    },
  ],
  "/review/day/[date]": [
    {
      id: "the-days-trades",
      anchor: "day-trades",
      title: "The day's trades",
      body: "Every trade from this session sits here — check that the right ones are part of this review.",
    },
    {
      id: "plans-side-by-side",
      anchor: "day-plans",
      title: "Your plans, side by side",
      body: "This is what you planned before the session, set next to the trades you actually took.",
    },
    {
      id: "one-lesson",
      anchor: "day-lesson",
      title: "One lesson for tomorrow",
      body: "Write a single lesson in your own words — plain commentary, no prices or numbers needed.",
    },
    {
      id: "close-the-day-out",
      anchor: "day-done",
      title: "Close the day out",
      body: "Tap Done for the day when the review is finished — you can also mark the day's trades reviewed in one go.",
    },
  ],
  "/drills": [
    {
      id: "pick-a-deck",
      anchor: "drill-decks",
      title: "Pick a deck",
      body: "Start a warm-up, revisit the calls you missed, or drill one playbook at a time.",
    },
    {
      id: "chart-stops-at-entry",
      anchor: "drill-chart",
      title: "The chart stops at entry",
      body: "You only see the bars up to the moment of entry — nothing from after, so the outcome can't leak in.",
    },
    {
      id: "make-the-call",
      anchor: "drill-answers",
      title: "Take it, smaller, or pass",
      body: "Make the call you would make live, using only what was knowable at the time.",
    },
    {
      id: "see-what-happened",
      anchor: "drill-reveal",
      title: "Then see what happened",
      body: "After you answer, the real result appears — and the calls you missed come back tomorrow until they stick.",
    },
    {
      id: "your-running-score",
      anchor: "drill-score",
      title: "Your running score",
      body: "This tracks how your take-it and pass calls compare, so you can watch your judgment improve over time.",
    },
  ],
  "/practice": [
    {
      id: "your-campaign",
      anchor: "practice-campaign",
      title: "Your practice campaign",
      body: "This is the campaign your replay sessions belong to, with your reps and results so far.",
    },
    {
      id: "start-a-replay",
      anchor: "practice-new-session",
      title: "Start a replay",
      body: "Tap here to replay a past session — you pick the date and where the clock starts.",
    },
    {
      id: "set-up-the-pass",
      anchor: "practice-new-pass",
      title: "Set up the pass",
      body: "Give the pass a title if you like, choose the market date, and set the time the replay begins.",
    },
    {
      id: "resume-a-pass",
      anchor: "practice-passes",
      title: "Resume where you left off",
      body: "Your passes live here — resume one and the trades you log will record to that pass.",
    },
    {
      id: "link-stray-trades",
      anchor: "practice-unlinked",
      title: "Link stray trades",
      body: "Practice trades that aren't in a pass yet show up here — link them so they count toward your reps.",
    },
  ],
  "/memory": [
    {
      id: "add-a-memory",
      anchor: "memory-add",
      title: "Add a memory",
      body: "Save something worth remembering — a lesson, a fact, or a rule you want to keep.",
    },
    {
      id: "needs-review",
      anchor: "memory-needs-review",
      title: "Needs review",
      body: "Your agent can suggest memories, but nothing becomes lasting until you confirm it here.",
    },
    {
      id: "find-a-memory",
      anchor: "memory-filters",
      title: "Find a memory",
      body: "Filter by kind or scope when the list grows and you are looking for something specific.",
    },
    {
      id: "whats-confirmed",
      anchor: "memory-confirmed",
      title: "What's confirmed",
      body: "These are the memories that count — the ones you have checked and agreed to keep.",
    },
  ],
  "/development": [
    {
      id: "months-objective",
      anchor: "dev-month-goal",
      title: "The month's objective",
      body: "Set one objective for the month — everything below it should serve this.",
    },
    {
      id: "weeks-focus",
      anchor: "dev-week-goal",
      title: "This week's focus",
      body: "Pick one focus for the week that moves the month's objective forward.",
    },
    {
      id: "enter-weekly-review",
      anchor: "dev-weekly-review",
      title: "Enter the weekly review",
      body: "Tap here to sit down with the whole week, day by day, when it is time to review.",
    },
    {
      id: "your-history",
      anchor: "dev-history",
      title: "Your history",
      body: "Past months and weeks live here, so you can see how your focus has changed over time.",
    },
  ],
  "/development/week/[week]": [
    {
      id: "move-between-weeks",
      anchor: "week-nav",
      title: "Move between weeks",
      body: "Use the arrows to look at earlier weeks and compare them with this one.",
    },
    {
      id: "the-weeks-focus",
      anchor: "dev-week-goal",
      title: "The week's focus",
      body: "This is the focus set for the week — the review below is judged against it.",
    },
    {
      id: "day-by-day",
      anchor: "week-days",
      title: "The week, day by day",
      body: "Each day shows its plans, trades and review side by side, so patterns across the days are easy to spot.",
    },
    {
      id: "write-the-review",
      anchor: "week-notes",
      title: "Write the review",
      body: "Sum up the week here and set next week's focus before you save.",
    },
  ],
  "/playbooks": [
    {
      id: "binder-and-lab",
      anchor: "playbook-views",
      title: "Binder and Lab",
      body: "The Binder holds your setups as you trade them; the Lab is where setups get tested against history.",
    },
    {
      id: "your-setups",
      anchor: "playbook-grid",
      title: "Your setups",
      body: "Each card is one playbook, with its rules and how it has gone so far — tap one to open it.",
    },
    {
      id: "the-playbook-itself",
      anchor: "playbook-card",
      title: "The playbook itself",
      body: "Here are the setup's rules and a real example trade that shows it done right.",
    },
    {
      id: "the-evidence",
      anchor: "playbook-evidence",
      title: "The evidence",
      body: "This strip shows what the record actually says about this playbook across trades, practice and lab runs.",
    },
    {
      id: "change-a-playbook",
      anchor: "playbook-edit",
      title: "Change a playbook",
      body: "Tap Edit playbooks to add a setup or change its rules in Tune.",
    },
  ],
};
