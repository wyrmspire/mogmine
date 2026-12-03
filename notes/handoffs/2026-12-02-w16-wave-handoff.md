# Wave 16 final handoff

Codex lead; baseline `d304918`. This was local-only: no push, deploy, migration, `main` merge, or PR #71 action. The stale already-open `/home/devpc/mogmine-w16-integration` index/worktree was caused by host EROFS; the branch ref and this fresh final worktree are correct.

## Credential and records

Credential verification returned owner `7900dd36-3527-4405-b92e-a52ab103b950` with `read` and `write` scopes, matching the wave prompt. This key's account was treated as the owner's real journal partition; no informal key name is asserted and no key material is recorded.

All nine production writes were read back:

- Exp1 journal `exp-20261202-w16-exp1-confirmation`; candidate memory `mem-20261202-exp1-confirmation-timing`.
- Exp2 journal `exp-20261202-w16-exp2-stop-argument`; candidate memory `mem-20261202-exp2-stop-argument`.
- Exp3 journal `exp-20261203-w16-exp3-blind-teaching`; candidate memory `mem-20261203-exp3-blind-teaching`.
- Resumption-package candidate memory `mem-20261203-w16-exp4-resumption-package`.
- Exp4 journal `exp-20261203-w16-exp4-resumption`; candidate memory `mem-20261203-w16-exp4-candle-shift`.

Every lesson/procedure memory remained `candidate`; nothing was self-confirmed. Renders were compute-only and not saved production records.

## Experiments

- Exp1 (n=3 MES): archived 1m/5m windows showed waiting would have hurt two entries, while the weak-confirmation case was entangled with location/regime. No universal detector or stronger lesson; no render.
- Exp2 (n=3): separated reported stop history, bounded candle observation, and hindsight; one structural, one premature, and one counterexample case. Three light-theme SVG argument panels rendered; unsupported within-bar/counterfactual claims were omitted.
- Exp3 (n=1 unseen case): concise explanation and sealed Practice chart tied before reveal; neither discriminated timing from location/regime. Separate hindsight render was labelled and excluded from the judgment. The cursor (14:30Z) predates the recorded 15:00Z entry.
- Exp4: recovered the resumption package and followed `trade-20261123-c`; `/checks/trade` established complete 1m coverage and aligned the stated exit from 20:55Z to 20:56Z. Direct candle subresource was 404; no 5m direct retrieval or render pointer was recovered.

## Friction and craft outcome

The friction report classifies 3 intelligence, 6 ergonomics, and 3 expression issues. The repeated-expression list contains only X-01: narrowly, the renderer cannot show a counterfactual panel/outcome without implying unsupported precision or certainty. Nested-runner bootstrap and linked-worktree EROFS workarounds are operational ergonomics, not product behavior.

Field Manual v1.1 is in `docs/36-agent-craft-field-manual.md`; it adds bounded W16 lessons on OHLC limits, deliberate omission, decision-cursor alignment, one-case teaching ties, and exact resumption pointers. Artifacts are the four experiment reports, friction report, three Exp2 SVGs, two Exp3 SVGs, and the prior worker handoffs under `notes/experiments/` and `notes/handoffs/`.

## Branches

At gate start, exact hashes were: `wave16/field-manual` `720dc32b4bd4e55265748f0f91c56421b453ffc5`; `wave16/exp1` `a0cc07ee3ef0b1ff4bf16ae97c156a87bb547285`; `wave16/exp2` `51dc720ff094dd4efe9a3652dcc2ee5b7835621e`; `wave16/exp3` `dcb60127553717f51b54f2d251122bd547eb1cfd`; `wave16/exp4` `ec27db3aba585bfe001712996530fb8916b4aa5a`; `wave16/part3` `bf827b49aeb136163262c8ea8bb1de5b6cff79d3`; `wave16/integration` `bf827b49aeb136163262c8ea8bb1de5b6cff79d3`. Important integration commits are `be411cb`, `720dc32`, `498ae6b`, `e28b7fc`, `a0cc07e`, `51dc720`, `dcb6012`, `ec27db3`, `7e453ca`, and `bf827b4`. Final handoff commit is pending at writing.

## Serialized authoritative gate

Commands ran in order, with logs in `/home/devpc/mogmine-w16-logs/`:

1. `nice -n 10 npm test` — exit 0; 2,345 tests, 2,344 pass, 0 fail, 1 cancelled, 1 skipped, 0 todo; 45 suites; duration 58,610.682 ms.
2. `nice -n 10 npx tsc --noEmit` — exit 0; no output.
3. `nice -n 10 npm run check:file-length` — exit 0; checked 467 source files; 10 files over the 450-line target (all listed existing files; none touched).

`git diff --check` passed. Before this handoff was added, `git diff --stat d304918..HEAD` reported 20 files changed, 421 insertions, 0 deletions; the exact file list is the 20 paths in the integrated wave: `docs/32-analytical-workbench.md`, `docs/36-agent-craft-field-manual.md`, the four experiment markdown reports, five SVG/report artifacts, and nine prior W16 handoff files under `notes/` (see `git diff --name-only d304918..HEAD`). The final commit adds this handoff as the 21st changed file.

## Limitations

Samples are small and selected; Exp3 is n=1 and its cursor predates recorded entry. Exp4 recovered only 1m via checks, not 5m direct retrieval. Operational nested-runner failure used the prescribed Codex runner fallback (isolated collaboration worker runner). None is a product blocker.
