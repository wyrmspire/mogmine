# 30 — Account scope: one rule for which trades count

**Status:** Audit done, plan proposed. Owner decisions in §5 are needed before building past AS-1.
**Date:** 2026-11-29
**Why now:** the owner will run many accounts: several real or eval accounts and many practice (replay) accounts, all tied to playbooks. The app was built around two buckets, "real" and "replay", and each screen applies its own rule. Every new screen copies one of those rules, so fixing this later costs more each week.

## 1. The problem in one paragraph

There is no single answer to "which trades am I looking at?". Feed, Today and Review now follow the header account switcher (`lib/account-view.ts`, commit `5b0fed2`). Everything else decides for itself: some screens drop all practice trades, some quietly include them, and some see every account at once. The agent API has its own two switches. A practice account's trades can count toward a playbook on one screen and not on the next.

## 2. How it works today

- An account has a `mode`: `live`, `eval`, `sim` or `replay` (`lib/accounts.ts`). "Practice" is `replay`.
- Four separate filters decide what counts:

| Filter | Where | Rule |
|---|---|---|
| `filterByAccountScope(…, "real" \| "replay" \| "all")` | `lib/selectors.ts` | Real = not replay, plus trades with no account |
| `runningStats(…, { accounts })` | `lib/selectors.ts` | Leaves replay out **only when `accounts` is passed**; a caller that forgets gets replay mixed in |
| `selectReviewQueue(…, { includeReplay })` | `lib/review-queue.ts` | Replay left out unless asked for |
| Account view (new) | `lib/account-view.ts`, `prefs.accountView` | Header switcher: all real (default), all, or chosen accounts |

- Plans, mood records, discretionary calls and drills have **no account at all**. Daily reviews and challenges have an optional one, where null means "every account".

## 3. Inventory

"Practice" means trades in `replay` accounts. "View" means the header account switcher.

| Surface | File | Practice trades | Follows the view |
|---|---|---|---|
| Today: trade list, account card and 1R, Review queue | `components/TodayScreen.tsx` | Per view | Yes |
| Today: separate "Replay" section | `components/TodayScreen.tsx` | Shown apart, default view only | Partly |
| Today: Progress tab | `components/RunningStatsCard.tsx` | **Always left out** | No |
| Today: decision cockpit | `components/TodayDecisionCockpit.tsx` | Primary account only | Partly |
| Feed | `components/FeedScreen.tsx` | Per view | Yes |
| Review queue and header badge | `components/ReviewScreen.tsx`, `AppShell.tsx` | Per view | Yes |
| Add Trade default account | `components/AddTradeSheet.tsx` | Per view | Yes |
| Day review (`/review/day/…`) | `lib/daily-review.ts` `scopedTrades` | **Mixed in silently** for whole-day reviews (ROADMAP RM-D2 says left out: it isn't) | No |
| Past session reviews | `components/PastSessionReviews.tsx` | **Mixed in silently** | No |
| Playbook binder stats | `lib/playbook-binder.ts` → `runningStats` | **Always left out** | No |
| Playbook card: pinned-example choices, drill take/pass | `components/PlaybookCard.tsx`, `lib/playbook-card.ts` | **Mixed in silently** | No |
| Playbook Lab | `lib/playbook-lab.ts` | Left out unless `includeReplay` | No |
| Mood stats | `lib/mood.ts` | **Mixed in silently** | No |
| Drills | `lib/drills.ts` | Mixed in (samples only are dropped) | No |
| Challenges | `lib/challenges.ts` | All-account challenges skip practice; an account challenge counts its own | Own account |
| Account guardrails / drawdown | `lib/account-guardrails.ts` | Per account; practice shown neutral | Own account |
| Account cards | `components/AccountCard.tsx` | Per account | Own account |
| Share cards, day card, day sheet | `lib/shareCard.ts`, `lib/day-card.ts`, `lib/day-sheet.ts` | Mixed in (samples only are dropped) | No |
| Session summary | `lib/session-summary.ts` | Two counts: real and replay | No |
| Agent `GET /api/v1/session` | `lib/agent/session.ts` | One optional `account_id`; replay counted apart | Own parameter |
| Agent `GET /api/v1/review-queue` | `app/api/v1/review-queue/route.ts` | `include_replay=true` switch | Own parameter |
| Strategy Lab | `components/StrategyLabWorkspace.tsx` | Hypothetical results, not accounts; account used only for 1R | n/a (kept apart, DS-05) |

## 4. Findings

1. **Four rules for "real".** They mostly agree today, but nothing forces them to, and each new screen picks one.
2. **Silent mixing.** Mood stats, whole-day reviews, past session reviews, drills, playbook drill take/pass and the share and day cards all count practice trades as if they were real. Of everything here, this is what most needs fixing: it changes numbers the owner reads as real.
3. **Silent dropping.** The Progress tab and playbook stats can never show a practice account, even when that is what the owner is looking at.
4. **`runningStats` is easy to misuse.** Practice is dropped only if the caller passes `accounts`.
5. **Day-level records can't be scoped.** Plans, mood, calls and drills have no account, so "show me practice account X" cannot include them.
6. **The agent API has its own vocabulary:** one `account_id`, and an `include_replay` boolean. An agent can't ask for "these three accounts".
7. **Two logins work the same**, which is correct: the view is a per-login preference. Nothing here is login-specific.

## 5. Decisions for the owner

Each has a recommendation. Answer "yes to all" or change the ones you disagree with.

| # | Question | Recommendation |
|---|---|---|
| D1 | Is "practice" just a badge on an account, with the same screens as every other account? | **Yes.** Rename "Replay" to "Practice" in the interface; keep the stored value `replay` so no data changes. |
| D2 | Does the default view stay "All real accounts", leaving practice out? | **Yes**, so real totals never quietly include practice. |
| D3 | When a view mixes real and practice accounts, how do totals show? | **Split:** one real line and one practice line, never one blended number (DS-05). |
| D4 | Do playbook stats count practice trades? | **They follow the view.** Default: real only; pick a practice account (or "All") and its reps count toward the playbook, shown on the practice line. |
| D5 | Do challenges, drawdown and guardrails stay tied to one account? | **Yes.** Rules belong to an account; the view only chooses which accounts' cards are shown. |
| D6 | Plans, mood, calls and drills have no account. Give them one? | **Not now.** They stay day-level and show in every view. Revisit if practice sessions need their own plans. |
| D7 | Strategy Lab backtests: a kind of account? | **No.** They stay hypothetical and separate (DS-05). A practice account is the place for hand-traded backtests. |
| D8 | Agent API: replace `include_replay` with `account_ids` (a list) on `/session`, `/review-queue` and record lists? | **Yes**, and keep `include_replay` working for one release so existing agents don't break. |

## 6. The rule, once decided

- **One function decides which trades count:** `filterToAccountView(trades, accounts, view)` in `lib/account-view.ts`. Every screen and API route calls it. No screen filters by `mode` itself.
- **One place holds the choice:** `prefs.accountView` (synced per login). The agent API takes the same shape as a parameter.
- **Totals are split, not blended** (D3), through one helper that returns `{ real, practice }` for any stats function.
- **`isReplayAccount` is for labels and badges only**, never for deciding what counts. A test enforces this (§8).

## 7. Packages

Build in this order. AS-1 is safe before the decisions; the rest need §5.

| ID | What | Main files | Done when |
|---|---|---|---|
| AS-1 | **Stop the silent mixing** (finding 2): mood stats, whole-day reviews, past session reviews, drills, playbook take/pass and cards go through `filterToAccountView` | `lib/mood.ts`, `lib/daily-review.ts`, `components/PastSessionReviews.tsx`, `lib/drills.ts`, `lib/playbook-card.ts`, `lib/day-card.ts`, `lib/day-sheet.ts` | With the default view, no real number on any screen includes a practice trade |
| AS-2 | **Progress and playbook stats follow the view**, with split totals (D3, D4) | `components/RunningStatsCard.tsx`, `lib/playbook-binder.ts`, `lib/playbook-lab.ts`, `lib/selectors.ts` (`runningStats` takes a view; drops the hidden `accounts` rule) | Picking a practice account shows its stats; a mixed view shows a real line and a practice line |
| AS-3 | **Today and Day review follow the view**: drop Today's separate replay section; the day review defaults to the view | `components/TodayScreen.tsx`, `components/DayReviewScreen.tsx`, `lib/daily-review.ts` | One account view gives the same trades on Today, Feed, Review and the day review |
| AS-4 | **Practice is a badge** (D1): rename Replay to Practice in labels, account sheet and Feed rows | `components/AccountSheet.tsx`, `AccountsSection.tsx`, `TradeRow.tsx`, `AddTradeSheet.tsx` | No "Replay" wording left in the interface |
| AS-5 | **Agent API speaks account views** (D8): `account_ids` on `/session`, `/review-queue`, record lists; OpenAPI, guide and house rules updated | `lib/agent/session.ts`, `app/api/v1/review-queue/route.ts`, `lib/agent/openapi*.ts`, `lib/agent/house-rules.ts` | An agent can ask for any set of accounts; old `include_replay` still answers |
| AS-6 | **One-rule test** (§8), then remove `filterByAccountScope` and `includeReplay` once nothing uses them | `lib/__tests__/account-scope.test.ts`, `lib/selectors.ts`, `lib/review-queue.ts` | Test green; the old filters are gone |

## 8. The test that keeps it fixed

`lib/__tests__/account-scope.test.ts`, following `cross-surface-truth.test.ts`:

1. A fixture journal with two real accounts, two practice accounts, unassigned trades and samples.
2. For each view (all real, all, one real, one practice, a real and practice mix), every surface in §3 reports the same trade set and count: Today, Feed, Review, day review, Progress, playbook stats, mood stats and the agent `/session`.
3. A source scan: outside `lib/account-view.ts`, `isReplayAccount` and `isReplayTrade` may only appear in labelling code (an allow-list), never inside a `.filter(`.

## 9. Not in scope

- Giving plans, mood or calls an account (D6).
- Merging the two logins' journals.
- Strategy Lab results as accounts (D7).
- Indicator and colour settings (queued separately).
