"use client";

import { useId, useState } from "react";
import { accountClassificationBadges } from "@/lib/accounts";
import type { TradingAccount } from "@/lib/accounts";
import { DEFAULT_WORKSPACE_WRITE_TARGETS, resolveActiveWriteAccount } from "@/lib/workspace-state";
import type { WorkspaceId } from "@/lib/workspace-state";
import { getPrefs, setPrefs } from "@/lib/prefs";
import { AccountSheet } from "./AccountSheet";

export interface WriteAccountBannerProps {
  workspace: WorkspaceId;
  targetId: string | null;
  account: TradingAccount | null;
  accounts: readonly TradingAccount[];
  hydrated: boolean;
}

export function WriteAccountBanner({ workspace, targetId, account, accounts, hydrated }: WriteAccountBannerProps) {
  const id = useId();
  const [creating, setCreating] = useState(false);
  if (workspace === "lab") {
    return <p className="banner warn" role="status">Trade entry is available in Trading and Practice.</p>;
  }
  const label = workspace === "practice" ? "Practice" : "Trading";
  const options = accounts.filter((item) => resolveActiveWriteAccount(workspace, { ...DEFAULT_WORKSPACE_WRITE_TARGETS, [workspace]: item.id }, [item]));
  const message = !hydrated ? "Loading accounts…"
    : account ? "New entries will save to this account."
    : targetId ? `The saved destination is unavailable. Choose an active ${label} account.`
    : options.length ? `Choose a ${label} account to save this trade.`
    : `Create an active ${label} account to save this trade.`;

  return (
    <div className="banner field" style={{ margin: 0, minWidth: 0, marginBottom: 12 }}>
      <label htmlFor={id}><b>{label} write account</b></label>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <select
          id={id}
          value={account?.id ?? ""}
          disabled={!hydrated || !options.length}
          aria-describedby={`${id}-status`}
          aria-invalid={hydrated && !!targetId && !account}
          style={{ flex: "1 1 160px", minWidth: 0, minHeight: 44 }}
          onChange={(event) => setPrefs({
            writeAccountByWorkspace: { ...(getPrefs().writeAccountByWorkspace ?? DEFAULT_WORKSPACE_WRITE_TARGETS), [workspace]: event.target.value || null },
          })}
        >
          <option value="">Choose an account</option>
          {options.map((item) => <option key={item.id} value={item.id}>{item.name} · {accountClassificationBadges(item).join(" · ")}</option>)}
        </select>
        <button type="button" className="btn-secondary" disabled={!hydrated} style={{ minHeight: 44 }} onClick={() => setCreating(true)}>
          New account
        </button>
      </div>
      <span id={`${id}-status`} role="status" className={hydrated && !account ? "error" : "hint"}>{message}</span>
      {creating && <AccountSheet defaultMode={workspace === "practice" ? "replay" : "eval"} fixedEnvironment={workspace} onClose={() => setCreating(false)} />}
    </div>
  );
}
