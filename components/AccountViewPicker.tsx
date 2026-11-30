"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isReplayAccount } from "@/lib/accounts";
import { useAccounts } from "@/lib/accounts-store";
import { accountViewLabel, resolveAccountView, toggleAccountInView } from "@/lib/account-view";
import type { AccountView } from "@/lib/account-view";
import { setPrefs, usePrefs } from "@/lib/prefs";

/** Header control: which accounts Today, Feed, Review and Add Trade show. One account, several, all real, or all. */
export function AccountViewPicker() {
  const store = useAccounts();
  const prefs = usePrefs();
  const [open, setOpen] = useState(false);
  if (!store.hydrated || store.accounts.every((account) => account.archived)) return null;
  const view = prefs.accountView ?? "real";
  const label = accountViewLabel(view, store.accounts);
  return (
    <>
      <button
        type="button"
        className="btn-secondary account-view-button"
        style={{ minHeight: 44, padding: "0 10px", fontSize: "0.75rem", maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
        aria-haspopup="dialog"
        aria-label={`Showing ${label}. Change accounts.`}
        title="Choose which accounts to show"
        onClick={() => setOpen(true)}
      >
        {label} ▾
      </button>
      {open && <AccountViewSheet view={view} onClose={() => setOpen(false)} />}
    </>
  );
}

function AccountViewSheet({ view, onClose }: { view: AccountView; onClose: () => void }) {
  const store = useAccounts();
  const first = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    first.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      previousFocus?.focus();
    };
  }, []);

  const accounts = store.accounts.filter((account) => !account.archived);
  const resolved = resolveAccountView(view, store.accounts);
  const set = (next: AccountView) => setPrefs({ accountView: next });
  const choose = (next: AccountView) => { set(next); onClose(); };
  const groups = [
    { title: "Accounts", items: accounts.filter((account) => !isReplayAccount(account)) },
    { title: "Practice", items: accounts.filter(isReplayAccount) },
  ].filter((group) => group.items.length);

  return createPortal(
    <div className="sheet-backdrop" style={{ zIndex: 70 }} role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby="account-view-title" style={{ maxWidth: 480 }}>
        <div className="sheet-head">
          <div>
            <span className="eyebrow">Showing</span>
            <h2 id="account-view-title">Accounts</h2>
            <p>Today, Feed and Review show these accounts. Tap a name for just that one, or tick several to combine them.</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div style={{ display: "grid", gap: 6 }}>
          <button ref={first} type="button" className="chip" aria-pressed={resolved.kind === "real"} style={{ minHeight: 44, justifyContent: "flex-start" }} onClick={() => choose("real")}>All real accounts</button>
          <button type="button" className="chip" aria-pressed={resolved.kind === "all"} style={{ minHeight: 44, justifyContent: "flex-start" }} onClick={() => choose("all")}>All accounts, practice included</button>
          {groups.map((group) => (
            <div key={group.title} role="group" aria-label={group.title} style={{ display: "grid", gap: 6, marginTop: 8 }}>
              <span className="eyebrow">{group.title}</span>
              {group.items.map((account) => {
                const picked = resolved.kind === "some" && Boolean(resolved.ids?.has(account.id));
                const only = picked && resolved.ids?.size === 1;
                return (
                  <div key={account.id} style={{ display: "flex", gap: 6, alignItems: "stretch" }}>
                    <button type="button" className="chip" aria-pressed={only} style={{ minHeight: 44, flex: 1, justifyContent: "flex-start" }} onClick={() => choose([account.id])}>
                      {account.name}
                    </button>
                    <label className="chip" style={{ minHeight: 44, minWidth: 44, justifyContent: "center", cursor: "pointer" }} title="Combine with other accounts">
                      <input
                        type="checkbox"
                        checked={picked}
                        aria-label={`Include ${account.name}`}
                        onChange={() => set(toggleAccountInView(view, account.id, store.accounts))}
                      />
                    </label>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
          <button type="button" className="btn-primary" style={{ minHeight: 44 }} onClick={onClose}>Done</button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
