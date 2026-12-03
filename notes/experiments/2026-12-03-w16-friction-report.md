# Wave 16 friction report

Scope: four committed W16 experiment reports/handoffs plus lead-observed workflow evidence. These are demonstrated frictions, not product requirements. Each distinct issue is classified once. Occurrence count means observed experiment/lead events; issue count is the number of distinct IDs.

## Counts

| Class | Distinct issues | Occurrences (approx.) |
|---|---:|---:|
| Intelligence | 3 | 8 |
| Ergonomics | 6 | 10+ |
| Expression | 3 | 6+ |
| **Total** | **12** | **24+** |

## Intelligence

| ID | Demonstrated failure | Evidence / impact | Workaround or silence | Repeated? |
|---|---|---|---|---|
| I-01 | Timing cannot be separated from location/regime in the bounded sample. | Exp1 n=3, Exp2 n=3, Exp3 n=1, Exp4 recovery; conclusions remain underpowered and no detector is justified. | Preserve competing hypotheses, seek counterexamples, and keep the lesson candidate. | Yes (4 reports) |
| I-02 | OHLC coverage/reach does not establish within-bar order, order-book sequence, or trader intent. | Explicit in Exp1–3 and the Exp2 cases; causal stop/entry explanations would exceed the evidence. | Report candle facts as bounded observations; retain user-reported history separately. | Yes (3 reports) |
| I-03 | A one-case teaching tie cannot show learning efficacy. | Exp3 n=1: Form A and B tied; no generalization is supportable. | Treat tie as silence and do not infer efficacy. | No (1) |

## Ergonomics

| ID | Demonstrated failure | Evidence / impact | Workaround or silence | Repeated? |
|---|---|---|---|---|
| E-01 | Comparable evidence requires separate candle windows/calls per trade. | Exp1 separate 1m/5m calls; Exp2 six calls for three cases; Exp3 notes multiple windows. This increases setup and resumption burden. | Record exact windows and verify coverage before comparing. | Yes (3 reports) |
| E-02 | Sealed teaching and later reveal require an explicit two-render/manifest workflow. | Exp3 required separate pre-reveal and hindsight SVGs plus cursor/bar manifest checking. | Keep reveal separate and label hindsight; no software proposal follows. | No (1) |
| E-03 | Resumption packages lacked some exact endpoint/timeframe/render pointers. | Exp4 recovered records but not a 5m reference or directly reachable render; bounded recovery was incomplete. | Use the available `/checks/trade` fallback and record the missing references. | No (1) |
| E-04 | Candle subresource discoverability is weak. | Exp4 direct candle subresources under the trade URL returned 404; recovery depended on `/checks/trade`. | Record the failed path and fallback rather than silently substituting. | No (1) |
| E-05 | Prescribed nested `/usr/lib/chatgpt/resources/codex exec` worker bootstrap failed before task. | Lead observed repeated read-only-filesystem failures while initializing its in-process app-server. Luna-low isolated collaboration workers used the same context-free packets/worktrees/model intent. This is workflow/tool ergonomics, not product behavior. | Use isolated collaboration workers; do not reinterpret as MogMine behavior. | Yes (multiple attempts) |
| E-06 | Normal `git merge --no-ff` and targeted integration checkout hit linked-worktree ORIG_HEAD/index locks. | Lead observed read-only-filesystem failures; integration worktree stayed stale. | Safe fast-forward via `git update-ref`, then fresh downstream worktrees preserved commits. | Yes (multiple attempts) |

## Expression

| ID | Demonstrated failure | Evidence / impact | Workaround or silence | Repeated? |
|---|---|---|---|---|
| X-01 | Renderer cannot show a counterfactual panel/outcome without implying unsupported precision or certainty. | Exp1 omitted a hypothetical panel; Exp2 explicitly omitted unsupported counterfactual claims. | Deliberately omit the visual and name why; show only supported truth classes. | Yes (2 reports) |
| X-02 | Renderer/API has no learner-response or confidence field. | Exp3 judgments lived in the experiment note rather than being inferred from the API. | Record the judgment in the evidence note; do not invent a field or infer efficacy. | No (1) |
| X-03 | Compact API findings need explicit decision-time versus hindsight labels. | Exp4 required this distinction when reporting the shifted exit and recovered evidence. | Label the layers in the handoff/report. | No (1) |

## Repeated-expression software work candidates

- X-01 — Exploratory candidate: explicit uncertainty/truth-class treatment for counterfactual comparisons so hypothetical outcomes cannot resemble recorded evidence.

Only X-01 crosses the repetition threshold. It is listed as a candidate observation only; this report does not design or build an endpoint, DSL, runtime, or schema. No intelligence or ergonomics friction is promoted to product software.

Expression failures seen once and therefore excluded: X-02 (missing learner-response/confidence field) and X-03 (need for explicit decision-time/hindsight labels). The one-case tie in I-03 is intelligence, not expression.

## Limits

Counts are classifications of demonstrated friction, not prevalence estimates. Exp3 is n=1, and Exp1/2 are deliberately selected n=3 samples. Lead tool and Git failures are operational observations only; they do not describe MogMine product behavior.
