import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  buildResearchRunPlan, computeDefaultHoldoutSplit, freezeRecipeForValidation, recordInspectedDiscovery, setHoldoutMode,
} from "../strategy-lab/holdout.ts";
import {
  attachProjectHoldout, attachProjectRecipes, attachProjectRun, createResearchProject, fromLabProjectRow,
  LAB_PROJECTS_TABLE, projectHoldout, researchProjectResume, sanitizeResearchProject, toLabProjectRow,
} from "../strategy-lab/projects.ts";
import {
  labProjectsStorageKey, parseResearchProjects, resolveResearchProject, saveResearchProjectAction,
} from "../strategy-lab/projects-store.ts";

const OWNER = "demo-owner";
const AUTH_USER = "5df29ec7-9be1-4020-a506-270bf018b502";
const NOW = "2026-11-29T16:45:00.000Z";
const SESSIONS = ["2026-11-23", "2026-11-24", "2026-11-25"];
const split = computeDefaultHoldoutSplit(SESSIONS);

function project(id = "morning-study") {
  const value = createResearchProject({
    name: "  Morning study  ", playbook_id: "opening-drive", playbook_version: 3,
    r_size_cents: 30_000, r_basis_account_id: "risk-reference", hypothesis: "Later entries hold better.",
  }, id, OWNER, NOW, split);
  assert.ok(value);
  return value;
}

function memoryStorage() {
  const rows = new Map<string, string>();
  return {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => { rows.set(key, value); },
  };
}

test("constructs canonical projects and sanitizes only project data", () => {
  const created = project();
  assert.equal(created.name, "Morning study");
  assert.equal(created.r_size_cents, 30_000);
  assert.equal(created.playbook_version, 3);
  assert.equal(created.status, "exploring");
  assert.deepEqual(projectHoldout(created), split);
  const parsed = sanitizeResearchProject({
    ...created,
    recipe_ids: ["recipe", " recipe ", false],
    discovery_dates: [...SESSIONS.slice(0, 2).reverse(), "2026-02-30", "2026-11-23"],
    resume: { recipeId: "recipe", runId: "foreign", tab: "unknown" },
    trades: [{ id: "a-journal-trade" }],
    accountTotals: { dollars: 99 },
  });
  assert.ok(parsed);
  assert.deepEqual(parsed.recipe_ids, ["recipe"]);
  assert.deepEqual(parsed.discovery_dates, SESSIONS.slice(0, 2));
  assert.deepEqual(parsed.resume, { recipeId: "recipe", runId: null, tab: "mark" });
  assert.equal("trades" in parsed, false);
  assert.equal("accountTotals" in parsed, false);
  assert.equal(sanitizeResearchProject({ ...created, r_size_cents: 0 }), null);
  assert.equal(sanitizeResearchProject({ ...created, status: "active" }), null);
});

test("holdout and run attachments survive reload and preserve inspected sessions", () => {
  const created = attachProjectRecipes(project(), ["recipe", "recipe"]);
  const locked = setHoldoutMode(freezeRecipeForValidation(split, "fingerprint"), "validation");
  const frozen = attachProjectHoldout(created, locked);
  assert.equal(frozen.status, "frozen");
  assert.equal(buildResearchRunPlan(projectHoldout(frozen), "fingerprint").mode, "validation");
  const inspected = attachProjectHoldout(frozen, recordInspectedDiscovery(locked, locked.validationSessions));
  const saved = {
    ...attachProjectRun(attachProjectRun(inspected, { id: "r1", recipeId: "recipe" }), { id: "r1", recipeId: "recipe" }),
    updated_at: NOW,
  };
  saved.resume.tab = "runs";
  const reloaded = parseResearchProjects(JSON.stringify({ selectedProjectId: saved.id, projects: [saved] }), OWNER);
  assert.ok(reloaded.ok);
  const resumed = resolveResearchProject(reloaded.value);
  assert.ok(resumed);
  assert.deepEqual(resumed.pinned_run_ids, ["r1"]);
  assert.deepEqual(researchProjectResume(resumed), { projectId: saved.id, recipeId: "recipe", runId: "r1", tab: "runs" });
  assert.equal(buildResearchRunPlan(projectHoldout(resumed), "fingerprint").mode, "discovery");
  assert.deepEqual(projectHoldout(attachProjectHoldout(resumed, locked)).inspectedDiscoverySessions, locked.validationSessions);
});

test("maps only the writable columns of the frozen Lab SQL table with matching owner and ID", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261130051555_mogmine_practice_and_lab_containers.sql", import.meta.url), "utf8");
  const table = sql.slice(sql.indexOf(`create table public.${LAB_PROJECTS_TABLE} (`)).split("\n);")[0];
  assert.match(table, /primary key \(user_id, id\)/);
  assert.match(table, /status text not null generated always as \(record->>'status'\)/);
  const local = project();
  const row = toLabProjectRow(local, AUTH_USER, OWNER);
  assert.ok(row);
  assert.deepEqual(Object.keys(row), ["user_id", "id", "record"]);
  assert.deepEqual(fromLabProjectRow({ ...row, updated_at: "different-row-clock" }, AUTH_USER), {
    ...local, user_id: AUTH_USER,
  });
  assert.equal(toLabProjectRow(local, AUTH_USER), null);
  assert.equal(toLabProjectRow(local, OWNER), null);
  assert.equal(fromLabProjectRow({ ...row, id: "different" }, AUTH_USER), null);
  assert.equal(fromLabProjectRow(row, OWNER), null);
  assert.equal(fromLabProjectRow({ ...row, record: { ...row.record, user_id: OWNER } }, AUTH_USER), null);
});

test("creates, reselects, updates, and archives projects without falling back to a different one", () => {
  const storage = memoryStorage();
  const save = (action: Parameters<typeof saveResearchProjectAction>[2]) => saveResearchProjectAction(storage, OWNER, action, NOW);
  assert.ok(save({ type: "create", project: project("first") }).ok);
  assert.ok(save({ type: "create", project: project("second") }).ok);
  assert.ok(save({ type: "select", id: "first" }).ok);
  const changed = save({ type: "update", id: "second", update: (value) => attachProjectRecipes(value, ["recipe"]) });
  assert.ok(changed.ok);
  assert.equal(resolveResearchProject(changed.value)?.id, "first");
  const archived = save({ type: "archive", id: "first" });
  assert.ok(archived.ok);
  assert.equal(resolveResearchProject(archived.value), null);
  assert.equal(archived.value.projects.find((value) => value.id === "first")?.status, "archived");
  assert.equal(save({ type: "select", id: "first" }).ok, false);
  assert.equal(save({ type: "select", id: "missing" }).ok, false);
  assert.ok(save({ type: "select", id: "second" }).ok);
  const raw = storage.getItem(labProjectsStorageKey(OWNER));
  const restored = parseResearchProjects(raw, OWNER);
  assert.ok(restored.ok);
  assert.equal(JSON.stringify(restored.value), raw);
  assert.deepEqual(resolveResearchProject(restored.value)?.recipe_ids, ["recipe"]);
  assert.equal(parseResearchProjects(raw, AUTH_USER).ok, false);
});

test("reports corrupt, unavailable, and unwritable storage without replacing saved projects", () => {
  const storage = memoryStorage();
  const key = labProjectsStorageKey(OWNER);
  const action = { type: "create", project: project() } as const;
  storage.setItem(key, "{corrupt");
  assert.equal(saveResearchProjectAction(storage, OWNER, action, NOW).ok, false);
  assert.equal(storage.getItem(key), "{corrupt");
  assert.equal(saveResearchProjectAction({ ...storage, getItem() { throw Error("denied"); } }, OWNER, action, NOW).ok, false);
  storage.setItem(key, JSON.stringify({ selectedProjectId: null, projects: [] }));
  const before = storage.getItem(key);
  const denied = saveResearchProjectAction({ ...storage, setItem() { throw Error("quota"); } }, OWNER, action, NOW);
  assert.equal(denied.ok, false);
  assert.equal(storage.getItem(key), before);
});
