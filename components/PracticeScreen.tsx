"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type FormEvent } from "react";
import { PracticeWorkspaceHome } from "./PracticeWorkspaceHome";
import { WriteAccountBanner } from "./WriteAccountBanner";
import { useAccounts } from "@/lib/accounts-store";
import { getPrefs, setPrefs, usePrefs } from "@/lib/prefs";
import { practiceSessionResume, resolvePracticeAccount, type PracticeSession } from "@/lib/practice-sessions";
import {
  createPracticeSession, hydratePracticeSessions, resumePracticeSession, syncPassTradeLink, usePracticeSessionsStore,
} from "@/lib/practice-sessions-store";
import { previousRegularSessionDate, sessionDate } from "@/lib/session";
import { updateTrade, useJournal } from "@/lib/store";
import { currentPlaybookVersion, usePlaybooks } from "@/lib/playbooks-store";
import { fromZonedInput } from "@/lib/time";
import { showToast } from "@/lib/toast";
import { DEFAULT_WORKSPACE_RESUME } from "@/lib/workspace-state";
import { resolvePracticeSetup } from "@/lib/practice-setup";

/** Remember the pass as where Practice resumes (landing reads this, docs/30 §3.3). */
function rememberPass(session: PracticeSession) {
  const resume = getPrefs().workspaceResume ?? DEFAULT_WORKSPACE_RESUME;
  setPrefs({ activeWorkspace: "practice", workspaceResume: { ...resume, lastWorkspace: "practice", practice: practiceSessionResume(session) } });
}

/** Practice workspace home (W10-B5 component, wired by the integrator): campaign, passes, resume and new pass. */
export function PracticeScreen() {
  return <Suspense fallback={<p role="status">Loading Practice…</p>}><PracticeContent /></Suspense>;
}

function PracticeContent() {
  const router = useRouter();
  const params = useSearchParams();
  const prefs = usePrefs();
  const accounts = useAccounts();
  const journal = useJournal();
  const playbooks = usePlaybooks();
  const store = usePracticeSessionsStore();
  const [creating, setCreating] = useState(false);
  useEffect(() => { hydratePracticeSessions(); }, []);
  // Opening Practice is an explicit choice of workspace.
  useEffect(() => { if (prefs.activeWorkspace !== "practice") setPrefs({ activeWorkspace: "practice" }); }, [prefs.activeWorkspace]);

  const scope = { workspace: "practice" as const, writeTargets: prefs.writeAccountByWorkspace, accounts: accounts.accounts };
  const account = resolvePracticeAccount(scope);
  const request = resolvePracticeSetup(params.getAll("setup"), playbooks);
  const setup = request.kind === "ready" ? request.setup : null;
  const closeForm = () => {
    setCreating(false);
    if (request.kind !== "plain") router.replace("/practice");
  };
  const resume = async (id: string) => {
    const session = await resumePracticeSession(scope, id);
    if (!session) { showToast("That session can't be resumed."); return; }
    rememberPass(session);
    showToast(`Resumed ${session.title}. New trades record to this pass.`);
  };

  return (
    <div className="page">
      <div className="page-head"><div><span className="eyebrow">Practice</span><h1>Practice session</h1></div></div>
      <WriteAccountBanner workspace="practice" targetId={prefs.writeAccountByWorkspace?.practice ?? null} account={account} accounts={accounts.accounts} hydrated={accounts.hydrated} />
      {request.kind === "loading" ? <p role="status">Loading setup…</p>
        : request.kind === "unavailable" ? (
          <section className="card card-pad">
            <p role="status">This setup is unavailable. Choose an active playbook to practice.</p>
            <button className="btn-secondary" style={{ minHeight: 44 }} onClick={() => router.replace("/playbooks")}>Open Binder</button>
          </section>
        ) : setup && (!store.saved || !store.hydrated || !accounts.hydrated) ? (
          <p role="status">{store.saved ? "Loading Practice…" : "Practice storage is unavailable. Check device storage and reload."}</p>
        ) : (creating || setup) && account ? (
        <NewPassForm key={JSON.stringify([setup?.id, account.id])} setupName={setup?.name} zone={prefs.timeZone} onCancel={closeForm} onCreate={async (input) => {
          const version = setup ? currentPlaybookVersion(setup.id) : null;
          if (setup && version === null) { showToast("Setup version unavailable. Reopen the Binder."); return; }
          const session = await createPracticeSession(scope, setup
            ? { ...input, playbook_id: setup.id, playbook_version: version }
            : input);
          if (!session) { showToast("Couldn't start the session. Check the market date and time."); return; }
          rememberPass(session);
          closeForm();
          showToast(`Started ${session.title}. New trades record to this pass.`);
        }} />
      ) : (
        <>
        {setup && <p role="status">Choose a practice campaign for {setup.name}.</p>}
        <PracticeWorkspaceHome
          scope={scope}
          store={store}
          selectedSessionId={prefs.workspaceResume?.practice.sessionId ?? null}
          trades={journal.trades}
          rOpts={{ accounts: accounts.accounts, prefs }}
          timeZone={prefs.timeZone}
          onResumeSession={(id) => void resume(id)}
          onNewSession={() => setCreating(true)}
          onOpenCampaigns={() => router.push("/tune")}
          onAssignUnlinkedTrade={(tradeId, sessionId) => {
            updateTrade(tradeId, { practice_session_id: sessionId });
            void syncPassTradeLink(scope, { id: tradeId, practice_session_id: sessionId }, true);
            showToast("Trade linked to Practice pass.");
          }}
        />
        </>
      )}
    </div>
  );
}

/** A new historical pass: a title, the market date being replayed, and where the replay starts. */
function NewPassForm({ zone, setupName, onCreate, onCancel }: {
  setupName?: string;
  zone: string;
  onCreate: (input: { title: string; market_date: string; cursor_time: string }) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(() => previousRegularSessionDate(sessionDate(Date.now())));
  const [clock, setClock] = useState("09:30");
  const defaultTitle = setupName ? `${setupName} · ${date}` : `Replay ${date}`;
  const cursor = fromZonedInput(`${date}T${clock}`, zone);
  const cursorOk = Number.isFinite(cursor.getTime()) && sessionDate(cursor.getTime()) === date;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!cursorOk) return;
    onCreate({ title: title.trim() || defaultTitle, market_date: date, cursor_time: cursor.toISOString() });
  };
  return (
    <form className="card card-pad" onSubmit={submit} style={{ display: "grid", gap: 12 }} aria-labelledby="new-pass-title" data-guide="practice-new-pass">
      <h2 id="new-pass-title" style={{ margin: 0 }}>{setupName ? `Practice ${setupName}` : "New historical session"}</h2>
      <label className="field"><span>Title</span><input value={title} maxLength={200} placeholder={defaultTitle} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="field"><span>Market date</span><input type="date" value={date} required onChange={(event) => setDate(event.target.value)} /></label>
      <label className="field"><span>Replay starts at</span><input type="time" value={clock} required onChange={(event) => setClock(event.target.value)} /></label>
      {!cursorOk && <p className="error" role="status">That time isn&apos;t in the {date} session. Pick a time between the prior evening&apos;s open and that day&apos;s close.</p>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="submit" className="btn-primary" style={{ minHeight: 44 }} disabled={!cursorOk}>Start session</button>
        <button type="button" className="btn-ghost" style={{ minHeight: 44 }} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
