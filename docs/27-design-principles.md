# MogMine Design Principles

> Durable design contract for the current product direction. `BOARD.md` assigns work; `ROADMAP.md` assigns IDs, waves and acceptance criteria.

## Design loop

Every screen change names the trader decision it supports, keeps price action and decision-critical facts at level one, uses one explicit disclosure level for secondary context, names every asynchronous state, and verifies phone, desktop and keyboard behavior where applicable. The owning `DS-*` check and `RM-*` package are updated in the same change.

## Standards

| ID | Principle | Implementation contract |
|---|---|---|
| DS-01 | Readable contrast | Text tokens meet WCAG 2.2 AA and the roadmap APCA thresholds on obsidian, surface and elevated surfaces. |
| DS-02 | Direction beyond color | Direction, outcome and side use signs, arrows, luminance or edge/style differences. Candles remain filled; hollow candles are not part of the design. |
| DS-03 | Honest numbers | Use tabular figures, true minus `−`, signed R and money with two decimals. A rate includes `num/den`; below `n = 10` it says `early`. |
| DS-04 | Process over outcome | Gold and encouragement describe rule-following, not dollars won. Correct losses and planned no-trade sessions remain valid process evidence. |
| DS-05 | Facts, derived values and hypotheticals | Realized, replay, backtest and hindsight values are labelled and never silently combined. Strategy Lab results say `Hypothetical`. |
| DS-06 | Agent provenance | Agent-written records show `by agent` at the point of reading. Agents can propose; the owner makes a change current. |
| DS-07 | Shield is display-only | Shield changes exported/displayed privacy, never API truth or stored quantities. Share cards open Shielded. |
| DS-08 | Calm attention | Work arrives as ranked queues. Today shows at most three actions and says `Caught up` when there is nothing due; only truth problems interrupt. |
| DS-09 | Touch and keyboard | Interactive targets are at least 44px. Feed, Review and detail support touch plus J/K, Enter and Esc without hijacking browser shortcuts. |
| DS-10 | Progressive disclosure | There are at most two disclosure levels. Stop, risk, account, Shield and sync state never require a second disclosure. |
| DS-11 | Named screen states | Loading, empty, offline, error, recovery and caught-up states use words. Agent objects expose pending, confirmed or rejected state. |
| DS-12 | Dark theme discipline | Dark theme remains the current surface. Canvas and primary-text decisions are tracked separately from approved contrast requirements. |

## Invariants and historical incidents

Current invariants (enforced by Wave 7–9 gates):
- **Contrast & palette parity (`DS-01`, `DS-12`)**: All dark-surface tokens (`--text-primary` at APCA `Lc >= 75`; `--text-muted`, `--text-faint`, `--chart-axis-text`, `--loss-text`, `--profit-text` at `Lc >= 60` and WCAG 2.2 AA `>= 4.5`) and `lib/shareCard.ts` / `lib/chart-paint.ts` fallbacks are checked in `lib/__tests__/contrast.test.ts`.
- **Chart rendering & canvas hygiene (`DS-02`)**: Filled candles keep grayscale luminance separation (`contrast.test.ts`); continuous candle shrinking down to ~1px when zoomed out; hit-testing remains accurate at thin widths; `PositionBoxPrimitive` and `SessionLevelsPrimitive` use DPR-safe snapping, keep `paneViews()` reference-stable, enforce `vertTouchDrag: false` and `takeScreenshot(true)`, and never call `getComputedStyle()` per frame (`lib/__tests__/canvas-primitives-audit.test.ts`).
- **Honest rates (`DS-03`)**: `formatRateWithCount` renders `num/den` with `early` below `n = 10` (`n >= 10` includes percentage) across stats, playbooks, and review summaries.
- **Process vs. risk separation (`DS-04`)**: `Account Guardrails` (drawdown/account limits) and `Skill Challenges` (process streaks and rule-following) stay separate; gold and encouragement describe process, never dollars won.
- **Facts, replay & sample isolation (`DS-05`, `RM-F4`, `RM-J3`)**: Review queues and live totals exclude replay/sample trades; `SampleDataControls` keeps demo trades isolated with explicit count/toggle/confirm-remove controls; `StrategyLabHoldoutCard` labels simulated runs `Hypothetical` and enforces chronological discovery vs. frozen held-out validation splits.
- **Disclosure & provenance (`DS-06`, `DS-07`, `DS-10`, `RM-E6`)**: Shield is display-only; agent provenance is visible; Trade Detail keeps chart and essential facts at level one while gating secondary evidence behind `TradeDetailSecondaryDisclosure`.

Historical incidents (must not return):
- The `MIN_BAR_SPACING_PX = 3` zoom floor.
- Hiding editable quantity behind Shield.
- Bare percentages without `num/den` denominators or `early` small-sample markers.
- Replay or sample trades entering live stats, review queues, or challenges.
- Relying on color alone for direction or hollow-candle styling.
- Low-contrast muted/faint text tokens (`< APCA Lc 60`) on obsidian/surface/elevated dark grounds.
- Calling `getComputedStyle()` inside Canvas primitive render paths.
- Mixing account drawdown guardrails with skill-challenge encouragement or presenting Strategy Lab discovery runs as realized or held-out validation.

## Verification gate

The Integrator gate includes applicable design checks for every screen touched: `lib/__tests__/contrast.test.ts` (WCAG 2.2 AA + APCA `Lc >= 60` / `>= 75` + grayscale candle direction), `lib/__tests__/canvas-primitives-audit.test.ts` (DPR snapping, `vertTouchDrag: false`, `takeScreenshot(true)`, no `getComputedStyle()`), `DS-03` `formatRateWithCount` coverage, responsive visual regression at `390×844` and desktop width, named-state coverage (`RM-F4`, `RM-J3`, `RM-E6`), and touch/keyboard interaction (`>= 44px`). A check may be marked not applicable only with a written reason in the handoff.

