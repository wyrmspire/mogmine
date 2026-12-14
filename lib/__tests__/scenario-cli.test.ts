// docs/44: mog CLI local-file mode over the docs/43 contracts, fed by the
// synthetic MogMech runner fixture. In-memory IO; no disk, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runMogCli, type CliIo } from "../scenario/cli.ts";

const EXPORT = readFileSync("lib/scenario/fixtures/mech-runner-export.json", "utf8");

function memIo(files: Record<string, string> = {}): CliIo & { files: Record<string, string> } {
  return {
    files,
    read: (p) => files[p] ?? null,
    write: (p, text) => { files[p] = text; },
  };
}
const run = (io: CliIo, ...argv: string[]) => {
  const r = runMogCli(argv, io);
  return { exitCode: r.exitCode, body: JSON.parse(r.stdout) as Record<string, any> };
};

test("validate and show never print the sealed reveal", () => {
  const io = memIo({ "exp.json": EXPORT });
  const v = run(io, "scenario", "validate", "exp.json");
  assert.equal(v.exitCode, 0);
  assert.equal(v.body.policyVersion, "mech-replay-v2");
  assert.ok(!JSON.stringify(v.body).includes("traded_target"));
  const s = run(io, "scenario", "show", "exp.json");
  assert.equal(s.exitCode, 0);
  assert.equal(s.body.card.blind.status, "pass");
  assert.ok(!JSON.stringify(s.body).includes("traded_target"), "blind card only");
});

test("reveal refuses before an answer, opens after, correction appends", () => {
  const io = memIo({ "exp.json": EXPORT });
  const early = run(io, "scenario", "reveal", "exp.json", "chain.json");
  assert.equal(early.exitCode, 3);
  assert.equal(early.body.code, "answer_required");

  const a1 = run(io, "scenario", "answer", "exp.json", "chain.json",
    "--action", "no-trade", "--request-id", "req-1", "--note", "too extended");
  assert.equal(a1.exitCode, 0);
  assert.equal(a1.body.revision, 1);
  assert.equal(a1.body.correctsRevision, null);

  // Idempotent retry replays; same id with different content conflicts.
  const retry = run(io, "scenario", "answer", "exp.json", "chain.json",
    "--action", "no-trade", "--request-id", "req-1", "--note", "too extended");
  assert.equal(retry.body.replayed, true);
  const reused = run(io, "scenario", "answer", "exp.json", "chain.json",
    "--action", "long", "--request-id", "req-1");
  assert.equal(reused.exitCode, 2);
  assert.equal(reused.body.code, "request_id_reused");

  // Correction is a new revision naming the one it corrects; original stays.
  const a2 = run(io, "scenario", "answer", "exp.json", "chain.json",
    "--action", "wait", "--request-id", "req-2");
  assert.equal(a2.body.revision, 2);
  assert.equal(a2.body.correctsRevision, 1);
  const chain = JSON.parse(io.files["chain.json"]);
  assert.equal(chain.length, 2);
  assert.equal(chain[0].payload.action, "no-trade");
  assert.equal(chain[1].payload.corrects_revision, 1);
  assert.equal(chain[1].prevSha256, chain[0].payloadSha256);

  const revealed = run(io, "scenario", "reveal", "exp.json", "chain.json");
  assert.equal(revealed.exitCode, 0);
  assert.equal(revealed.body.responseRevision, 1);
  assert.equal(revealed.body.reveal.outcome, "traded_target");
});

test("tampered export, broken chain, stale expectedRevision fail closed", () => {
  const tampered = JSON.parse(EXPORT);
  tampered.blind.reference_close = 1;
  const io = memIo({ "exp.json": JSON.stringify(tampered) });
  assert.equal(run(io, "scenario", "show", "exp.json").body.code, "invalid_export");

  const io2 = memIo({ "exp.json": EXPORT });
  run(io2, "scenario", "answer", "exp.json", "chain.json",
    "--action", "long", "--request-id", "req-1");
  const stale = run(io2, "scenario", "answer", "exp.json", "chain.json",
    "--action", "short", "--request-id", "req-2", "--expected-revision", "0");
  assert.equal(stale.body.code, "revision_conflict");
  assert.equal(stale.body.currentRevision, 1);

  const chain = JSON.parse(io2.files["chain.json"]);
  chain[0].payload.action = "short"; // edit history: pin must catch it
  io2.files["chain.json"] = JSON.stringify(chain);
  const broken = run(io2, "scenario", "reveal", "exp.json", "chain.json");
  assert.equal(broken.exitCode, 2);
  assert.equal(broken.body.code, "chain_broken");
});

test("usage and missing files are typed JSON, exit 2", () => {
  const io = memIo();
  assert.equal(run(io).body.code, "usage");
  assert.equal(run(io, "scenario", "show", "nope.json").body.code, "not_found");
  const io2 = memIo({ "exp.json": EXPORT });
  assert.equal(run(io2, "scenario", "answer", "exp.json", "c.json",
    "--action", "yolo", "--request-id", "r").body.code, "bad_action");
});
