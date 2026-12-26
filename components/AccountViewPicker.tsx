"use client";

import { useId, useRef } from "react";
import { accountEnvironment, isArchivedAccount } from "@/lib/accounts";
import { useAccounts } from "@/lib/accounts-store";
import { accountViewLabel, resolveAccountViewDetailed, sanitizeAccountView, toggleAccountInView } from "@/lib/account-view";
import type { AccountView } from "@/lib/account-view";
import { getPrefs, setPrefs, usePrefs } from "@/lib/prefs";
import { resolveWorkspaceViews } from "@/lib/prefs-sanitize";
import { DEFAULT_WORKSPACE_WRITE_TARGETS, resolveActiveWriteAccount } from "@/lib/workspace-state";

/** Which accounts' trades this screen shows. Only on the screens that use it (Today, Trades, Review, Playbooks), never in the top bar. */
export function AccountViewPicker() {
  const store = useAccounts();
  const prefs = usePrefs();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const workspace = prefs.activeWorkspace ?? "trading";
  if (!store.hydrated || workspace === "lab") return null;

  const allAccounts = store.accounts;
  const accounts = allAccounts.filter((account) => accountEnvironment(account) === workspace);
  const preset = workspace === "trading" ? "real" : "practice";
  const presetLabel = workspace === "trading" ? "All trading accounts" : "All practice campaigns";
  const view = resolveWorkspaceViews(prefs)[workspace];
  const resolved = resolveAccountViewDetailed(view, allAccounts);
  const label = view === preset ? presetLabel : resolved.allCleared ? "No accounts selected" : accountViewLabel(view, allAccounts);
  const includesOtherWorkspace = view === "all" || (typeof view === "string" && view !== preset)
    || allAccounts.some((account) => resolved.ids?.has(account.id) && accountEnvironment(account) !== workspace);
  const activeAccounts = accounts.filter((account) => !isArchivedAccount(account)
    && (account.lifecycle === undefined || account.lifecycle === "active"));
  const writeTargets = prefs.writeAccountByWorkspace ?? DEFAULT_WORKSPACE_WRITE_TARGETS;
  const writeAccount = resolveActiveWriteAccount(workspace, writeTargets, allAccounts);
  const unavailableTarget = Boolean(writeTargets[workspace] && !writeAccount);
  // One account and nothing filtered or missing: there is no choice to make.
  if (accounts.length < 2 && view === preset && !unavailableTarget) return null;

  function changeView(next: AccountView) {
    const current = getPrefs();
    if ((current.activeWorkspace ?? "trading") !== workspace) return;
    setPrefs({ viewByWorkspace: { ...resolveWorkspaceViews(current), [workspace]: sanitizeAccountView(next) } });
  }

  function changeWriteAccount(value: string) {
    const current = getPrefs();
    if ((current.activeWorkspace ?? "trading") !== workspace) return;
    const account = activeAccounts.find(({ id }) => `account:${id}` === value);
    if (value !== "" && !account) return;
    setPrefs({
      writeAccountByWorkspace: {
        ...(current.writeAccountByWorkspace ?? DEFAULT_WORKSPACE_WRITE_TARGETS),
        [workspace]: account?.id ?? null,
      },
    });
  }

  return (
    <div key={workspace} className="account-view-row">
      <button type="button" className="btn-secondary account-view-button" aria-haspopup="dialog"
        aria-label={`Account read view: ${label}`} onClick={() => dialog.current?.showModal()}
        style={{ minHeight: 44, minWidth: 44, maxWidth: "100%", overflow: "visible", textOverflow: "clip", whiteSpace: "normal", overflowWrap: "break-word", lineHeight: 1.2, paddingBlock: 6 }}>
        {label} <span aria-hidden="true">▾</span>
      </button>
      <dialog ref={dialog} className="sheet" aria-labelledby={titleId}
        style={{ margin: "auto auto 0", maxWidth: 480, color: "var(--text-primary)" }}>
        <div className="sheet-head">
          <h2 id={titleId}>Account read view</h2>
          <button type="button" className="icon-button" style={{ minHeight: 44, minWidth: 44 }}
            onClick={() => dialog.current?.close()} aria-label="Close account picker">×</button>
        </div>
        <div role="status">
          {includesOtherWorkspace && <p>The saved view includes another workspace. Choosing accounts here sets a view for this workspace.</p>}
          {resolved.droppedIds.length > 0 && <p>{resolved.droppedIds.length} saved account selections are unavailable.</p>}
          {resolved.allCleared && <p>No accounts selected.</p>}
          {accounts.length === 0 && <p>No accounts in this workspace.</p>}
        </div>
        <button type="button" className="chip" aria-pressed={view === preset} style={{ minHeight: 44 }}
          onClick={() => changeView(preset)}>{presetLabel}</button>
        {accounts.length > 0 && (
          <fieldset style={{ minWidth: 0 }}>
            <legend>Choose specific accounts to show</legend>
            {accounts.map((account) => (
              <label key={account.id} style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44, overflowWrap: "anywhere" }}>
                <input type="checkbox" checked={resolved.ids?.has(account.id) ?? false}
                  onChange={() => {
                    const selected = accounts.filter(({ id }) => resolved.ids?.has(id)).map(({ id }) => id);
                    changeView(toggleAccountInView(selected, account.id, accounts));
                  }} />
                <span>{account.name}{isArchivedAccount(account) ? " (archived, history)" : ""}</span>
              </label>
            ))}
          </fieldset>
        )}
        <label style={{ display: "grid", gap: 4, marginTop: 12 }}>
          Recording new trades to:
          <select style={{ minHeight: 44, width: "100%" }}
            value={writeAccount ? `account:${writeAccount.id}` : unavailableTarget ? "unavailable" : ""}
            onChange={(event) => changeWriteAccount(event.currentTarget.value)}>
            {unavailableTarget && <option value="unavailable" disabled>Saved recording account unavailable</option>}
            <option value="">No recording account selected</option>
            {activeAccounts.map((account) => <option key={account.id} value={`account:${account.id}`}>{account.name}</option>)}
          </select>
        </label>
        {activeAccounts.length === 0 && <p>No active accounts available for recording.</p>}
      </dialog>
    </div>
  );
}
