# Qualified Bridge research retrieval

`researchFindings@1` now defaults to the recovered authoritative findings ledger,
with LAB run references retained separately. The immutable v2 artifact contains
148 claim rows: 58 HOLDS, 20 FAILED, 62 UNTESTED, eight VERIFIED-CODE. Status and
claim grade are distinct; a closed line retains its exact revisit restriction.
HOLDS is not a validated trading edge or production promotion. Evidence references,
experiment identifiers, data source, permitted use and supersession text stay with
each claim. Registry links are source references, not newly evaluated hypotheses.

Current retrieval is explicitly `knowledgeMode: current`: this describes knowledge
in the exported source snapshot today, not knowledge available when a historical
trade was entered. Use `knowledgeMode: decision-time` and an `asOf` timestamp for
historical analysis. Rows with unknown or later publication clocks are withheld,
with an explicit count and notice. The ledger supplies no verified publication
clocks, so historical decision-time retrieval presently returns no claims rather
than assigning midnight or the ledger harvest date to them. Standalone skill mode
derives its historical cutoff from the visible decision bar.

Programmatic `runResearchFindings` supports topic, status, limit, knowledgeMode and
asOf. It returns sourceCommit, entries, totalMatched, returned,
withheldForKnowledgeTime and notice. Skill output includes the same knowledge
policy and source pin alongside entriesJson. No new endpoint, live ledger read,
research run, journal write or memory promotion occurs.

The earlier v1 snapshot remains retrievable by explicit artifact ID and byte
unchanged. Its legacy manifest commit identifies the old export integration rather
than the payload's source commit; v2 requires exact source-identity agreement.
Both versions require a matching SHA-256, expected schema/kind and a path contained
inside the artifact directory. New defaults prefer v2; this does not silently
rewrite older evidence.
