// docs/44: mog CLI local-file mode over the docs/43 contracts, fed by the
// synthetic MogMech runner fixture. In-memory IO; no disk, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runMogCli, type CliIo } from "../scenario/cli.ts";
import { canonicalSha256 } from "../scenario/persistence.ts";
import { ROOM_BLOCK_GALLERY } from "../teaching/gallery.ts";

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

test("answer geometry: all-or-none, tick-snapped, crossing refused, correction travels", () => {
  const io = memIo({ "exp.json": EXPORT });
  const geo = ["--entry", "99", "--stop", "101", "--target", "95"];
  const a1 = run(io, "scenario", "answer", "exp.json", "chain.json",
    "--action", "short", "--request-id", "g-1", ...geo);
  assert.equal(a1.exitCode, 0);
  assert.deepEqual(a1.body.geometry, { entry: 99, stop: 101, target: 95, tick: 0.25 });
  assert.equal(a1.body.readout.riskPoints, 2);
  assert.equal(a1.body.readout.rewardPoints, 4);
  assert.equal(a1.body.readout.rMultiple, 2);
  const chain = JSON.parse(io.files["chain.json"]);
  assert.deepEqual(chain[0].payload.geometry, a1.body.geometry);

  // Retry with identical geometry replays; different geometry conflicts.
  const retry = run(io, "scenario", "answer", "exp.json", "chain.json",
    "--action", "short", "--request-id", "g-1", ...geo);
  assert.equal(retry.body.replayed, true);
  const reused = run(io, "scenario", "answer", "exp.json", "chain.json",
    "--action", "short", "--request-id", "g-1",
    "--entry", "99", "--stop", "102", "--target", "95");
  assert.equal(reused.body.code, "request_id_reused");

  // Correction with new geometry appends; the original geometry stays.
  const a2 = run(io, "scenario", "answer", "exp.json", "chain.json",
    "--action", "short", "--request-id", "g-2",
    "--entry", "99.5", "--stop", "101", "--target", "95");
  assert.equal(a2.body.correctsRevision, 1);
  const chain2 = JSON.parse(io.files["chain.json"]);
  assert.equal(chain2[0].payload.geometry.entry, 99);
  assert.equal(chain2[1].payload.geometry.entry, 99.5);
});

test("bad geometry fails closed before any write", () => {
  const io = memIo({ "exp.json": EXPORT });
  const cases: [string[], string][] = [
    [["--action", "long", "--entry", "99", "--stop", "101", "--target", "105"], "stop_not_beyond_entry"],
    [["--action", "short", "--entry", "99", "--stop", "99", "--target", "95"], "stop_equals_entry"],
    [["--action", "long", "--entry", "99.1", "--stop", "97", "--target", "103"], "entry_off_tick"],
    [["--action", "long", "--entry", "99", "--stop", "97"], "all-or-none"],
    [["--action", "no-trade", "--entry", "99", "--stop", "97", "--target", "103"], "carries no"],
  ];
  cases.forEach(([args, needle], i) => {
    const r = run(io, "scenario", "answer", "exp.json", "chain.json",
      ...args, "--request-id", `bad-${i}`);
    assert.equal(r.exitCode, 2, needle);
    assert.equal(r.body.code, "bad_geometry");
    assert.ok(JSON.stringify(r.body).includes(needle), needle);
  });
  assert.equal(io.files["chain.json"], undefined, "no chain written on refusal");
});

// docs/44 API mode: same commands against the answer/reveal endpoints, fake
// transport. Token is injected (env in scripts/mog.mts), never argv.
import { runMogCliApi, type CliApiIo } from "../scenario/cli.ts";

function fakeApi(
  respond: (url: string, body: unknown) => { status: number; body: unknown },
  token: string | null = "mmk_test",
  files: Record<string, string> = {},
): CliApiIo & { calls: { method: string; url: string; body: unknown; token: string }[] } {
  const calls: { method: string; url: string; body: unknown; token: string }[] = [];
  return {
    calls,
    token,
    read: (path) => files[path] ?? null,
    get: async (url, tok) => {
      calls.push({ method: "GET", url, body: undefined, token: tok });
      return respond(url, undefined);
    },
    post: async (url, body, tok) => {
      calls.push({ method: "POST", url, body, token: tok });
      return respond(url, body);
    },
  };
}
const runApi = async (io: CliApiIo, ...argv: string[]) => {
  const r = await runMogCliApi(argv, io);
  return { exitCode: r.exitCode, body: JSON.parse(r.stdout) as Record<string, any> };
};

test("api answer posts the CLI payload and prints the same typed JSON", async () => {
  const io = fakeApi(() => ({
    status: 200,
    body: { ok: true, data: { scenarioId: "scn 1", revision: 2, replayed: false, correctsRevision: 1 } },
  }));
  const r = await runApi(io, "scenario", "answer", "--api", "https://mogmine.test/",
    "--scenario", "scn 1", "--action", "short", "--request-id", "g-2",
    "--expected-revision", "1", "--corrects-revision", "1",
    "--entry", "99", "--stop", "101", "--target", "95", "--note", "terrain");
  assert.equal(r.exitCode, 0);
  assert.equal(r.body.mode, "api");
  assert.equal(r.body.revision, 2);
  assert.equal(io.calls[0].url, "https://mogmine.test/api/v1/scenario/scn%201/answer");
  assert.deepEqual(io.calls[0].body, {
    action: "short", requestId: "g-2", expectedRevision: 1, note: "terrain",
    geometry: { entry: 99, stop: 101, target: 95, tick: 0.25 }, correctsRevision: 1,
  });
  assert.ok(!JSON.stringify(r.body).includes("mmk_test"), "token never prints");
});

test("api reveal: answer_required keeps exit 3, other errors exit 2 with reason", async () => {
  const sealed = fakeApi(() => ({
    status: 403,
    body: { ok: false, error: { code: "forbidden", reason: "answer_required", message: "answer first" } },
  }));
  const early = await runApi(sealed, "scenario", "reveal",
    "--api", "https://mogmine.test", "--scenario", "scn-1");
  assert.equal(early.exitCode, 3);
  assert.equal(early.body.code, "answer_required");
  assert.equal(early.body.status, 403);

  const down = fakeApi(() => ({
    status: 503,
    body: { ok: false, error: { code: "unavailable", reason: "rpc_missing", message: "unavailable" } },
  }));
  const r = await runApi(down, "scenario", "reveal",
    "--api", "https://mogmine.test", "--scenario", "scn-1");
  assert.equal(r.exitCode, 2);
  assert.equal(r.body.code, "rpc_missing");
});

test("api reveal: aftermath re-pinned locally before it prints", async () => {
  const reveal = { decision_id: "scn-1", outcome: "random_moment", aftermath_bars: [] };
  const pin = canonicalSha256(reveal);
  const good = fakeApi(() => ({
    status: 200,
    body: { ok: true, data: { scenarioId: "scn-1", reveal, revealSha256: pin, responseRevision: 1 } },
  }));
  const r = await runApi(good, "scenario", "reveal",
    "--api", "https://mogmine.test", "--scenario", "scn-1");
  assert.equal(r.exitCode, 0);
  assert.equal(r.body.reveal.outcome, "random_moment");
  assert.equal(r.body.revealSha256, pin);

  // Tampered aftermath, another card's seal, or no gate answer: the
  // outcome bytes refuse whole rather than printing unverified.
  for (const data of [
    { scenarioId: "scn-1", reveal: { ...reveal, outcome: "traded_target" }, revealSha256: pin, responseRevision: 1 },
    { scenarioId: "scn-2", reveal, revealSha256: pin, responseRevision: 1 },
    { scenarioId: "scn-1", reveal, revealSha256: pin, responseRevision: 0 },
    { scenarioId: "scn-1", reveal, revealSha256: "not-a-pin", responseRevision: 1 },
  ]) {
    const io = fakeApi(() => ({ status: 200, body: { ok: true, data } }));
    const refused = await runApi(io, "scenario", "reveal",
      "--api", "https://mogmine.test", "--scenario", "scn-1");
    assert.equal(refused.exitCode, 2);
    assert.equal(refused.body.code, "bad_reveal");
    assert.ok(!JSON.stringify(refused.body).includes("random_moment"));
    assert.ok(!JSON.stringify(refused.body).includes("traded_target"));
  }
});

test("api mode fails closed before any request: no token, bad url, no expected-revision, bad geometry", async () => {
  const ok200 = () => ({ status: 200, body: { ok: true, data: {} } });
  const noToken = fakeApi(ok200, null);
  assert.equal((await runApi(noToken, "scenario", "reveal",
    "--api", "https://mogmine.test", "--scenario", "s")).body.code, "missing_token");
  assert.equal(noToken.calls.length, 0);

  const io = fakeApi(ok200);
  assert.equal((await runApi(io, "scenario", "reveal",
    "--api", "ftp://mogmine.test", "--scenario", "s")).body.code, "bad_api_url");
  assert.equal((await runApi(io, "scenario", "answer",
    "--api", "https://mogmine.test", "--scenario", "s",
    "--action", "long", "--request-id", "r")).body.code, "bad_expected_revision");
  assert.equal((await runApi(io, "scenario", "answer",
    "--api", "https://mogmine.test", "--scenario", "s",
    "--action", "long", "--request-id", "r", "--expected-revision", "0",
    "--entry", "99", "--stop", "101", "--target", "105")).body.code, "bad_geometry");
  assert.equal(io.calls.length, 0, "no request sent on local refusal");
});

test("api transport failure is typed and token-free", async () => {
  const io: CliApiIo = {
    token: "mmk_secret",
    read: () => null,
    get: async () => { throw new Error("ECONNREFUSED mmk_secret"); },
    post: async () => { throw new Error("ECONNREFUSED mmk_secret"); },
  };
  const r = await runApi(io, "scenario", "reveal",
    "--api", "https://mogmine.test", "--scenario", "s");
  assert.equal(r.exitCode, 2);
  assert.equal(r.body.code, "api_unreachable");
  assert.ok(!JSON.stringify(r.body).includes("mmk_secret"));
});

// docs/44 CLI API mode for validate/show/import over the import/show
// endpoints. The blind card is re-pinned locally before it prints; import
// validates the envelope before any request, so a tampered export (sealed
// reveal included) never leaves the machine.
const EXPORT_OBJ = JSON.parse(EXPORT) as Record<string, any>;
const cardData = () => ({
  status: 200,
  body: {
    ok: true,
    data: {
      card: {
        id: "scn-1", decisionId: EXPORT_OBJ.decisionId,
        policyVersion: EXPORT_OBJ.policyVersion,
        blind: structuredClone(EXPORT_OBJ.blind), blindSha256: EXPORT_OBJ.blindSha256,
      },
      currentRevision: 2,
    },
  },
});

test("api show GETs the blind card; api validate prints pins only", async () => {
  const io = fakeApi(cardData);
  const shown = await runApi(io, "scenario", "show",
    "--api", "https://mogmine.test/", "--scenario", "scn-1");
  assert.equal(shown.exitCode, 0);
  assert.equal(shown.body.mode, "api");
  assert.equal(shown.body.card.blindSha256, EXPORT_OBJ.blindSha256);
  assert.equal(shown.body.currentRevision, 2);
  assert.equal(io.calls[0].method, "GET");
  assert.equal(io.calls[0].url, "https://mogmine.test/api/v1/scenario/scn-1");
  assert.ok(!JSON.stringify(shown.body).includes("traded_target"), "blind card only");

  const v = await runApi(io, "scenario", "validate",
    "--api", "https://mogmine.test", "--scenario", "scn-1");
  assert.equal(v.exitCode, 0);
  assert.equal(v.body.decisionId, EXPORT_OBJ.decisionId);
  assert.equal(v.body.blindSha256, EXPORT_OBJ.blindSha256);
  assert.equal(v.body.currentRevision, 2);
  assert.equal(v.body.card, undefined, "validate prints no blind content");
});

test("api show/validate refuse a card that fails its pin or leaks", async () => {
  const tampered = fakeApi(() => {
    const r = cardData();
    (r.body.data.card.blind as Record<string, unknown>).reference_close = 1;
    return r;
  });
  const r = await runApi(tampered, "scenario", "show",
    "--api", "https://mogmine.test", "--scenario", "scn-1");
  assert.equal(r.exitCode, 2);
  assert.equal(r.body.code, "blind_sha_mismatch");
  assert.ok(!JSON.stringify(r.body).includes("reference_close"), "card not printed");

  const missing = fakeApi(() => ({
    status: 404,
    body: { ok: false, error: { code: "not_found", reason: "scenario_not_found", message: "no scenario with that id" } },
  }));
  const nf = await runApi(missing, "scenario", "validate",
    "--api", "https://mogmine.test", "--scenario", "nope");
  assert.equal(nf.exitCode, 2);
  assert.equal(nf.body.code, "scenario_not_found");
  assert.equal(nf.body.status, 404);
});

test("api import validates locally, defaults --scenario to decisionId, posts the envelope", async () => {
  const io = fakeApi(() => ({
    status: 200,
    body: { ok: true, data: { scenarioId: EXPORT_OBJ.decisionId, replayed: false, currentRevision: 0 } },
  }), "mmk_test", { "exp.json": EXPORT });
  const r = await runApi(io, "scenario", "import", "exp.json",
    "--api", "https://mogmine.test");
  assert.equal(r.exitCode, 0);
  assert.equal(r.body.replayed, false);
  assert.equal(io.calls[0].method, "POST");
  assert.equal(io.calls[0].url,
    `https://mogmine.test/api/v1/scenario/${EXPORT_OBJ.decisionId}/import`);
  assert.deepEqual(io.calls[0].body, EXPORT_OBJ);
  assert.ok(!JSON.stringify(r.body).includes("mmk_test"), "token never prints");

  // Explicit id wins; a conflict keeps the server code.
  const conflict = fakeApi(() => ({
    status: 409,
    body: { ok: false, error: { code: "conflict", reason: "scenario_conflict", message: "different blind" } },
  }), "mmk_test", { "exp.json": EXPORT });
  const c = await runApi(conflict, "scenario", "import", "exp.json",
    "--api", "https://mogmine.test", "--scenario", "scn-9");
  assert.equal(c.exitCode, 2);
  assert.equal(c.body.code, "scenario_conflict");
  assert.equal(conflict.calls[0].url, "https://mogmine.test/api/v1/scenario/scn-9/import");
});

test("api import fails closed before any request: tampered or missing file, no token", async () => {
  const tampered = JSON.stringify({ ...EXPORT_OBJ, blindSha256: "0".repeat(64) });
  const io = fakeApi(() => ({ status: 200, body: { ok: true, data: {} } }),
    "mmk_test", { "exp.json": tampered });
  const r = await runApi(io, "scenario", "import", "exp.json",
    "--api", "https://mogmine.test");
  assert.equal(r.exitCode, 2);
  assert.equal(r.body.code, "invalid_export");
  assert.equal(io.calls.length, 0, "tampered envelope never sent");

  const missing = await runApi(io, "scenario", "import", "nope.json",
    "--api", "https://mogmine.test");
  assert.equal(missing.body.code, "not_found");
  assert.equal(io.calls.length, 0);

  const noToken = fakeApi(() => ({ status: 200, body: { ok: true, data: {} } }),
    null, { "exp.json": EXPORT });
  const nt = await runApi(noToken, "scenario", "import", "exp.json",
    "--api", "https://mogmine.test");
  assert.equal(nt.body.code, "missing_token");
  assert.ok(JSON.stringify(nt.body).includes("write scope"));
  const ntShow = await runApi(noToken, "scenario", "show",
    "--api", "https://mogmine.test", "--scenario", "s");
  assert.ok(JSON.stringify(ntShow.body).includes("read scope"));
  assert.equal(noToken.calls.length, 0);

  // A file positional on show is local mode; refuse instead of ignoring it.
  const stray = await runApi(io, "scenario", "show", "exp.json",
    "--api", "https://mogmine.test", "--scenario", "s");
  assert.equal(stray.body.code, "usage");
});

test("api list GETs the inbox, passes --limit, prints identity/revision only", async () => {
  const io = fakeApi(() => ({
    status: 200,
    body: { ok: true, data: { items: [
      { id: "scn-2", decisionId: "d2", blindSha256: "a".repeat(64),
        currentRevision: 0, awaitingJudgment: true, createdAt: null },
      { id: "scn-1", decisionId: "d1", blindSha256: "b".repeat(64),
        currentRevision: 2, awaitingJudgment: false, createdAt: null },
    ], awaitingJudgment: 1 } },
  }));
  const r = await runApi(io, "scenario", "list",
    "--api", "https://mogmine.test/", "--limit", "10");
  assert.equal(r.exitCode, 0);
  assert.equal(r.body.mode, "api");
  assert.equal(r.body.awaitingJudgment, 1);
  assert.equal(r.body.items[0].awaitingJudgment, true);
  assert.equal(io.calls[0].method, "GET");
  assert.equal(io.calls[0].url, "https://mogmine.test/api/v1/scenario?limit=10");
  assert.ok(!JSON.stringify(r.body).includes("mmk_test"), "token never prints");

  const bare = await runApi(io, "scenario", "list", "--api", "https://mogmine.test");
  assert.equal(bare.exitCode, 0);
  assert.equal(io.calls[1].url, "https://mogmine.test/api/v1/scenario",
    "no --limit leaves the server default in charge");
});

test("api list fails closed before any request: bad limit, stray --scenario, no token", async () => {
  const io = fakeApi(() => ({ status: 200, body: { ok: true, data: {} } }));
  for (const bad of ["0", "201", "2.5", "many"]) {
    const r = await runApi(io, "scenario", "list",
      "--api", "https://mogmine.test", "--limit", bad);
    assert.equal(r.body.code, "bad_limit", bad);
  }
  const stray = await runApi(io, "scenario", "list",
    "--api", "https://mogmine.test", "--scenario", "scn-1");
  assert.equal(stray.body.code, "usage");
  assert.equal(io.calls.length, 0, "no request sent on local refusal");

  const noToken = fakeApi(() => ({ status: 200, body: { ok: true, data: {} } }), null);
  const nt = await runApi(noToken, "scenario", "list", "--api", "https://mogmine.test");
  assert.equal(nt.body.code, "missing_token");
  assert.ok(JSON.stringify(nt.body).includes("read scope"));
  assert.equal(noToken.calls.length, 0);
});

test("api list refuses a malformed inbox or one carrying blind/outcome bytes", async () => {
  const leaking = fakeApi(() => ({
    status: 200,
    body: { ok: true, data: { items: [{ id: "scn-1", reveal: { outcome: "x" } }],
      awaitingJudgment: 0 } },
  }));
  const r = await runApi(leaking, "scenario", "list", "--api", "https://mogmine.test");
  assert.equal(r.exitCode, 2);
  assert.equal(r.body.code, "bad_list");
  assert.ok(!JSON.stringify(r.body).includes("outcome"), "leaking list not printed");

  const down = fakeApi(() => ({
    status: 503,
    body: { ok: false, error: { code: "unavailable", reason: "rpc_missing", message: "unavailable" } },
  }));
  const d = await runApi(down, "scenario", "list", "--api", "https://mogmine.test");
  assert.equal(d.exitCode, 2);
  assert.equal(d.body.code, "rpc_missing", "server code kept (migration unapplied = 503)");
});

test("pack validates the whole set, refuses duplicates, never prints reveal", () => {
  const second = JSON.parse(EXPORT);
  second.decisionId = "pack-second";
  second.blind.decision_id = "pack-second";
  second.reveal.decision_id = "pack-second";
  second.blindSha256 = canonicalSha256(second.blind);
  second.revealSha256 = canonicalSha256(second.reveal);
  const io = memIo({ "a.json": EXPORT, "b.json": JSON.stringify(second) });
  const r = run(io, "scenario", "pack", "a.json", "b.json");
  assert.equal(r.exitCode, 0);
  assert.equal(r.body.count, 2);
  assert.deepEqual(r.body.policies, ["mech-replay-v2"]);
  assert.equal(r.body.items[1].decisionId, "pack-second");
  assert.ok(!JSON.stringify(r.body).includes("traded_target"), "pins only");

  const dup = run(io, "scenario", "pack", "a.json", "a.json");
  assert.equal(dup.exitCode, 2);
  assert.equal(dup.body.code, "duplicate_decision_id");

  const tampered = JSON.parse(EXPORT);
  tampered.blind.reference_close = 1;
  const io2 = memIo({ "a.json": EXPORT, "bad.json": JSON.stringify(tampered) });
  const bad = run(io2, "scenario", "pack", "a.json", "bad.json");
  assert.equal(bad.exitCode, 2);
  assert.equal(bad.body.code, "invalid_export");
  assert.equal(bad.body.file, "bad.json", "failing file named, no partial ok");

  assert.equal(run(io, "scenario", "pack", "a.json", "--api").body.code, "usage");
  assert.equal(run(io, "scenario", "pack", "nope.json").body.code, "not_found");
});

test("teaching validate prints identity only, refuses a public artifact", () => {
  const io = memIo({ "lesson.json": JSON.stringify(ROOM_BLOCK_GALLERY) });
  const v = run(io, "teaching", "validate", "lesson.json");
  assert.equal(v.exitCode, 0);
  assert.equal(v.body.id, "mogmine-room-block-gallery-v1");
  assert.equal(v.body.visibility, "private");
  assert.equal(v.body.blockCount, ROOM_BLOCK_GALLERY.blocks.length);
  assert.ok(v.body.blockTypes.includes("annotated-figure"));
  assert.ok(!JSON.stringify(v.body).includes("hindsight"),
    "artifact body text never prints on validate");

  const pub = JSON.parse(JSON.stringify(ROOM_BLOCK_GALLERY));
  pub.visibility = "public";
  const io2 = memIo({ "pub.json": JSON.stringify(pub), "junk.json": "{" });
  const bad = run(io2, "teaching", "validate", "pub.json");
  assert.equal(bad.exitCode, 2);
  assert.equal(bad.body.code, "invalid_teaching_artifact");
  assert.equal(bad.body.file, "pub.json");
  assert.ok(bad.body.errors.length > 0, "path errors named for self-correction");
  assert.equal(run(io2, "teaching", "validate", "junk.json").body.code, "bad_json");
  assert.equal(run(io2, "teaching", "validate", "nope.json").body.code, "not_found");
  assert.equal(run(io2, "teaching", "validate").body.code, "usage");
  assert.equal(run(io2, "teaching", "validate", "pub.json", "extra").body.code, "usage");
});

test("teaching gallery is the validated specimen covering every block type", async () => {
  const io = memIo();
  const g = run(io, "teaching", "gallery");
  assert.equal(g.exitCode, 0);
  assert.equal(g.body.artifact.id, "mogmine-room-block-gallery-v1");
  assert.deepEqual(g.body.missingBlockTypes, []);
  assert.equal(g.body.blockTypes.length, 14, "every docs/41 block type present");
  assert.equal(run(io, "teaching", "gallery", "extra.json").body.code, "usage");
  assert.equal(run(io, "teaching", "bogus").body.code, "usage");

  // No teaching endpoint exists, so API mode refuses rather than guessing.
  const api = fakeApi(() => ({ status: 200, body: { ok: true, data: {} } }));
  const r = await runApi(api, "teaching", "validate", "lesson.json",
    "--api", "https://mogmine.test");
  assert.equal(r.body.code, "usage");
  assert.equal(api.calls.length, 0, "no request sent");
});

test("review appends after reveal gate, second review corrects first, empty refused", async () => {
  const io = memIo({ "exp.json": EXPORT });
  const early = run(io, "scenario", "review", "exp.json", "chain.json",
    "--request-id", "rev-0", "--verdict", "cant-tell");
  assert.equal(early.exitCode, 3, "no durable response, no review");
  assert.equal(early.body.code, "answer_required");
  run(io, "scenario", "answer", "exp.json", "chain.json",
    "--action", "no-trade", "--request-id", "req-1");
  const empty = run(io, "scenario", "review", "exp.json", "chain.json",
    "--request-id", "rev-x");
  assert.equal(empty.exitCode, 2);
  assert.equal(empty.body.code, "bad_review");
  const r1 = run(io, "scenario", "review", "exp.json", "chain.json",
    "--request-id", "rev-1", "--verdict", "take-again", "--note", "dip held");
  assert.equal(r1.exitCode, 0);
  assert.equal(r1.body.revision, 2);
  assert.equal(r1.body.responseRevision, 1);
  assert.equal(r1.body.correctsRevision, null);
  const retry = run(io, "scenario", "review", "exp.json", "chain.json",
    "--request-id", "rev-1", "--verdict", "take-again", "--note", "dip held");
  assert.equal(retry.body.replayed, true);
  const r2 = run(io, "scenario", "review", "exp.json", "chain.json",
    "--request-id", "rev-2", "--verdict", "cant-tell");
  assert.equal(r2.body.correctsRevision, 2, "correction travels, original stays");
  const chain = JSON.parse(io.files["chain.json"]);
  assert.equal(chain[1].kind, "review");
  assert.equal(chain[1].payload.reveal_sha256, r1.body.revealSha256);
  assert.equal(chain[2].payload.corrects_revision, 2);

  // API mode posts the same fields; empty review fails before any request.
  const api = fakeApi(() => ({
    status: 200,
    body: { ok: true, data: { scenarioId: "scn-1", revision: 3, replayed: false } },
  }));
  const pin = "b".repeat(64);
  const posted = await runApi(api, "scenario", "review", "--api", "https://mogmine.test",
    "--scenario", "scn-1", "--request-id", "rev-9", "--expected-revision", "2",
    "--response-revision", "1", "--reveal-sha256", pin, "--verdict", "pass-next-time");
  assert.equal(posted.exitCode, 0);
  assert.equal(api.calls[0].url, "https://mogmine.test/api/v1/scenario/scn-1/review");
  assert.deepEqual(api.calls[0].body, {
    requestId: "rev-9", expectedRevision: 2, responseRevision: 1,
    revealSha256: pin, verdict: "pass-next-time",
  });
  const refused = await runApi(api, "scenario", "review", "--api", "https://mogmine.test",
    "--scenario", "scn-1", "--request-id", "rev-10", "--expected-revision", "3",
    "--response-revision", "1", "--reveal-sha256", pin);
  assert.equal(refused.body.code, "bad_review");
  assert.equal(api.calls.length, 1, "no request sent for an empty review");
});

test("record folds call, correction, review locally and over the API; no outcome bytes", async () => {
  const io = memIo({ "exp.json": EXPORT });
  const empty = run(io, "scenario", "record", "exp.json", "chain.json");
  assert.equal(empty.exitCode, 0);
  assert.deepEqual(empty.body.record.entries, []);
  assert.equal(empty.body.record.latestCall, null);
  run(io, "scenario", "answer", "exp.json", "chain.json",
    "--action", "long", "--request-id", "req-1", "--note", "dip into shelf",
    "--entry", "6800", "--stop", "6785", "--target", "6820");
  run(io, "scenario", "answer", "exp.json", "chain.json",
    "--action", "wait", "--request-id", "req-2", "--note", "too extended after all");
  run(io, "scenario", "review", "exp.json", "chain.json",
    "--request-id", "rev-1", "--verdict", "pass-next-time", "--note", "chased it");
  const rec = run(io, "scenario", "record", "exp.json", "chain.json");
  assert.equal(rec.exitCode, 0);
  assert.equal(rec.body.currentRevision, 3);
  assert.deepEqual(rec.body.record.entries.map((e: any) => e.headline),
    ["Long", "Correction — wait", "Review — pass next time"]);
  assert.equal(rec.body.record.latestCall, "wait");
  assert.equal(rec.body.record.latestVerdict, "pass-next-time");
  assert.ok(rec.body.record.entries[0].lines[0].includes("entry 6800.00"));
  assert.ok(!JSON.stringify(rec.body).includes("traded_target"), "seal stays shut");

  const api = fakeApi(() => ({
    status: 200,
    body: { ok: true, data: { scenarioId: "scn-1", currentRevision: 3, record: rec.body.record } },
  }));
  const got = await runApi(api, "scenario", "record", "--api", "https://mogmine.test",
    "--scenario", "scn-1");
  assert.equal(got.exitCode, 0);
  assert.equal(api.calls[0].method, "GET");
  assert.equal(api.calls[0].url, "https://mogmine.test/api/v1/scenario/scn-1/record");
  assert.equal(got.body.record.latestCall, "wait");

  // A record smuggling outcome bytes is refused, never printed.
  const leaky = fakeApi(() => ({
    status: 200,
    body: { ok: true, data: { scenarioId: "scn-1", record: { entries: [] }, reveal: { outcome: "x" } } },
  }));
  const refused = await runApi(leaky, "scenario", "record", "--api", "https://mogmine.test",
    "--scenario", "scn-1");
  assert.equal(refused.exitCode, 2);
  assert.equal(refused.body.code, "bad_record");
});

test("note appends an attributed research idea after the gate; same author corrects, record shows it", async () => {
  const io = memIo({ "exp.json": EXPORT });
  const early = run(io, "scenario", "note", "exp.json", "chain.json",
    "--request-id", "note-0", "--author", "Tappy", "--note", "try the band stop");
  assert.equal(early.exitCode, 3, "no durable response, no research idea");
  assert.equal(early.body.code, "answer_required");
  run(io, "scenario", "answer", "exp.json", "chain.json",
    "--action", "long", "--request-id", "req-1", "--note", "dip into shelf");
  const anon = run(io, "scenario", "note", "exp.json", "chain.json",
    "--request-id", "note-x", "--note", "unattributed");
  assert.equal(anon.exitCode, 2);
  assert.equal(anon.body.code, "bad_note");
  const n1 = run(io, "scenario", "note", "exp.json", "chain.json",
    "--request-id", "note-1", "--author", "Tappy", "--note", "try the band stop");
  assert.equal(n1.exitCode, 0);
  assert.equal(n1.body.revision, 2);
  assert.equal(n1.body.author, "Tappy");
  assert.equal(n1.body.correctsRevision, null);
  const retry = run(io, "scenario", "note", "exp.json", "chain.json",
    "--request-id", "note-1", "--author", "Tappy", "--note", "try the band stop");
  assert.equal(retry.body.replayed, true);
  const n2 = run(io, "scenario", "note", "exp.json", "chain.json",
    "--request-id", "note-2", "--author", "Tappy", "--note", "band stop too tight; structure instead");
  assert.equal(n2.body.correctsRevision, 2, "same author corrects, original stays");
  const other = run(io, "scenario", "note", "exp.json", "chain.json",
    "--request-id", "note-3", "--author", "Astra", "--note", "check the 15m shelf first");
  assert.equal(other.body.correctsRevision, null, "another author stands alone");
  const chain = JSON.parse(io.files["chain.json"]);
  assert.equal(chain[1].kind, "note");
  assert.equal(chain[1].payload.author, "Tappy");
  assert.equal(chain[1].payload.response_revision, 1);
  const rec = run(io, "scenario", "record", "exp.json", "chain.json");
  assert.deepEqual(rec.body.record.entries.map((e: any) => e.headline),
    ["Long", "Research idea — Tappy", "Research idea — Tappy", "Research idea — Astra"]);
  assert.equal(rec.body.record.latestCall, "long");

  // API mode posts the same fields; an unattributed note fails pre-request.
  const api = fakeApi(() => ({
    status: 200,
    body: { ok: true, data: { scenarioId: "scn-1", revision: 4, replayed: false } },
  }));
  const pin = "b".repeat(64);
  const posted = await runApi(api, "scenario", "note", "--api", "https://mogmine.test",
    "--scenario", "scn-1", "--request-id", "note-9", "--expected-revision", "3",
    "--response-revision", "1", "--reveal-sha256", pin,
    "--author", "Tappy", "--note", "try the band stop");
  assert.equal(posted.exitCode, 0);
  assert.equal(api.calls[0].url, "https://mogmine.test/api/v1/scenario/scn-1/note");
  assert.deepEqual(api.calls[0].body, {
    requestId: "note-9", expectedRevision: 3, responseRevision: 1,
    revealSha256: pin, author: "Tappy", note: "try the band stop",
  });
  const refused = await runApi(api, "scenario", "note", "--api", "https://mogmine.test",
    "--scenario", "scn-1", "--request-id", "note-10", "--expected-revision", "4",
    "--response-revision", "1", "--reveal-sha256", pin, "--note", "unattributed");
  assert.equal(refused.body.code, "bad_note");
  assert.equal(api.calls.length, 1, "no request sent for an unattributed note");
});
