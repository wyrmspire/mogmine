# 31 — Product convergence, State, journal and visual foundation

Status: approved for implementation on 2026-12-01. Execution wave: `MM-W11-PC`.

## 1. Product boundary

MogMine is a persistent trading journal and trader-development environment shared by the trader and authorized agents. Trading records execution, Practice develops discretionary skill, and Strategy Lab tests hypotheses. The journal provides chronology, Playbooks organize strategy evidence, State explains the current journal, and diagnostics verify the software.

This wave extends the integrated `wrap/mm-w10-wrap-integrated` baseline. It does not replace existing records, duplicate trades into a timeline table, merge journal identities, apply migrations, or introduce persistent memory and Intelligence persistence.

The read-only inventory on 2026-12-01 confirmed two distinct identities with different emails. Gmail user `a5d18567-0302-42ff-8454-159546c49849` holds 51 trades, six accounts, four plans, two daily reviews and eight Practice sessions. Proton user `7900dd36-3527-4405-b92e-a52ab103b950` holds six trades, two accounts, two plans, two daily reviews and two Practice sessions. Both have separate active agent keys. The migration ledger records Practice/Lab containers at `20261130051555` and daily-review Practice scope at `20261130135238`. Intended ownership still needs owner confirmation. No records or keys are transferred by this wave. Sandbox records and conclusions never enter the personal journal automatically.

## 2. Frozen contracts

### 2.1 Playbook evidence

`ThreeTierPlaybookEvidence` remains separated into `lab`, `practice` and `trading`. Every average has its own `priced` denominator. `unavailable` is distinct from a measured zero. Evidence is filtered by Playbook ID and version when records carry a version. Practice repetitions require a valid Practice account and a valid linked Practice pass. `AccountView` restricts eligible Trading and Practice accounts without pooling tiers. Lab evidence comes from persisted Strategy Lab runs and remains hypothetical.

### 2.2 Plan attachments

Plan records carry attachment metadata, never synchronized base64 payloads. Durable objects use a private `mogmine-plan-attachments` bucket and owner-prefixed immutable paths. Supported images remain PNG, JPEG and WebP, at most 5 MB. Browser and agent flows request authorized upload and time-limited read access. Storage policies require the authenticated owner path. No migration is applied by this wave.

Shared preparation is keyed by market date and symbol. Account intentions and Practice-pass plans retain their own scopes. Practice may see shared preparation only when its `captured_at` and record availability are both valid and no later than the replay cursor. Missing or invalid timestamps fail closed.

### 2.3 State snapshot

`MogMineStateSnapshot` is a read-only aggregate with these top-level fields:

- `identity`: journal owner ID, email when available, account fingerprint, authorized-key metadata for the same owner, and an as-of time.
- `today`: CT session date and rollover, separately scoped plans, Trading trades, Practice work performed, Lab activity and review states.
- `settings`: effective fixed R and chart/session settings, with historical facts unchanged.
- `data_health`: server-visible archive/levels and sync facts plus explicit unavailable fields for device-local state.
- `loose_ends`: scoped review/tag counts, open passes, unfinished reviews, plans without trades and unresolved links.

The pure builder is shared by the agent route and UI. Each figure names its scope and as-of time. An owner can see only that owner’s fingerprint and key metadata. Comparing another identity requires a separately authenticated response.

### 2.4 Journal timeline

`JournalTimelineItem` is a reference to a canonical record, with `kind`, `record_id`, `activity_at`, optional `market_at`, workspace, account/pass/project scope, title and summary. It does not copy record bodies or combine financial totals across environments. The initial timeline derives plans, trades, Practice sessions, Lab runs and daily reviews. Standalone reflections and durable journal-entry persistence are deferred.

### 2.5 Visual semantics

Deep obsidian remains the canvas. Workspace cues supplement text labels. Gold retains process-adherence meaning, so Trading uses a restrained warm edge rather than turning every selected control gold. Practice uses violet and Lab uses cyan in the workspace switcher, context strips and gallery examples. A screen gets one dominant primary action. Mobile hides desktop keyboard hints. User-facing copy omits internal issue and rule IDs.

## 3. Packages and dependencies

| Package | Outcome | Depends on |
| --- | --- | --- |
| `PC-1` | Correct and fully wire three-tier Playbook evidence | Integrated W10 records |
| `PC-2` | Private durable plan attachment contract, upload/read API and fail-closed shared-prep visibility | Existing attachment metadata, Supabase migration only |
| `PC-3` | Pure State builder, authenticated `/api/v1/state`, and human `/state` page | Existing stores and session/archive read models |
| `PC-4` | Read-only `/journal` chronology over canonical records | Existing records and dual-clock semantics |
| `PC-5` | Gallery-led workspace cues and mechanical Feed/Tune/Review cleanup | Existing `/dev/components` gallery |

`PC-1`, `PC-2`, `PC-3`, `PC-4` and `PC-5` have disjoint write sets. The integrator owns `AppShell.tsx`, OpenAPI registration, persistence registry changes, shared navigation and coordination documents.

## 4. Acceptance

1. A Playbook with versioned Lab runs, linked Practice repetitions and Trading trades displays three correct, unblended tiers with honest denominators.
2. A plan image can be uploaded to an owner-only path and read through short-lived authorization. Ordinary plan JSON contains metadata only. Practice hides shared preparation when either availability timestamp is missing, invalid or after its replay cursor.
3. The State builder produces the same contract for server and local UI inputs. It states whose journal is shown, distinguishes server and device visibility, and tells one whole-day story without pooling Trading, Practice and Lab results.
4. Journal chronology orders by actual activity while preserving historical market time and references canonical records without copying them.
5. The gallery and live workspace switcher remain legible without color. Mobile keyboard hints disappear, duplicate settings are removed, and internal IDs leave user-facing copy.
6. Targeted worker checks pass. After integration, one serialized gate runs typecheck, lint, tests, file-length checks and build. Signed-in desktop and `390×844` browser acceptance are recorded. Real-phone acceptance remains an owner action.

## 5. Deferred

Journal identity transfers, commissions, standalone journal-entry persistence, weekly/monthly Development records, persistent memory, Intelligence jobs, background models, broad Playbook route restructuring and the full Developer Inspector remain separate packages. The operational trial begins only after identity and deployment acceptance are recorded.
