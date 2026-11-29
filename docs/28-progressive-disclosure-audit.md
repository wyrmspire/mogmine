# Progressive Disclosure Audit

| Screen | Level-one facts | One disclosure boundary | Acceptance check | Status / gate |
|---|---|---|---|---|
| Today | Next action, session summary, account/risk, sync state, `Account Guardrails` vs `Skill Challenges` | Progress detail and learning context | No decision-critical fact requires opening a second panel; gold stays on `Skill Challenges` (`DS-04`). | Landed (`DS-04`, `DS-03` `formatRateWithCount`) |
| Trade Detail | Chart, entry/exit, initial stop, result R, account and Shield | `TradeDetailSecondaryDisclosure` (stop history, partials, plan-vs-actual, notes) | At `390×844`, the chart and essential facts appear before secondary evidence (`RM-E6`). | Landed (`RM-E6`, `canvas-primitives-audit.test.ts`) |
| Review | Queue state, current trade, review action, real/replay mode | Daily context and past sessions | Empty, caught-up, offline and loading states are named; replay/sample trades stay excluded. | Landed (`DS-05`, `canvas-primitives-audit.test.ts`) |
| Feed | Scope, filters, session rows and review markers | Mood/stat context | Keyboard focus and row actions remain available without opening a menu; rates use `formatRateWithCount` (`DS-03`). | Landed (`DS-03`, `contrast.test.ts`) |
| Tools | Archive state, account/risk, backup, sync state, `SampleDataControls` state & toggle | Workspace links, preferences, two-step demo-clear confirm | Local, loading, empty, error and recovery states are explicit (`RM-F4`). | Landed (`RM-F4`, `contrast.test.ts`) |
| Strategy Lab | `Hypothetical` label, recipe, data source, stage (`Discovery` vs `Validation (held-out)`), recipe lock | Recipe history, backup details, session-date lists (`StrategyLabHoldoutCard`) | Simulated outputs are never presented as realized trades; validation requires a frozen recipe (`RM-J3`). | Landed (`RM-J3`, `DS-05`) |

Decision-critical facts stay at level one. Everything else has one named, reversible disclosure boundary.

## Wave 7–9 gate alignment

- **Visual & canvas gates (`DS-01`, `DS-02`, `DS-12`)**: `lib/__tests__/contrast.test.ts` enforces WCAG 2.2 AA (`>= 4.5`) and APCA (`Lc >= 75` body, `Lc >= 60` labels/secondary copy) plus grayscale candle separation; `lib/__tests__/canvas-primitives-audit.test.ts` enforces DPR-safe snapping, `vertTouchDrag: false`, `takeScreenshot(true)`, and zero `getComputedStyle()` per frame.
- **Numeric honesty (`DS-03`)**: `formatRateWithCount` enforces `num/den` denominators and `early` labeling below `n = 10`.
- **Process vs. risk (`DS-04`)**: `Account Guardrails` and `Skill Challenges` remain distinct so dollar limits never mix with process rewards.
- **Screen-level boundaries (`RM-E6`, `RM-F4`, `RM-J3`)**: `TradeDetailSecondaryDisclosure`, `SampleDataControls`, and `StrategyLabHoldoutCard` keep decision-critical state at level one with one explicit, reversible disclosure boundary.

