# Showmob teaching contract for MogMine / MogCraft (Gemini, Chris-relayed 2026-12-13)

Attributed recommendation, scavenged at Chris's direction. Adopt Showmob content-language contract, teaching primitives, representation-director rules; leave static repo-JSON publishing. Agents compose bounded typed vocabulary; app owns renderer. No new renderer/wave authorized by this filing.

## Adopt: content contract
- Flat versioned JSON grammar (`app/src/schema.ts`): `{id,type,...fields}`, `schemaVersion:1`, no raw HTML/CSS/code from AI to UI.
- Strict validator (`app/src/validation.ts`): `validateArtifact()` path errors, fail closed, agent self-corrects.
- Semantic tokens not colors (`style.css`, contrast test): tones note/positive/warning, MogMine obsidian/gold palette.
- Block gallery living contract + CI specimen per block type; visual regression + AI vocabulary reference.

## Teaching primitives
exercise+hidden worked answer; fill-in+reveal (commit before critique/next bars); choice (unscored framing) vs checklist (multi-item verification); slideshow as in-page block never global mode; hero-density scaling micro/short/full. Annotated figure earned primitive: MogMine SVG chart easel is first-class block type mixing chart annotations with exercise/comparison/compact-table. Astra: chart must carry swept level, decision time, reference vs fill price.

## Director rules (teaching vs explaining)
Semantic mass/restraint: UI matches insight weight. Pressure-to-block: spatial->easel, decision->choice/exercise, lookup->compact-table/stat-strip, sequence->steps/slideshow. Apply test: lesson requires user acts on own data/chart; empty apply = lecturing.

## Agent API / revisions
Optimistic locking expectedRevision 409, requestId idempotency, append-only revisions SHA-256 canonical JSON pinning feedback to exact version. Two-tap feedback: wrong widget choice (director fix) vs missing primitive (backlog).

## Leave behind
Repo-JSON/Git PR publishing (use Supabase Postgres JSONB, private, mogmine_ only on shared project); 6-file batch ceremony for live coaching (director checks in-memory); domain widgets bio-quest/activity-week/effort-check (keep adapter-seam pattern).

## Policy naming (Astra harm #2)
Shared replays use Mech corrected engine, policy_version mech-replay-v2, filled-risk denominator, hold from fill. Lab preview provisional: target touch, limit gap improvement, planned-risk, horizon from submission, both-hit ambiguous. Mine account R = $P&L/$300 unit. Never compare across conventions unnamed; preserve old studies.
