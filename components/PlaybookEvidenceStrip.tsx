// Three-tier Playbook Evidence strip component (docs/30 §3.5 AS-8, DS-03, DS-05).
// APCA tokens, tabular-nums, true minus, clear "Hypothetical" badge on Lab tier.
import { formatR } from "@/lib/format";
import type { ThreeTierPlaybookEvidence } from "@/lib/playbook-evidence";

export function PlaybookEvidenceStrip({ evidence }: { evidence: ThreeTierPlaybookEvidence }) {
  const { lab, practice, trading, playbookVersion } = evidence;

  const formatNetR = (val: number | null) => {
    if (val == null) return "—";
    const formatted = formatR(val);
    return formatted.replace("-", "−");
  };

  return (
    <div className="playbook-evidence-strip" data-guide="playbook-evidence" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, marginTop: 16 }}>
      {/* Lab Tier */}
      <div className="specular-card evidence-tier lab-tier" style={{ padding: 12, borderRadius: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <span className="eyebrow">Lab</span>
          <span className="badge hypothetical-badge" style={{ fontSize: 10, padding: "2px 6px", borderRadius: 4, background: "var(--surface-subtle, rgba(255,255,255,0.06))", color: "var(--muted, #94a3b8)" }}>
            Hypothetical
          </span>
        </div>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: "var(--fg, #f8fafc)" }}>Edge?</div>
        <div style={{ fontSize: 12, color: "var(--muted, #94a3b8)", display: "flex", flexDirection: "column", gap: 4 }}>
          <div className="num" style={{ fontVariantNumeric: "tabular-nums" }}>Runs: <b>{lab.runs}</b> {lab.early && <span className="muted">· early</span>}</div>
          <div className="num" style={{ fontVariantNumeric: "tabular-nums" }}>Matches: <b>{lab.matches}</b></div>
          <div className="num" style={{ fontVariantNumeric: "tabular-nums" }}>Avg Net R: <b style={{ color: lab.avgNetR != null && lab.avgNetR < 0 ? "var(--loss, #ef4444)" : "inherit" }}>{formatNetR(lab.avgNetR)}</b> <span className="muted">(n={lab.pricedCount})</span></div>
        </div>
      </div>

      {/* Practice Tier */}
      <div className="specular-card evidence-tier practice-tier" style={{ padding: 12, borderRadius: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <span className="eyebrow">Practice</span>
          {playbookVersion != null && <span className="num muted" style={{ fontSize: 10 }}>v{playbookVersion}</span>}
        </div>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: "var(--fg, #f8fafc)" }}>Consistent execution?</div>
        <div style={{ fontSize: 12, color: "var(--muted, #94a3b8)", display: "flex", flexDirection: "column", gap: 4 }}>
          <div className="num" style={{ fontVariantNumeric: "tabular-nums" }}>Reps: <b>{practice.reps}</b> {practice.early && <span className="muted">· early</span>}</div>
          <div className="num" style={{ fontVariantNumeric: "tabular-nums" }}>Rules: <b>{practice.rulesFollowed.formatted}</b></div>
          <div className="num" style={{ fontVariantNumeric: "tabular-nums" }}>Avg R: <b style={{ color: practice.avgResultR != null && practice.avgResultR < 0 ? "var(--loss, #ef4444)" : "inherit" }}>{formatNetR(practice.avgResultR)}</b> <span className="muted">(n={practice.pricedCount})</span></div>
        </div>
      </div>

      {/* Trading Tier */}
      <div className="specular-card evidence-tier trading-tier" style={{ padding: 12, borderRadius: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <span className="eyebrow">Trading</span>
          <span className="num muted" style={{ fontSize: 10 }}>Live</span>
        </div>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: "var(--fg, #f8fafc)" }}>Held under pressure?</div>
        <div style={{ fontSize: 12, color: "var(--muted, #94a3b8)", display: "flex", flexDirection: "column", gap: 4 }}>
          <div className="num" style={{ fontVariantNumeric: "tabular-nums" }}>Trades: <b>{trading.trades}</b> {trading.early && <span className="muted">· early</span>}</div>
          <div className="num" style={{ fontVariantNumeric: "tabular-nums" }}>Rules: <b>{trading.rulesFollowed.formatted}</b></div>
          <div className="num" style={{ fontVariantNumeric: "tabular-nums" }}>Avg R: <b style={{ color: trading.avgResultR != null && trading.avgResultR < 0 ? "var(--loss, #ef4444)" : "inherit" }}>{formatNetR(trading.avgResultR)}</b> <span className="muted">(n={trading.pricedCount})</span></div>
        </div>
      </div>
    </div>
  );
}
