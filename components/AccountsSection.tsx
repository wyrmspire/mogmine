"use client";

import { useState } from "react";
import { AccountCampaignProgress, AccountClassificationBadge } from "./AccountCard";
import { AccountSheet } from "./AccountSheet";
import { accountEnvironment, isArchivedAccount } from "@/lib/accounts";
import type { AccountEnvironment, AccountMode, TradingAccount } from "@/lib/accounts";
import { useAccounts } from "@/lib/accounts-store";
import { formatUsdAmount } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { DEFAULT_R_SIZE_CENTS } from "@/lib/r-size";
import { useJournal } from "@/lib/store";

export function groupDirectoryAccounts(accounts: readonly TradingAccount[]) {
  const groups: Record<AccountEnvironment | "inactive", TradingAccount[]> = { trading: [], practice: [], inactive: [] };
  for (const account of accounts) {
    const inactive = isArchivedAccount(account) || (account.lifecycle && account.lifecycle !== "active");
    groups[inactive ? "inactive" : accountEnvironment(account)].push(account);
  }
  return groups;
}

export function AccountsSection({ shield }: { shield: boolean }) {
  const store = useAccounts();
  const { trades } = useJournal();
  const prefs = usePrefs();
  const [addingMode, setAddingMode] = useState<AccountMode | null>(null);
  const [editing, setEditing] = useState<TradingAccount | null>(null);
  const groups = groupDirectoryAccounts(store.accounts);
  const defaultRCents = Number.isFinite(prefs.riskBudgetUsd) && prefs.riskBudgetUsd >= 10
    ? Math.round(prefs.riskBudgetUsd * 100)
    : DEFAULT_R_SIZE_CENTS;

  const list = (accounts: readonly TradingAccount[], empty: string) => accounts.length ? (
    <ul style={{ listStyle: "none", padding: 0, margin: "6px 0 0", display: "grid", gap: 6 }}>
      {accounts.map((account) => (
        <li key={account.id} style={{
          display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, minHeight: 52,
          padding: "8px 10px", borderRadius: 11, border: "1px solid var(--border-subtle)", background: "var(--bg-inset)",
        }}>
          <div style={{ minWidth: 0, display: "grid", gap: 2 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap", overflowWrap: "anywhere" }}>
              <b>{account.name}</b>
              <AccountClassificationBadge account={account} />
              {isArchivedAccount(account) ? <span className="tag-chip">Archived</span>
                : account.lifecycle && account.lifecycle !== "active" && (
                  <span className="tag-chip">{account.lifecycle[0].toUpperCase() + account.lifecycle.slice(1)}</span>
                )}
            </div>
            <small className="num muted">
              {shield ? "1R hidden (Shield)" : `${account.r_size_cents == null ? "Default " : ""}1R ${formatUsdAmount((account.r_size_cents ?? defaultRCents) / 100).replace(/\.00$/, "")}`}
            </small>
            <AccountCampaignProgress account={account} trades={trades} />
          </div>
          <button type="button" className="btn-secondary" aria-label={`Edit ${account.name}`}
            style={{ flex: "none", minHeight: 44, padding: "0 14px", fontSize: "0.8125rem" }} onClick={() => setEditing(account)}>
            Edit
          </button>
        </li>
      ))}
    </ul>
  ) : <p className="muted">{empty}</p>;

  return (
    <section className="specular-card card-pad" aria-label="Account Directory" aria-busy={!store.hydrated}>
      <h2>Account Directory</h2>
      {!store.hydrated ? <p role="status">Loading accounts…</p> : (
        <>
          <section aria-label="Trading accounts">
            <h3>Trading accounts</h3>
            {list(groups.trading, "No active Trading accounts.")}
          </section>
          <section aria-label="Practice campaigns" style={{ marginTop: 14 }}>
            <h3>Practice campaigns</h3>
            {list(groups.practice, "No active Practice campaigns.")}
          </section>
          <details style={{ marginTop: 10 }}>
            <summary style={{ minHeight: 44, paddingBlock: 10 }}>Archived &amp; completed accounts ({groups.inactive.length})</summary>
            {list(groups.inactive, "No archived or inactive accounts.")}
          </details>
        </>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
        <button type="button" className="btn-primary" style={{ minHeight: 44 }} disabled={!store.hydrated} onClick={() => setAddingMode("eval")}>
          Add Trading account
        </button>
        <button type="button" className="btn-secondary" style={{ minHeight: 44 }} disabled={!store.hydrated} onClick={() => setAddingMode("replay")}>
          Add Practice account
        </button>
      </div>
      {addingMode && <AccountSheet defaultMode={addingMode} onClose={() => setAddingMode(null)} />}
      {editing && <AccountSheet account={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}
