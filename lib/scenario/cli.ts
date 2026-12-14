// docs/44: the `mog` CLI, local-file mode. One command surface whether the
// bytes underneath are local files (this module) or the MogMine API (later,
// same commands, same typed JSON). Pure core: file IO is injected, so tests
// need no disk and the wrapper in scripts/mog.mts stays a few lines.
//
// Invariants carried from docs/39/43, enforced here exactly as server-side:
//   - `show` prints the blind card only; reveal bytes never leave the file.
//   - `answer` appends a hash-chained revision; a correction is a NEW
//     revision, never an edit, so the correction travels with the record.
//   - `reveal` refuses until a durable response revision exists, and the
//     chain must verify (pins + links) before the seal opens.
// Exit codes: 0 ok, 2 usage/validation/conflict, 3 answer_required.
import {
  appendRevision, canonicalSha256, cardPayload, findBlindLeak,
  parseScenarioExport, revealGate, verifyChain,
  RESPONSE_ACTIONS, type ScenarioExport, type ScenarioRevision,
} from "./persistence.ts";
import { geometryIssues, geometryReadout, snapToTick } from "../chart-svg/drag-handles.ts";
import { buildReviewPayload, REVIEW_VERDICTS } from "./review-submit.ts";
import { buildNotePayload } from "./note-submit.ts";
import { rowsToRecord } from "./after-page.ts";
import { validateTeachingArtifact } from "../teaching/validate.ts";
import { ROOM_BLOCK_GALLERY } from "../teaching/gallery.ts";
import { TEACHING_BLOCK_TYPES } from "../teaching/schema.ts";

export interface CliIo {
  /** Return file text, or null when the file does not exist. */
  read(path: string): string | null;
  write(path: string, text: string): void;
}

export interface CliResult {
  exitCode: 0 | 2 | 3;
  /** Typed JSON, one object, safe to pipe. Errors are JSON too. */
  stdout: string;
}

const ok = (body: Record<string, unknown>): CliResult =>
  ({ exitCode: 0, stdout: JSON.stringify({ ok: true, ...body }) });
const fail = (exitCode: 2 | 3, code: string, message: string,
  extra: Record<string, unknown> = {}): CliResult =>
  ({ exitCode, stdout: JSON.stringify({ ok: false, code, message, ...extra }) });

export const MOG_USAGE = [
  "mog scenario validate <export.json>",
  "mog scenario pack <export.json> [<export.json> ...]  (validate a pack before import)",
  "mog scenario show <export.json>",
  "mog scenario answer <export.json> <chain.json> --action <long|short|wait|no-trade|discuss>"
    + " --request-id <id> [--expected-revision <n>] [--note <text>]"
    + " [--entry <price> --stop <price> --target <price>] [--tick <size>]",
  "mog scenario reveal <export.json> <chain.json>",
  "mog scenario record <export.json> <chain.json>  (after-page: call, corrections, review)",
  "mog scenario review <export.json> <chain.json> --request-id <id>"
    + " [--expected-revision <n>] [--note <text>] [--verdict <take-again|pass-next-time|cant-tell>]",
  "mog scenario note <export.json> <chain.json> --request-id <id> --author <name> --note <text>"
    + " [--expected-revision <n>]  (agent research idea beside the record, after the reveal gate)", 
  "mog scenario answer --api <base-url> --scenario <id> --action <long|short|wait|no-trade|discuss>"
    + " --request-id <id> --expected-revision <n> [--corrects-revision <n>] [--note <text>]"
    + " [--entry <price> --stop <price> --target <price>] [--tick <size>]  (token: MOG_API_TOKEN env)",
  "mog scenario reveal --api <base-url> --scenario <id>  (token: MOG_API_TOKEN env)",
  "mog scenario review --api <base-url> --scenario <id> --request-id <id> --expected-revision <n>"
    + " --response-revision <n> --reveal-sha256 <pin> [--corrects-revision <n>] [--note <text>]"
    + " [--verdict <take-again|pass-next-time|cant-tell>]  (token: MOG_API_TOKEN env)",
  "mog scenario note --api <base-url> --scenario <id> --request-id <id> --expected-revision <n>"
    + " --response-revision <n> --reveal-sha256 <pin> --author <name> --note <text>"
    + " [--corrects-revision <n>]  (token: MOG_API_TOKEN env)", 
  "mog scenario show --api <base-url> --scenario <id>  (token: MOG_API_TOKEN env, read scope)",
  "mog scenario record --api <base-url> --scenario <id>  (token: MOG_API_TOKEN env, read scope)",
  "mog scenario validate --api <base-url> --scenario <id>  (token: MOG_API_TOKEN env, read scope)",
  "mog scenario import <export.json> --api <base-url> [--scenario <id>]"
    + "  (token: MOG_API_TOKEN env; --scenario defaults to the export decisionId)",
  "mog scenario list --api <base-url> [--limit <1-200>]"
    + "  (token: MOG_API_TOKEN env, read scope; inbox, newest first)",
  "mog teaching validate <artifact.json>  (docs/41 contract, identity only)",
  "mog teaching gallery  (validated room-block specimen, every block type)",
].join("\n");

function loadExport(io: Pick<CliIo, "read">, path: string):
  | { exp: ScenarioExport } | { error: CliResult } {
  const text = io.read(path);
  if (text === null) return { error: fail(2, "not_found", `no such file: ${path}`) };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch {
    return { error: fail(2, "bad_json", `${path}: not valid JSON`) };
  }
  const parsed = parseScenarioExport(raw);
  if (!parsed.ok) {
    return { error: fail(2, "invalid_export", "scenario export failed validation",
      { errors: parsed.errors }) };
  }
  return { exp: parsed.value };
}

function loadChain(io: CliIo, path: string, decisionId: string):
  | { chain: ScenarioRevision[] } | { error: CliResult } {
  const text = io.read(path);
  if (text === null) return { chain: [] };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch {
    return { error: fail(2, "bad_json", `${path}: not valid JSON`) };
  }
  if (!Array.isArray(raw)) {
    return { error: fail(2, "bad_chain", `${path}: chain must be a JSON array of revisions`) };
  }
  const chain = raw as ScenarioRevision[];
  const wrong = chain.find((r) => r.scenarioId !== decisionId);
  if (wrong) {
    return { error: fail(2, "chain_scenario_mismatch",
      `chain holds revisions for ${wrong.scenarioId}, export is ${decisionId}`) };
  }
  const verified = verifyChain(chain);
  if (!verified.ok) {
    return { error: fail(2, "chain_broken", "revision chain does not verify",
      { errors: verified.errors }) };
  }
  return { chain };
}

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

export function runMogCli(argv: string[], io: CliIo): CliResult {
  const [group, command, exportPath, chainPath, ...rest] = argv;
  if (group === "teaching") {
    // docs/41 teaching artifacts, local only: there is no teaching endpoint,
    // so --api teaching stays a usage error in API mode. Validate prints
    // identity and block shape only, never artifact body text (worked
    // answers ride in blocks); gallery is the one deliberate exception --
    // the private specimen is the vocabulary reference an agent copies.
    if (command === "gallery") {
      if (exportPath || chainPath || rest.length) return fail(2, "usage", MOG_USAGE);
      const checked = validateTeachingArtifact(ROOM_BLOCK_GALLERY);
      if (!checked.ok) {
        return fail(2, "gallery_invalid",
          "room block gallery failed its own contract", { errors: checked.errors });
      }
      const blockTypes = [...new Set(checked.artifact.blocks.map((b) => b.type))];
      const missingBlockTypes = TEACHING_BLOCK_TYPES.filter(
        (t) => !blockTypes.includes(t));
      if (missingBlockTypes.length) {
        return fail(2, "gallery_incomplete",
          "room block gallery no longer covers every block type",
          { missingBlockTypes });
      }
      return ok({ artifact: checked.artifact,
        blockCount: checked.artifact.blocks.length, blockTypes,
        missingBlockTypes });
    }
    if (command !== "validate" || !exportPath || chainPath || rest.length
      || exportPath.startsWith("--")) {
      return fail(2, "usage", MOG_USAGE);
    }
    const text = io.read(exportPath);
    if (text === null) return fail(2, "not_found", `no such file: ${exportPath}`);
    let raw: unknown;
    try { raw = JSON.parse(text); } catch {
      return fail(2, "bad_json", `${exportPath}: not valid JSON`);
    }
    const checked = validateTeachingArtifact(raw);
    if (!checked.ok) {
      return fail(2, "invalid_teaching_artifact",
        "teaching artifact failed the docs/41 contract",
        { file: exportPath, errors: checked.errors });
    }
    const a = checked.artifact;
    return ok({ id: a.id, schemaVersion: a.schemaVersion,
      visibility: a.visibility, grade: a.grade,
      blockCount: a.blocks.length,
      blockTypes: [...new Set(a.blocks.map((b) => b.type))].sort() });
  }
  if (group !== "scenario" || !command || !exportPath) {
    return fail(2, "usage", MOG_USAGE);
  }
  if (command === "pack") {
    // A pack is validated whole before any import: every export must pass
    // its pins/leak scan and no decisionId may repeat (import is create-only,
    // so a duplicate would conflict mid-pack). Identity and pins only —
    // reveal content never prints, exactly like validate. Local only;
    // there is no pack endpoint, so --api pack stays a usage error.
    const paths = [exportPath, chainPath, ...rest]
      .filter((x): x is string => x !== undefined);
    if (paths.some((x) => x.startsWith("--"))) return fail(2, "usage", MOG_USAGE);
    const seen = new Map<string, string>();
    const items: Record<string, unknown>[] = [];
    for (const path of paths) {
      const one = loadExport(io, path);
      if ("error" in one) {
        const body = JSON.parse(one.error.stdout) as Record<string, unknown>;
        return { exitCode: one.error.exitCode,
          stdout: JSON.stringify({ ...body, file: path }) };
      }
      const first = seen.get(one.exp.decisionId);
      if (first !== undefined) {
        return fail(2, "duplicate_decision_id",
          `decisionId ${one.exp.decisionId} appears in both ${first} and ${path}`,
          { decisionId: one.exp.decisionId, files: [first, path] });
      }
      seen.set(one.exp.decisionId, path);
      items.push({ file: path, decisionId: one.exp.decisionId,
        policyVersion: one.exp.policyVersion,
        blindSha256: one.exp.blindSha256, revealSha256: one.exp.revealSha256 });
    }
    return ok({ count: items.length,
      policies: [...new Set(items.map((i) => i.policyVersion))].sort(), items });
  }
  const loaded = loadExport(io, exportPath);
  if ("error" in loaded) return loaded.error;
  const exp = loaded.exp;

  if (command === "validate") {
    // Pins and identity only; the sealed reveal is never printed here.
    return ok({
      decisionId: exp.decisionId, policyVersion: exp.policyVersion,
      blindSha256: exp.blindSha256, revealSha256: exp.revealSha256,
    });
  }
  if (command === "show") {
    return ok({ card: cardPayload(exp.decisionId, exp) });
  }
  if (command !== "answer" && command !== "reveal" && command !== "review" && command !== "note" && command !== "record") {
    return fail(2, "usage", MOG_USAGE);
  }
  if (!chainPath) return fail(2, "usage", MOG_USAGE);
  const loadedChain = loadChain(io, chainPath, exp.decisionId);
  if ("error" in loadedChain) return loadedChain.error;
  const chain = loadedChain.chain;

  if (command === "reveal") {
    const gate = revealGate(chain);
    if (!gate.allowed) return fail(3, gate.code, gate.message);
    return ok({
      decisionId: exp.decisionId, policyVersion: exp.policyVersion,
      responseRevision: gate.responseRevision,
      reveal: exp.reveal, revealSha256: exp.revealSha256,
    });
  }

  if (command === "record") {
    // After-page read-back, local chain: same fold the card and the API
    // serve (after-page.ts). The chain verified above; his words only,
    // reveal bytes never print. An unanswered chain is an empty record.
    // The export carries the true seal pin, so the local fold verifies
    // review/research pins against the actual recorded reveal, not just
    // their format or mutual consistency.
    const record = rowsToRecord(chain.map((r) => ({
      revision: r.revision, kind: r.kind, payload: r.payload, created_at: null,
    })), exp.revealSha256);
    if (!record) {
      return fail(2, "record_invalid",
        "revision chain payloads do not fold into a record; not printed");
    }
    return ok({
      decisionId: exp.decisionId, currentRevision: chain.length, record,
    });
  }

  if (command === "review") {
    // Learning half, same payload the route form stores (review-submit.ts):
    // pinned to the answer that opened the gate and the sealed pin in the
    // export. No durable response, no review -- the lesson is drawn from an
    // opened seal, so the gate is the same one reveal uses. A second review
    // corrects the first; the original stays in the chain.
    const gate = revealGate(chain);
    if (!gate.allowed) return fail(3, gate.code, gate.message);
    const requestId = flag(rest, "--request-id");
    if (!requestId) return fail(2, "missing_request_id", "--request-id is required (idempotency)");
    const expectedRaw = flag(rest, "--expected-revision");
    const expectedRevision = expectedRaw === undefined ? chain.length : Number(expectedRaw);
    if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
      return fail(2, "bad_expected_revision", "--expected-revision must be a non-negative integer");
    }
    const note = flag(rest, "--note");
    const verdict = flag(rest, "--verdict");
    if (verdict !== undefined && !(REVIEW_VERDICTS as readonly string[]).includes(verdict)) {
      return fail(2, "bad_verdict", `--verdict must be one of ${REVIEW_VERDICTS.join("/")}`);
    }
    // Retry rebuilds the landed payload exactly, or idempotency reads reuse.
    const landed = chain.find((r) => r.requestId === requestId);
    const sameContent = landed && landed.kind === "review"
      && (landed.payload.note ?? undefined) === note
      && (landed.payload.verdict ?? undefined) === verdict
      && landed.payload.response_revision === gate.responseRevision
      && landed.payload.reveal_sha256 === exp.revealSha256;
    let payload: Record<string, unknown>;
    if (sameContent) {
      payload = landed.payload;
    } else {
      const lastReview = [...chain].reverse().find((r) => r.kind === "review");
      const built = buildReviewPayload({
        note, verdict: verdict as never,
        responseRevision: gate.responseRevision, revealSha256: exp.revealSha256,
        correctsRevision: lastReview?.revision,
      });
      if (!built.ok) return fail(2, "bad_review", built.error);
      payload = built.payload;
    }
    const appended = appendRevision(chain, {
      scenarioId: exp.decisionId, expectedRevision, requestId, kind: "review", payload,
    });
    if (!appended.ok) {
      return fail(2, appended.code, appended.message,
        { currentRevision: appended.currentRevision });
    }
    if (!appended.replayed) {
      io.write(chainPath, `${JSON.stringify(appended.chain, null, 2)}\n`);
    }
    return ok({
      decisionId: exp.decisionId, revision: appended.revision.revision,
      replayed: appended.replayed, payloadSha256: appended.revision.payloadSha256,
      responseRevision: gate.responseRevision, revealSha256: exp.revealSha256,
      correctsRevision: payload.corrects_revision ?? null,
    });
  }

  if (command === "note") {
    // Agent research idea beside the record, same payload the API stores
    // (note-submit.ts): attributed, pinned to the gate answer and the
    // sealed pin. No durable response, no note -- an idea drawn from the
    // outcome must never precede the answer that opens the seal. A second
    // note by the same author corrects the first; another author's note
    // stands as its own entry.
    const gate = revealGate(chain);
    if (!gate.allowed) return fail(3, gate.code, gate.message);
    const requestId = flag(rest, "--request-id");
    if (!requestId) return fail(2, "missing_request_id", "--request-id is required (idempotency)");
    const expectedRaw = flag(rest, "--expected-revision");
    const expectedRevision = expectedRaw === undefined ? chain.length : Number(expectedRaw);
    if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
      return fail(2, "bad_expected_revision", "--expected-revision must be a non-negative integer");
    }
    const author = flag(rest, "--author");
    const note = flag(rest, "--note");
    const landed = chain.find((r) => r.requestId === requestId);
    const sameContent = landed && landed.kind === "note"
      && landed.payload.author === author?.trim()
      && landed.payload.note === note
      && landed.payload.response_revision === gate.responseRevision
      && landed.payload.reveal_sha256 === exp.revealSha256;
    let payload: Record<string, unknown>;
    if (sameContent) {
      payload = landed.payload;
    } else {
      const lastOwn = [...chain].reverse().find((r) => r.kind === "note"
        && r.payload.author === author?.trim());
      const built = buildNotePayload({
        author, note,
        responseRevision: gate.responseRevision, revealSha256: exp.revealSha256,
        correctsRevision: lastOwn?.revision,
      });
      if (!built.ok) return fail(2, "bad_note", built.error);
      payload = built.payload;
    }
    const appended = appendRevision(chain, {
      scenarioId: exp.decisionId, expectedRevision, requestId, kind: "note", payload,
    });
    if (!appended.ok) {
      return fail(2, appended.code, appended.message,
        { currentRevision: appended.currentRevision });
    }
    if (!appended.replayed) {
      io.write(chainPath, `${JSON.stringify(appended.chain, null, 2)}\n`);
    }
    return ok({
      decisionId: exp.decisionId, revision: appended.revision.revision,
      replayed: appended.replayed, payloadSha256: appended.revision.payloadSha256,
      author: payload.author,
      responseRevision: gate.responseRevision, revealSha256: exp.revealSha256,
      correctsRevision: payload.corrects_revision ?? null,
    });
  }

  // answer: append-only. A correction is another answer revision naming the
  // revision it corrects; the original stays in the chain untouched.
  const action = flag(rest, "--action");
  const requestId = flag(rest, "--request-id");
  if (!action || !(RESPONSE_ACTIONS as readonly string[]).includes(action)) {
    return fail(2, "bad_action", `--action must be one of ${RESPONSE_ACTIONS.join("/")}`);
  }
  if (!requestId) return fail(2, "missing_request_id", "--request-id is required (idempotency)");
  const expectedRaw = flag(rest, "--expected-revision");
  const expectedRevision = expectedRaw === undefined ? chain.length : Number(expectedRaw);
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
    return fail(2, "bad_expected_revision", "--expected-revision must be a non-negative integer");
  }
  const note = flag(rest, "--note");
  // Response geometry (docs/42 drag-handles contract): entry/stop/target are
  // all-or-none, long/short only (wait/no-trade/discuss carry no handles),
  // tick-snapped, and crossing geometry is refused with its issues named —
  // never clamped or swapped. The numbers the trader drew are what travels.
  const tickRaw = flag(rest, "--tick");
  const tick = tickRaw === undefined ? 0.25 : Number(tickRaw);
  if (!Number.isFinite(tick) || tick <= 0) {
    return fail(2, "bad_tick", "--tick must be a positive number");
  }
  const geoRaw = ["--entry", "--stop", "--target"].map((f) => flag(rest, f));
  let geometry: { entry: number; stop: number; target: number; tick: number } | undefined;
  if (geoRaw.some((v) => v !== undefined)) {
    if (action !== "long" && action !== "short") {
      return fail(2, "bad_geometry", `--action ${action} carries no entry/stop/target`);
    }
    if (geoRaw.some((v) => v === undefined)) {
      return fail(2, "bad_geometry", "--entry, --stop and --target are all-or-none");
    }
    const [entry, stop, target] = geoRaw.map(Number);
    if (![entry, stop, target].every((v) => Number.isFinite(v) && v > 0)) {
      return fail(2, "bad_geometry", "entry, stop and target must be positive prices");
    }
    const offTick = (["entry", "stop", "target"] as const)
      .filter((k, i) => snapToTick([entry, stop, target][i], tick) !== [entry, stop, target][i]);
    if (offTick.length) {
      return fail(2, "bad_geometry", `${offTick.join("/")} off the ${tick} tick grid`,
        { issues: offTick.map((k) => `${k}_off_tick`) });
    }
    const issues = geometryIssues({ side: action, entry, stop, target });
    if (issues.length) {
      return fail(2, "bad_geometry",
        `stop must be ${action === "long" ? "below" : "above"} entry and target `
        + `${action === "long" ? "above" : "below"} it`, { issues });
    }
    geometry = { entry, stop, target, tick };
  }
  // A retry of a landed request must rebuild the identical payload or the
  // idempotency check reads it as reuse; the landed payload is the truth.
  const landed = chain.find((r) => r.requestId === requestId);
  const sameContent = landed && landed.payload.action === action
    && (landed.payload.note ?? undefined) === note
    && JSON.stringify(landed.payload.geometry ?? null) === JSON.stringify(geometry ?? null);
  const prior = sameContent ? landed : undefined;
  const payload: Record<string, unknown> = prior ? prior.payload : { action };
  if (!prior) {
    if (note !== undefined) payload.note = note;
    if (geometry) payload.geometry = geometry;
    const lastResponse = [...chain].reverse().find((r) => r.kind === "response");
    if (lastResponse) payload.corrects_revision = lastResponse.revision;
  }
  const appended = appendRevision(chain, {
    scenarioId: exp.decisionId, expectedRevision, requestId, kind: "response", payload,
  });
  if (!appended.ok) {
    return fail(2, appended.code, appended.message,
      { currentRevision: appended.currentRevision });
  }
  if (!appended.replayed) {
    io.write(chainPath, `${JSON.stringify(appended.chain, null, 2)}\n`);
  }
  const landedGeometry = payload.geometry as
    { entry: number; stop: number; target: number; tick: number } | undefined;
  return ok({
    decisionId: exp.decisionId, revision: appended.revision.revision,
    replayed: appended.replayed, payloadSha256: appended.revision.payloadSha256,
    correctsRevision: payload.corrects_revision ?? null,
    ...(landedGeometry ? {
      geometry: landedGeometry,
      readout: geometryReadout(
        { side: action as "long" | "short", ...landedGeometry }, landedGeometry.tick),
    } : {}),
  });
}

// ---- API mode (docs/44): same commands, MogMine API underneath ----------
// validate/show/import/answer/reveal/review/note/list/record all have endpoints now. The agent key
// comes from the environment (MOG_API_TOKEN, wired in scripts/mog.mts),
// never argv: read scope for validate/show/list/record, write for import/answer/reveal/review/note.
// There is no local chain to default from, so answer requires
// --expected-revision and a correction names --corrects-revision explicitly;
// both still travel in the payload. Local validation mirrors the server, so
// a bad answer or a tampered export fails before any request is sent, and a
// blind card coming back is re-pinned and leak-scanned before it prints.
// Server errors keep their specific code (error.reason); answer_required
// keeps exit 3, everything else exit 2.

export interface CliApiIo {
  token: string | null;
  /** Return file text, or null when the file does not exist (import). */
  read(path: string): string | null;
  /** GET, return status + parsed body. Throws on transport failure. */
  get(url: string, token: string): Promise<{ status: number; body: unknown }>;
  /** POST JSON, return status + parsed body. Throws on transport failure. */
  post(url: string, body: unknown, token: string): Promise<{ status: number; body: unknown }>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The blind card a GET returned, verified locally before anything prints. */
function verifiedCard(data: Record<string, unknown>):
  | { card: Record<string, unknown> } | { error: CliResult } {
  const card = data.card;
  if (!isRecord(card) || !isRecord(card.blind) || typeof card.blindSha256 !== "string") {
    return { error: fail(2, "bad_card", "API returned no blind card") };
  }
  if (canonicalSha256(card.blind) !== card.blindSha256) {
    return { error: fail(2, "blind_sha_mismatch",
      "blind record from the API failed its SHA pin; not printed") };
  }
  const leak = findBlindLeak(card.blind);
  if (leak) {
    return { error: fail(2, "blind_leak",
      `blind record from the API leaked ${leak}; not printed`) };
  }
  return { card };
}

export async function runMogCliApi(argv: string[], io: CliApiIo): Promise<CliResult> {
  const [group, command, ...rest] = argv;
  const commands = ["validate", "show", "import", "answer", "reveal", "review", "note", "list", "record"];
  if (group !== "scenario" || !command || !commands.includes(command)) {
    return fail(2, "usage", MOG_USAGE);
  }
  // Only import takes a positional (the export file); a file passed to the
  // other commands is local mode, so refuse rather than silently ignore it.
  const positional = rest[0] && !rest[0].startsWith("--") ? rest[0] : undefined;
  if (command === "import" ? !positional : positional !== undefined) {
    return fail(2, "usage", MOG_USAGE);
  }
  const base = flag(rest, "--api");
  if (!base) return fail(2, "usage", MOG_USAGE);
  let url: URL;
  try { url = new URL(base); } catch {
    return fail(2, "bad_api_url", "--api must be an http(s) base URL");
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) {
    return fail(2, "bad_api_url", "--api must be an http(s) base URL without credentials");
  }

  // Import validates the envelope locally first: a tampered export never
  // leaves the machine, and --scenario defaults to its decisionId.
  let envelope: ScenarioExport | undefined;
  if (command === "import") {
    const loaded = loadExport(io, positional as string);
    if ("error" in loaded) return loaded.error;
    envelope = loaded.exp;
  }
  // list is the inbox: no single scenario, an optional page size instead.
  // A --scenario beside it would be silently ignored, so refuse it.
  let limit: number | undefined;
  if (command === "list") {
    if (flag(rest, "--scenario") !== undefined) return fail(2, "usage", MOG_USAGE);
    const limitRaw = flag(rest, "--limit");
    limit = limitRaw === undefined ? undefined : Number(limitRaw);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 200)) {
      return fail(2, "bad_limit", "--limit must be an integer from 1 to 200");
    }
  }
  const scenarioId = flag(rest, "--scenario") ?? envelope?.decisionId;
  if (command !== "list" && !scenarioId) return fail(2, "usage", MOG_USAGE);
  if (!io.token) {
    const scope = command === "validate" || command === "show" || command === "list" || command === "record"
      ? "read" : "write";
    return fail(2, "missing_token",
      `set MOG_API_TOKEN to your MogMine agent key (${scope} scope)`);
  }

  let body: Record<string, unknown> | ScenarioExport | undefined;
  if (command === "import") body = envelope;
  if (command === "answer") {
    const action = flag(rest, "--action");
    const requestId = flag(rest, "--request-id");
    if (!action || !(RESPONSE_ACTIONS as readonly string[]).includes(action)) {
      return fail(2, "bad_action", `--action must be one of ${RESPONSE_ACTIONS.join("/")}`);
    }
    if (!requestId) return fail(2, "missing_request_id", "--request-id is required (idempotency)");
    const expectedRaw = flag(rest, "--expected-revision");
    const expectedRevision = expectedRaw === undefined ? NaN : Number(expectedRaw);
    if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
      return fail(2, "bad_expected_revision",
        "--expected-revision is required in API mode (no local chain to default from)");
    }
    const correctsRaw = flag(rest, "--corrects-revision");
    const correctsRevision = correctsRaw === undefined ? undefined : Number(correctsRaw);
    if (correctsRevision !== undefined
      && (!Number.isInteger(correctsRevision) || correctsRevision < 1)) {
      return fail(2, "bad_corrects_revision", "--corrects-revision must be a positive integer");
    }
    const tickRaw = flag(rest, "--tick");
    const tick = tickRaw === undefined ? 0.25 : Number(tickRaw);
    if (!Number.isFinite(tick) || tick <= 0) {
      return fail(2, "bad_tick", "--tick must be a positive number");
    }
    const geoRaw = ["--entry", "--stop", "--target"].map((f) => flag(rest, f));
    let geometry: { entry: number; stop: number; target: number; tick: number } | undefined;
    if (geoRaw.some((v) => v !== undefined)) {
      if (action !== "long" && action !== "short") {
        return fail(2, "bad_geometry", `--action ${action} carries no entry/stop/target`);
      }
      if (geoRaw.some((v) => v === undefined)) {
        return fail(2, "bad_geometry", "--entry, --stop and --target are all-or-none");
      }
      const [entry, stop, target] = geoRaw.map(Number);
      if (![entry, stop, target].every((v) => Number.isFinite(v) && v > 0)) {
        return fail(2, "bad_geometry", "entry, stop and target must be positive prices");
      }
      const offTick = (["entry", "stop", "target"] as const)
        .filter((k, i) => snapToTick([entry, stop, target][i], tick) !== [entry, stop, target][i]);
      if (offTick.length) {
        return fail(2, "bad_geometry", `${offTick.join("/")} off the ${tick} tick grid`,
          { issues: offTick.map((k) => `${k}_off_tick`) });
      }
      const issues = geometryIssues({ side: action, entry, stop, target });
      if (issues.length) {
        return fail(2, "bad_geometry",
          `stop must be ${action === "long" ? "below" : "above"} entry and target `
          + `${action === "long" ? "above" : "below"} it`, { issues });
      }
      geometry = { entry, stop, target, tick };
    }
    body = { action, requestId, expectedRevision };
    const note = flag(rest, "--note");
    if (note !== undefined) body.note = note;
    if (geometry) body.geometry = geometry;
    if (correctsRevision !== undefined) body.correctsRevision = correctsRevision;
  }

  if (command === "review") {
    // Same flags and payload as local; no local chain/export to pin from, so
    // the gate answer and seal pin the reveal returned are named explicitly.
    const requestId = flag(rest, "--request-id");
    if (!requestId) return fail(2, "missing_request_id", "--request-id is required (idempotency)");
    const expectedRaw = flag(rest, "--expected-revision");
    const expectedRevision = expectedRaw === undefined ? NaN : Number(expectedRaw);
    if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
      return fail(2, "bad_expected_revision",
        "--expected-revision is required in API mode (no local chain to default from)");
    }
    const responseRaw = flag(rest, "--response-revision");
    const responseRevision = responseRaw === undefined ? NaN : Number(responseRaw);
    const revealSha256 = flag(rest, "--reveal-sha256") ?? "";
    const correctsRaw = flag(rest, "--corrects-revision");
    const correctsRevision = correctsRaw === undefined ? undefined : Number(correctsRaw);
    const note = flag(rest, "--note");
    const verdict = flag(rest, "--verdict");
    if (verdict !== undefined && !(REVIEW_VERDICTS as readonly string[]).includes(verdict)) {
      return fail(2, "bad_verdict", `--verdict must be one of ${REVIEW_VERDICTS.join("/")}`);
    }
    const built = buildReviewPayload({
      note, verdict: verdict as never, responseRevision, revealSha256, correctsRevision,
    });
    if (!built.ok) return fail(2, "bad_review", built.error);
    body = { requestId, expectedRevision, responseRevision, revealSha256 };
    if (note !== undefined) body.note = note;
    if (verdict !== undefined) body.verdict = verdict;
    if (correctsRevision !== undefined) body.correctsRevision = correctsRevision;
  }

  if (command === "note") {
    // Same flags and payload as local; the gate answer and seal pin the
    // reveal returned are named explicitly, author always travels.
    const requestId = flag(rest, "--request-id");
    if (!requestId) return fail(2, "missing_request_id", "--request-id is required (idempotency)");
    const expectedRaw = flag(rest, "--expected-revision");
    const expectedRevision = expectedRaw === undefined ? NaN : Number(expectedRaw);
    if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
      return fail(2, "bad_expected_revision",
        "--expected-revision is required in API mode (no local chain to default from)");
    }
    const responseRaw = flag(rest, "--response-revision");
    const responseRevision = responseRaw === undefined ? NaN : Number(responseRaw);
    const revealSha256 = flag(rest, "--reveal-sha256") ?? "";
    const correctsRaw = flag(rest, "--corrects-revision");
    const correctsRevision = correctsRaw === undefined ? undefined : Number(correctsRaw);
    const author = flag(rest, "--author");
    const note = flag(rest, "--note");
    const built = buildNotePayload({ author, note, responseRevision, revealSha256, correctsRevision });
    if (!built.ok) return fail(2, "bad_note", built.error);
    body = { requestId, expectedRevision, responseRevision, revealSha256, author: author?.trim(), note };
    if (correctsRevision !== undefined) body.correctsRevision = correctsRevision;
  }

  const collection = `${base.replace(/\/+$/, "")}/api/v1/scenario`;
  const root = `${collection}/${encodeURIComponent(scenarioId ?? "")}`;
  const endpoint = command === "list"
    ? collection + (limit === undefined ? "" : `?limit=${limit}`)
    : command === "validate" || command === "show" ? root : `${root}/${command}`;
  let res: { status: number; body: unknown };
  try {
    res = command === "validate" || command === "show" || command === "list" || command === "record"
      ? await io.get(endpoint, io.token)
      : await io.post(endpoint, body, io.token);
  } catch {
    // Transport detail stays out of the output; the token never prints.
    return fail(2, "api_unreachable", `could not reach ${url.origin}`);
  }
  if (isRecord(res.body) && res.body.ok === true && isRecord(res.body.data)) {
    const data = res.body.data;
    if (command === "validate" || command === "show") {
      const verified = verifiedCard(data);
      if ("error" in verified) return verified.error;
      if (command === "show") return ok({ mode: "api", ...data });
      // Pins and identity only, same as local validate; no blind content.
      return ok({
        mode: "api", scenarioId,
        decisionId: verified.card.decisionId,
        policyVersion: verified.card.policyVersion,
        blindSha256: verified.card.blindSha256,
        currentRevision: data.currentRevision ?? null,
      });
    }
    if (command === "reveal") {
      // The aftermath is the one payload an agent judges from, so it
      // gets the blind card's treatment: re-pinned locally and checked
      // against the card asked for before anything prints. A reveal
      // that fails its pin, names another scenario, or carries no gate
      // answer refuses whole -- outcome bytes never print unverified.
      const reveal = data.reveal;
      if (!isRecord(reveal)
        || data.scenarioId !== scenarioId
        || typeof data.revealSha256 !== "string"
        || !/^[0-9a-f]{64}$/.test(data.revealSha256)
        || canonicalSha256(reveal) !== data.revealSha256
        || !Number.isInteger(data.responseRevision)
        || (data.responseRevision as number) < 1) {
        return fail(2, "bad_reveal",
          "API reveal failed its pin or gate check; not printed");
      }
    }
    if (command === "record") {
      // His words plus attributed research ideas: a record carrying
      // outcome bytes, or entries that are not response/review/note,
      // means the contract broke; refuse it.
      const record = data.record;
      if (!isRecord(record) || !Array.isArray(record.entries)
        || "reveal" in data || "outcome" in data
        || record.entries.some((e) => !isRecord(e)
          || (e.kind !== "response" && e.kind !== "review" && e.kind !== "note"))) {
        return fail(2, "bad_record", "API record failed its shape check; not printed");
      }
    }
    if (command === "list") {
      // Identity and revision state only: an item carrying a blind body or
      // outcome bytes means the contract broke; refuse rather than print it.
      const items = data.items;
      if (!Array.isArray(items) || typeof data.awaitingJudgment !== "number"
        || items.some((i) => !isRecord(i)
          || "blind" in i || "reveal" in i || "outcome" in i)) {
        return fail(2, "bad_list", "API inbox list failed its shape check; not printed");
      }
    }
    return ok({ mode: "api", ...data });
  }
  const error = isRecord(res.body) && isRecord(res.body.error) ? res.body.error : {};
  const code = typeof error.reason === "string" ? error.reason
    : typeof error.code === "string" ? error.code : "api_error";
  const message = typeof error.message === "string" ? error.message
    : `API returned ${res.status}`;
  return fail(code === "answer_required" ? 3 : 2, code, message, { status: res.status });
}
