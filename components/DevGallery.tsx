"use client";

import React, { useState } from "react";
import { NamedScreenState } from "@/components/NamedScreenState";
import { WorkspaceSwitcher } from "@/components/WorkspaceSwitcher";
import { AgentActivityBanner } from "@/components/AgentActivityBanner";
import { PlaybookEvidenceStrip } from "@/components/PlaybookEvidenceStrip";
import { WriteAccountBanner } from "@/components/WriteAccountBanner";
import { AccountClassificationBadge } from "@/components/AccountCard";
import type { TradingAccount } from "@/lib/accounts";
import type { WorkspaceId } from "@/lib/workspace-state";
import type { ScreenStateKind } from "@/lib/screen-states";

export function DevGallery() {
  const [workspace, setWorkspace] = useState<WorkspaceId>("trading");
  const [dismissed, setDismissed] = useState(false);

  const sampleAccounts: TradingAccount[] = [
    {
      id: "acc-1",
      user_id: "user-1",
      name: "Apex 50k Eval",
      environment: "trading",
      mode: "eval",
      starting_balance_cents: 5000000,
      rules: { max_loss_cents: 200000, drawdown: "static", daily_loss_cents: null, profit_target_cents: null },
      created_at: new Date().toISOString(),
      archived: false,
      r_size_cents: null,
    },
    {
      id: "acc-2",
      user_id: "user-1",
      name: "Practice Scalp Drill",
      environment: "practice",
      mode: "replay",
      starting_balance_cents: 10000000,
      rules: { max_loss_cents: null, drawdown: "static", daily_loss_cents: null, profit_target_cents: null },
      created_at: new Date().toISOString(),
      archived: false,
      r_size_cents: null,
    },
  ];

  const screenKinds: ScreenStateKind[] = ["loading", "empty", "offline", "error", "recovery", "caught_up"];

  return (
    <main style={{ padding: "24px 16px 64px", maxWidth: 960, margin: "0 auto", display: "grid", gap: 32 }}>
      <header style={{ borderBottom: "1px solid var(--border, rgba(255,255,255,0.1))", paddingBottom: 16 }}>
        <h1 style={{ fontSize: "1.75rem", fontWeight: 700, marginBottom: 8 }}>MogMine Component Gallery</h1>
        <p className="muted">Developer read-only gallery rendering presentational components with static fixtures.</p>
      </header>

      {/* 1. Named Screen States */}
      <section id="named-screen-states" style={{ display: "grid", gap: 16 }}>
        <h2>1. Named Screen States (fixture)</h2>
        <div style={{ display: "grid", gap: 16 }}>
          {screenKinds.map((kind) => (
            <div key={kind} style={{ display: "grid", gap: 8 }}>
              <span className="eyebrow num">kind: {kind} (card variant)</span>
              <NamedScreenState kind={kind} variant="card" onAction={() => {}} />
              <span className="eyebrow num" style={{ marginTop: 8 }}>kind: {kind} (banner variant)</span>
              <NamedScreenState kind={kind} variant="banner" onAction={() => {}} />
            </div>
          ))}
        </div>
      </section>

      {/* 2. Workspace Switcher */}
      <section id="workspace-switchers" style={{ display: "grid", gap: 16 }}>
        <h2>2. Workspace Switcher (fixture)</h2>
        <div style={{ display: "grid", gap: 12 }}>
          <div>
            <span className="eyebrow">Trading Workspace</span>
            <WorkspaceSwitcher workspace="trading" onWorkspaceChange={setWorkspace} />
          </div>
          <div>
            <span className="eyebrow">Practice Workspace</span>
            <WorkspaceSwitcher workspace="practice" onWorkspaceChange={setWorkspace} />
          </div>
          <div>
            <span className="eyebrow">Lab Workspace</span>
            <WorkspaceSwitcher workspace="lab" onWorkspaceChange={setWorkspace} />
          </div>
        </div>
      </section>

      {/* 3. Agent Activity Banner */}
      <section id="agent-activity-banners" style={{ display: "grid", gap: 16 }}>
        <h2>3. Agent Activity Banner (fixture)</h2>
        <div style={{ display: "grid", gap: 12 }}>
          <div>
            <span className="eyebrow">With Notice and Cross-Workspace Count</span>
            <AgentActivityBanner
              notices={dismissed ? [] : [{ accountId: "acc-1", accountLabel: "Apex 50k Eval", tradeIds: ["t1", "t2"], workspace: "trading" }]}
              otherWorkspaceCount={2}
              onView={() => {}}
              onDismiss={() => setDismissed(true)}
            />
          </div>
          <div>
            <span className="eyebrow">Without Notices</span>
            <AgentActivityBanner notices={[]} otherWorkspaceCount={0} onView={() => {}} />
          </div>
        </div>
      </section>

      {/* 4. Playbook Evidence Strip */}
      <section id="playbook-evidence-strips" style={{ display: "grid", gap: 16 }}>
        <h2>4. Playbook Evidence Strip (fixture)</h2>
        <div style={{ display: "grid", gap: 16 }}>
          <div>
            <span className="eyebrow">Early stage (&lt; 10 reps)</span>
            <PlaybookEvidenceStrip
              evidence={{
                playbookId: "pb-1",
                playbookVersion: 1,
                lab: { runs: 5, early: true, matches: 4, avgNetR: 1.2, pricedCount: 4, sessions: 2, validatedCount: 3, hypothetical: true },
                practice: { reps: 8, early: true, campaigns: 1, rulesFollowed: { followed: 7, total: 8, formatted: "7/8" }, avgResultR: 0.9, pricedCount: 8 },
                trading: { trades: 3, early: true, accounts: 1, rulesFollowed: { followed: 3, total: 3, formatted: "3/3" }, avgResultR: 1.5, pricedCount: 3 },
              }}
            />
          </div>
          <div>
            <span className="eyebrow">Mature stage (&gt;= 10 reps)</span>
            <PlaybookEvidenceStrip
              evidence={{
                playbookId: "pb-1",
                playbookVersion: 2,
                lab: { runs: 24, early: false, matches: 20, avgNetR: 1.8, pricedCount: 20, sessions: 8, validatedCount: 18, hypothetical: true },
                practice: { reps: 42, early: false, campaigns: 4, rulesFollowed: { followed: 39, total: 42, formatted: "39/42" }, avgResultR: 1.4, pricedCount: 42 },
                trading: { trades: 15, early: false, accounts: 2, rulesFollowed: { followed: 14, total: 15, formatted: "14/15" }, avgResultR: 1.1, pricedCount: 15 },
              }}
            />
          </div>
        </div>
      </section>

      {/* 5. Write Account Banner */}
      <section id="write-account-banners" style={{ display: "grid", gap: 16 }}>
        <h2>5. Write Account Banner (fixture)</h2>
        <div style={{ display: "grid", gap: 16 }}>
          <div>
            <span className="eyebrow">Trading Workspace (Hydrated with accounts)</span>
            <WriteAccountBanner
              workspace="trading"
              targetId="acc-1"
              account={sampleAccounts[0]}
              accounts={sampleAccounts}
              hydrated={true}
            />
          </div>
          <div>
            <span className="eyebrow">Practice Workspace (Loading state)</span>
            <WriteAccountBanner
              workspace="practice"
              targetId={null}
              account={null}
              accounts={sampleAccounts}
              hydrated={false}
            />
          </div>
        </div>
      </section>

      {/* 6. Account Classification Badges */}
      <section id="account-classification-badges" style={{ display: "grid", gap: 16 }}>
        <h2>6. Account Classification Badges (fixture)</h2>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
          <div>
            <span className="eyebrow">Trading</span>
            <div style={{ marginTop: 4 }}><AccountClassificationBadge account={sampleAccounts[0]} /></div>
          </div>
          <div>
            <span className="eyebrow">Practice</span>
            <div style={{ marginTop: 4 }}><AccountClassificationBadge account={sampleAccounts[1]} /></div>
          </div>
          <div>
            <span className="eyebrow">Practice Eval</span>
            <div style={{ marginTop: 4 }}>
              <AccountClassificationBadge account={{ ...sampleAccounts[1], environment: "practice", mode: "eval" }} />
            </div>
          </div>
        </div>
      </section>

      {/* 7. Color Tokens Swatch Row */}
      <section id="color-tokens" style={{ display: "grid", gap: 16 }}>
        <h2>7. Color Tokens Swatch Row (fixture)</h2>
        <p className="muted">Read live via CSS variable names (no hardcoded hex).</p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 12 }}>
          {[
            { label: "Surface", var: "var(--surface)" },
            { label: "Surface Elevated", var: "var(--surface-elevated)" },
            { label: "Border", var: "var(--border)" },
            { label: "Foreground", var: "var(--fg)" },
            { label: "Muted", var: "var(--muted)" },
            { label: "Gold Mid", var: "var(--gold-mid)" },
            { label: "Profit", var: "var(--profit)" },
            { label: "Loss", var: "var(--loss)" },
          ].map((token) => (
            <div key={token.var} className="specular-card" style={{ padding: 12, display: "grid", gap: 8 }}>
              <div style={{ height: 32, borderRadius: 4, background: token.var, border: "1px solid var(--border)" }} />
              <div style={{ fontSize: 12, fontWeight: 600 }}>{token.label}</div>
              <div className="num muted" style={{ fontSize: 11 }}>{token.var}</div>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
