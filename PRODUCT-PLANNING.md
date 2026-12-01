# MogMine product planning

Working document started December 1, 2026. Incoming proposals live here until they are accepted into the Blueprint, Roadmap, Board, Decisions or a numbered specification. The active convergence scope has moved to [docs/31](docs/31-product-convergence.md).

## Blueprint direction under consideration

MogMine is a persistent trader-development environment for the trader and authorized agents. Trading, Practice and Lab share a journal and Playbooks with explicit scope and distinct evidence. Today guides the current session, State explains the current journal, Development tracks progress, Intelligence organizes investigations, and the Developer Inspector verifies the software. These responsibilities can share compact navigation.

The journal and application code supply facts. Agents interpret evidence, propose changes and retain verified knowledge. Confirmed trader decisions keep provenance. Playbook assignment stays optional, read context stays independent of write destinations, and goals reward disciplined execution. One authorized journal and a shared server read model underpin every interface.

## Development

Development is a shared destination for goals, ongoing work and review over time. Trading, Practice and Lab remain where that work happens. State describes the journal now. Development tracks what the trader is working to improve and the evidence of progress.

The first candidate after operational acceptance is one weekly review and one optional monthly objective. Assemble evidence from existing daily reviews, rule adherence, Practice reps, drills and Lab projects. Show outcomes, process and denominators separately by workspace. Save a confirmed reflection and next weekly focus. Agent drafts link to evidence and require trader confirmation. Reuse existing focus and campaign progress.

| Horizon | Question |
| --- | --- |
| Trade | How did I execute this decision? |
| Daily | How did I operate, and what should I change next session? |
| Weekly | What patterns appeared, and what should I practice next? |
| Monthly | Which skills or habits improved, and should I change objectives? |
| Quarterly | Which capabilities and strategy directions deserve sustained effort? |

Later proposals include development campaigns spanning Practice, Playbooks and Lab projects; derived goal progress; evidence-backed skill rubrics; milestone history; and learning-transfer evaluation. Use actual activity dates for workload and historical dates for replay analysis. Practice and drills can use volume targets. Live measures reward selection and recognize valid no-trade days.

## Persistent memory and intelligence

Separate trader preferences and goals, strategy evidence and rule history, verified operating procedures, ongoing investigations, development lessons and reasons for decisions. Link knowledge to account, skill, project or Playbook version. Preserve it across agent providers and retrieve only relevant context.

Each candidate needs a claim or procedure, scope, evidence links, provenance, confirmation status and review conditions. Promote it after appropriate verification or trader confirmation. Retain revisions when superseded and provide inspection, correction and removal. Current authorization, schemas and house rules remain authoritative.

For a first memory slice, retrieve one verified Practice logging procedure in a later conversation and show its evidence and applicable API version. Flag obsolete procedures when contracts change. Proposed reads include `/api/v1/agent/briefing`, `/api/v1/memory` and `/api/v1/intelligence/jobs`, with separate authorization for candidate and finding writes.

Deterministic checks can identify new evidence or unfinished work and create persistent jobs. Authorized agents claim relevant jobs during conversations and submit evidence-backed findings. Plan deduplication, expiring claims and stale-input handling before multiple workers consume the queue. Background models remain optional consumers. Development goals guide investigations and measurement of whether coaching transfers to live execution.

## Analytical growth

Proposal (2026-12-01): an **Analytical Workbench** so MogMine's analysis can grow with the trader — a versioned capability registry agents can discover, run, configure and compose; level shelves; configurable ADR; stop/target/volume observations; and a shared chart document with a deterministic **SVG renderer** so agents can illustrate ideas from trades, Playbooks, reviews, Practice and drills. Spec and incoming notes: [docs/32](docs/32-analytical-workbench.md). Roadmap: Track X (`RM-X1`–`RM-X8`), after convergence closure (`RM-P6`–`RM-P11`). The operational trial is not deferred for it.

## Deferred product questions

- When weekly review earns a dedicated destination in compact navigation.
- The typed persistence model for standalone reflections, Development, Memory and Intelligence.
- Direct Playbook editing and the final distinction between Playbook Analytics and Strategy Lab.
- The full Developer Inspector beyond the existing diagnostics route and component gallery.
- Scheduled synthesis, voice capture and background models after provider-independent contracts exist.
