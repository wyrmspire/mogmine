"use client";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { accountEnvironment } from "@/lib/accounts";
import { useAccounts } from "@/lib/accounts-store";
import { DAILY_REVIEW_LIMITS, dailyReviewTotals, findExistingDailyReview, isReviewScopeAvailable, makeDailyReview, scopedReviewPlans, scopedReviewTrades, type DailyReview, type ReviewPoint, type ReviewPointKind, type SessionScopedTrade } from "@/lib/daily-review";
import { retryDailyReviews, updateDailyReview, upsertDailyReview, useDailyReviewsStore } from "@/lib/daily-review-store";
import { markLinkedTradesReviewed } from "@/lib/day-review-screen";
import { buildDaySheetModel, daySheetFileName, encodeDaySheet } from "@/lib/day-sheet";
import type { DaySheetSnapshots } from "@/lib/day-sheet";
import { formatRateWithCount, formatUsdAmount } from "@/lib/format";
import { isValidRSizeCents } from "@/lib/r-size";
import { sessionDate } from "@/lib/session";
import { parseSessionDateParam } from "@/lib/selectors";
import { usePlansStore } from "@/lib/plans-store";
import { sessionScopeKey, type SessionScope, type PlanningSession } from "@/lib/plans";
import { practiceSessionMatchesAccount } from "@/lib/practice-sessions";
import { hydratePracticeSessions, updatePracticeSession, usePracticeSessionsStore } from "@/lib/practice-sessions-store";
import { setPrefs, usePrefs } from "@/lib/prefs";
import type { ReviewCardOrientation } from "@/lib/prefs-sanitize";
import { formatListTime } from "@/lib/time";
import { updateTrade, useJournal } from "@/lib/store";
import { showToast } from "@/lib/toast";
import type { TradeRecord } from "@/lib/trades";
import type { LocalSave } from "@/lib/save-label";
import { useInlineSaveText } from "./useSaveLabel";
import { ReviewCard, ReviewCardStyles } from "./ReviewCard";
import { DayReviewIndicatorBar } from "./DayReviewIndicatorBar";
import { DayReviewScopeBar, DayReviewPointGroup, DayReviewConnectionStatus, dayReviewHref } from "./DayReviewScopeBar";
const POINT_GROUPS: { kind: ReviewPointKind; title: string; placeholder: string }[] = [
  { kind: "went_well", title: "Went well", placeholder: "What worked in your process and why (commentary only — no prices or R)" },
  { kind: "mistake", title: "Mistakes", placeholder: "What went wrong in execution or discipline (no prices or R)" },
  { kind: "observation", title: "Observations", placeholder: "What you saw in structure or flow (no prices or R)" },
  { kind: "next_time", title: "Next time", placeholder: "What concrete habit to adjust next session" },
];

const newPointId = () => `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const ORIENTATIONS: ReadonlyArray<[ReviewCardOrientation, string]> = [["portrait", "Portrait 4:5"], ["landscape", "Landscape 16:9"]];
const SHEET_STYLE: CSSProperties = {
  position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 60, maxHeight: "85vh", overflowY: "auto",
  display: "grid", gap: 12, padding: 16, background: "var(--elevated, #11131c)", borderTop: "1px solid var(--chart-border)",
};
const snapshotKey = (tradeId: string, shield: boolean) => `${tradeId}|${shield ? 1 : 0}`;
const fmtRUsd = (cents: number) => formatUsdAmount(cents / 100).replace(/\.00$/, "");

/** Scoped persistence must preserve the full tuple and upsert atomically by it. */
export interface DayReviewPersistence {
  reviews: readonly DailyReview[];
  save: (review: DailyReview) => boolean;
  retry: () => Promise<boolean>;
}

type ScopedReviewSources = { scopedPlans?: readonly PlanningSession[]; scopedTrades?: readonly SessionScopedTrade[] };

export function DayReviewScreen({ date, persistence, ...sources }: ScopedReviewSources & {
  date: string; persistence?: DayReviewPersistence;
}) {
  const journal = useJournal();
  const { accounts, hydrated: accountsHydrated } = useAccounts();
  const { hydrated } = useDailyReviewsStore();
  const practice = usePracticeSessionsStore();
  const params = useSearchParams();
  const scope: SessionScope = { session_date: date, account_id: params.get("account"), practice_session_id: params.get("practice_session_id") };
  const isPractice = scope.practice_session_id != null;
  const scopeAccount = accounts.find(({ id }) => id === scope.account_id);
  useEffect(() => {
    if (isPractice || (scopeAccount && accountEnvironment(scopeAccount) === "practice")) hydratePracticeSessions();
  }, [isPractice, scopeAccount]);
  if (!parseSessionDateParam(date)) {
    return (
      <div className="page day-review" style={{ maxWidth: 720 }}>
        <div className="page-head"><div><span className="eyebrow">Day review</span><h1>Not a trading day</h1><p>Use a date like 2026-11-23.</p></div></div>
        <Link className="btn-secondary" style={{ minHeight: 44, display: "inline-flex", alignItems: "center" }} href="/review">Back to Review</Link>
      </div>
    );
  }
  if (!journal.hydrated || !hydrated || !accountsHydrated || (isPractice && !practice.hydrated)) {
    return <div className="page day-review" style={{ maxWidth: 720 }}><div className="page-head"><div><span className="eyebrow">Day review</span><h1>Loading…</h1></div></div><div className="skeleton" style={{ height: 380 }} /></div>;
  }
  const account = accounts.find(({ id }) => id === scope.account_id);
  const pass = account && practice.saved ? practice.sessions.find((item) =>
    item.id === scope.practice_session_id && item.market_date === date && practiceSessionMatchesAccount(item, account)) : undefined;
  const dayPasses = account && accountEnvironment(account) === "practice"
    ? practice.sessions.filter((item) => item.market_date === date && practiceSessionMatchesAccount(item, account)) : [];
  if (!isReviewScopeAvailable(scope, accounts) || (isPractice && !pass)) {
    return <div className="page day-review" style={{ maxWidth: 720 }}>
      <h1>Review scope unavailable</h1><p role="status">The requested account or Practice pass could not be resolved for this date.</p>
      {account && dayPasses.length > 0 && <>
        <p>Pick a pass for this date:</p>
        <ul>{dayPasses.map((item) => (
          <li key={item.id}><Link href={dayReviewHref({ session_date: date, account_id: account.id, practice_session_id: item.id })}>{item.title}</Link></li>
        ))}</ul>
      </>}
      <Link href="/review">Back to Review</Link>
    </div>;
  }
  return <DayReview key={sessionScopeKey(scope)} scope={scope} persistence={persistence} {...sources} />;
}

function DayReview({ scope, persistence, scopedPlans, scopedTrades }: ScopedReviewSources & {
  scope: SessionScope; persistence?: DayReviewPersistence;
}) {
  const { session_date: date, account_id: accountId = null, practice_session_id: passId = null } = scope;
  const journal = useJournal();
  const prefs = usePrefs();
  const accounts = useAccounts();
  const plans = usePlansStore();
  const { sessions } = usePracticeSessionsStore();
  const { reviews } = useDailyReviewsStore();
  const router = useRouter();
  const [today] = useState(() => sessionDate(Date.now()));
  const review = findExistingDailyReview(persistence?.reviews ?? reviews, date, accountId, passId);
  const scopeTrades = useMemo(() => scopedReviewTrades(scopedTrades ?? journal.trades, scope, accounts.accounts, true), [scopedTrades, journal.trades, scope, accounts.accounts]);
  const [draftIds, setDraftIds] = useState(() => scopeTrades.filter((trade) => prefs.showSamples || !trade.is_sample).map((trade) => trade.id));
  const byId = useMemo(() => new Map(scopeTrades.map((trade) => [trade.id, trade] as const)), [scopeTrades]);
  const storedIds = review?.trade_ids ?? draftIds;
  const linkedIds = useMemo(() => storedIds.filter((id) => byId.has(id)), [storedIds, byId]);
  const dayPlans = scopedReviewPlans(scopedPlans ?? plans.plans, scope, accounts.accounts);
  // The review store keys by (date, account, pass) and keeps the pass link, so Practice reviews save like any other.
  const canSave = true;
  const [lessonDraft, setLessonDraft] = useState(review?.lesson ?? "");
  const [saveState, setSaveState] = useState<LocalSave>("idle");
  const [saveRetryMessage, setSaveRetryMessage] = useState<string | null>(null);
  const saveText = useInlineSaveText(saveState);
  const [adding, setAdding] = useState<ReviewPointKind | null>(null);
  const [showLevels, setShowLevels] = useState(true);
  // DR-3: chart snapshots keyed by trade and privacy. Cards behind the Share sheet render with the export's Shield.
  const [snapshots, setSnapshots] = useState<Record<string, HTMLCanvasElement>>({});
  const [shareOpen, setShareOpen] = useState(false);
  const [shareError, setShareError] = useState(false);
  const [shareRetry, setShareRetry] = useState(0);
  const shareDialogRef = useRef<HTMLElement | null>(null);
  const shareTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [exportShieldPick, setExportShield] = useState(true); // OD-46a: Shield on by default
  const [encoded, setEncoded] = useState<{ key: string; blob: Blob; url: string; width: number; height: number } | null>(null);
  const onSnapshotReady = useCallback((tradeId: string, canvas: HTMLCanvasElement, shield: boolean) => {
    setSnapshots((prev) => ({ ...prev, [snapshotKey(tradeId, shield)]: canvas }));
  }, []);

  const save = (patch: Partial<Pick<DailyReview, "trade_ids" | "plan_ids" | "points" | "lesson" | "status">>) => {
    if (!canSave) return;
    setSaveRetryMessage(null);
    setSaveState("saving");
    const now = new Date().toISOString();
    const updated = review ? { ...review, ...patch, updated_at: now } : makeDailyReview({
      ...scope, trade_ids: linkedIds, plan_ids: dayPlans.map((plan) => plan.id), recorded_at: now, ...patch,
    });
    const saved = persistence ? persistence.save(updated) : review
      ? updateDailyReview(review.id, patch) : upsertDailyReview(updated);
    setSaveState(saved ? "saved" : "error");
    // HR-14 integrity: the pass names its review, so a saved pass review stays reachable from the pass.
    if (saved && passId) {
      const pass = sessions.find((item) => item.id === passId);
      if (pass && pass.review_id !== updated.id) {
        void updatePracticeSession({ workspace: "practice", writeTargets: prefs.writeAccountByWorkspace, accounts: accounts.accounts }, passId, { review_id: updated.id });
      }
    }
    return saved;
  };
  const retrySave = async () => {
    if (saveState === "saving") return;
    setSaveState("saving");
    setSaveRetryMessage("Retrying save… Your form stays here while we try again.");
    const saved = await (persistence?.retry() ?? retryDailyReviews());
    setSaveState(saved ? "saved" : "error");
    setSaveRetryMessage(saved ? "Retry succeeded — saved on this device." : "Retry failed — your latest change is still in the form.");
  };
  const saveRef = useRef(save);
  useEffect(() => { saveRef.current = save; });

  // The lesson saves 600 ms after the last keystroke, and again on blur.
  useEffect(() => {
    if (lessonDraft === (review?.lesson ?? "")) return;
    const timer = setTimeout(() => saveRef.current({ lesson: lessonDraft }), 600);
    return () => clearTimeout(timer);
  }, [lessonDraft, review?.lesson]);

  const points = review?.points ?? [];
  const totals = dailyReviewTotals(
    { ...scope, trade_ids: linkedIds },
    scopeTrades,
    prefs.shield,
    { accounts: accounts.accounts, prefs },
  );
  const candidates = scopeTrades.filter((trade) => prefs.showSamples || !trade.is_sample || linkedIds.includes(trade.id));
  const linkedTrades = linkedIds.map((id) => byId.get(id)).filter((trade): trade is TradeRecord => Boolean(trade && !trade.is_sample));
  const unreviewed = linkedTrades.filter((trade) => trade.review_status !== "reviewed");
  // Only trades entered after the review was first written count as "new" (no logged-at field on a trade).
  const newTradeIds = review && !passId
    ? candidates.filter((trade) => !linkedIds.includes(trade.id) && Date.parse(trade.entry_time) > Date.parse(review.recorded_at)).map((trade) => trade.id)
    : [];
  const done = review?.status === "done";
  const hasLinkedCards = candidates.some((trade) => linkedIds.includes(trade.id));
  const scopedAccount = accountId ? accounts.accounts.find((account) => account.id === accountId) ?? null : null;
  const defaultCents = Math.round(prefs.riskBudgetUsd * 100);
  const rBasisText = prefs.shield ? null : scopedAccount
    ? (isValidRSizeCents(scopedAccount.r_size_cents) ? `1R ${fmtRUsd(scopedAccount.r_size_cents)}` : `1R ${fmtRUsd(defaultCents)} default`)
    : `default 1R ${fmtRUsd(defaultCents)}`;

  // UX-70: the PNG is encoded as soon as the sheet opens or an input changes, so the Share tap has a Blob ready.
  const orientation = prefs.reviewCardOrientation;
  // The app's Shield always wins: with Shield on, the share sheet hides dollars and contract counts too.
  const exportShield = prefs.shield || exportShieldPick;
  const cardShield = shareOpen ? exportShield : prefs.shield;
  const snapKeys = linkedIds.map((id) => (snapshots[snapshotKey(id, exportShield)] ? "1" : "0")).join("");
  const shareKey = `${date}|${orientation}|${exportShield ? 1 : 0}|${linkedIds.join(",")}|${snapKeys}`;
  const readyShare = shareOpen && encoded?.key === shareKey ? encoded : null;
  useEffect(() => {
    if (!shareOpen) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    const shareTrades = linkedIds.map((id) => byId.get(id)).filter((trade): trade is TradeRecord => Boolean(trade && !trade.is_sample));
    const picked: DaySheetSnapshots = {};
    for (const trade of shareTrades) picked[trade.id] = snapshots[snapshotKey(trade.id, exportShield)] ?? null;
    const model = buildDaySheetModel(date, shareTrades, orientation, exportShield, { accounts: accounts.accounts, prefs, zone: prefs.timeZone });
    encodeDaySheet(model, picked).then(
      (blob) => {
        if (cancelled || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setEncoded({ key: shareKey, blob, url: objectUrl, width: model.width, height: model.height });
      },
      () => { if (!cancelled) { setEncoded(null); setShareError(true); } },
    );
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [shareOpen, shareKey, exportShield, orientation, linkedIds, byId, snapshots, date, accounts.accounts, prefs, shareRetry]);
  // Escape closes the Share day sheet, as SessionReview and CloseTradeSheet do.
  useEffect(() => {
    if (!shareOpen) return;
    shareDialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setShareOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shareOpen]);
  useEffect(() => {
    if (shareOpen) return;
    shareTriggerRef.current?.focus();
  }, [shareOpen]);
  // The tap calls navigator.share (or the download link) synchronously: the file is already encoded.
  const shareDay = () => {
    if (!readyShare) return;
    const name = daySheetFileName(date, orientation);
    const file = new File([readyShare.blob], name, { type: "image/png" });
    if (typeof navigator.share === "function" && navigator.canShare?.({ files: [file] })) {
      navigator.share({ files: [file] }).catch(() => undefined);
      return;
    }
    const url = URL.createObjectURL(readyShare.blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const toggleLink = (id: string) => {
    const next = storedIds.includes(id) ? storedIds.filter((item) => item !== id) : [...storedIds, id];
    if (review) save({ trade_ids: next });
    else setDraftIds(next);
  };
  const addPoint = (kind: ReviewPointKind, text: string, tradeId: string | null) => {
    const point: ReviewPoint = { id: newPointId(), kind, text: text.trim().slice(0, DAILY_REVIEW_LIMITS.pointText), trade_id: tradeId };
    if (point.text) save({ points: [...points, point] });
    setAdding(null);
  };
  const removePoint = (id: string) => save({ points: points.filter((point) => point.id !== id) });
  const toggleDone = () => save({ status: done ? "draft" : "done" });
  // Q-4: marks the linked trades only; the day's status is separate. Undo restores each trade's own previous status.
  const markReviewed = () => {
    const { count, undo } = markLinkedTradesReviewed(unreviewed, (id, status) => updateTrade(id, { review_status: status }));
    showToast(`Marked ${count} trades reviewed`, { label: "Undo", run: undo });
  };

  return (
    <div className="page day-review" style={{ maxWidth: 720 }}>
      <DayReviewScopeBar scope={scope} accounts={accounts.accounts} today={today} timeZone={prefs.timeZone}
        practiceSession={sessions.find((pass) => pass.id === passId)} practiceSessions={sessions}
        recordedAt={review?.recorded_at} onChange={(next) => router.replace(dayReviewHref(next))} />
      <DayReviewConnectionStatus saveState={saveState} retryMessage={saveRetryMessage} onRetry={() => { void retrySave(); }} />
      {review && linkedIds.length < storedIds.length && <p role="status">Some saved trade links are outside this scope or unavailable. They are kept in the record.</p>}
      <fieldset disabled={!canSave} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <legend className="sr-only">Review editor</legend>

      <p className="day-review-summary num">
        {totals.tradeCount} {totals.tradeCount === 1 ? "trade" : "trades"} · {totals.formattedNetR} net · rules {formatRateWithCount(totals.rulesFollowed, totals.rulesTotal)}{totals.closedTradeCount > 0 ? ` · win ${formatRateWithCount(totals.winCount, totals.closedTradeCount)}` : ""} · From your journal · gross
        {rBasisText ? ` · ${rBasisText}` : ""}
        {!prefs.shield && totals.formattedNetMoney ? ` · ${totals.formattedNetMoney}` : ""}
      </p>

      {newTradeIds.length > 0 && (
        <div className="day-review-banner" role="status">
          <span>{newTradeIds.length === 1 ? "1 new trade for this day" : `${newTradeIds.length} new trades for this day`}: Add {newTradeIds.length === 1 ? "it" : "them"}?</span>
          <button type="button" className="btn-secondary" style={{ minHeight: 44 }} onClick={() => save({ trade_ids: [...storedIds, ...newTradeIds] })}>Add</button>
        </div>
      )}

      {hasLinkedCards && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 12 }}>
          <div className="day-review-orientation" role="group" aria-label="Review card orientation" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {ORIENTATIONS.map(([value, label]) => (
              <button key={value} type="button" aria-pressed={orientation === value} className={orientation === value ? "btn-primary" : "btn-secondary"} style={{ minHeight: 44 }} onClick={() => setPrefs({ reviewCardOrientation: value })}>{label}</button>
            ))}
          </div>
          <DayReviewIndicatorBar prefs={prefs} showLevels={showLevels} onToggleLevels={() => setShowLevels((v) => !v)} />
        </div>
      )}

      <section className="day-review-trades" data-slot="review-cards" aria-label="Trades this day" data-guide="day-trades">
        <ReviewCardStyles />
        {candidates.length === 0 && <p className="day-review-empty">No trades logged for this session. A day without trades is still a review — write what you saw.</p>}
        {candidates.length > 0 && !hasLinkedCards && <p className="day-review-empty">No trades linked to this review yet. Check any trade below to include it.</p>}
        <div className="review-card-grid" data-orientation={orientation}>
          {candidates.filter((trade) => linkedIds.includes(trade.id)).map((trade) => (
            <div key={trade.id} className="day-review-cell">
              <label className="day-review-check" style={{ minHeight: 44, display: "flex", alignItems: "center", gap: 8 }}>
                <input type="checkbox" checked onChange={() => toggleLink(trade.id)} aria-label={`Unlink ${trade.symbol} ${formatListTime(trade.entry_time, prefs.timeZone)}`} />
                <span className="muted">Linked to this day</span>
              </label>
              <ReviewCard trade={trade} orientation={orientation} shield={cardShield} zone={prefs.timeZone} showLevels={showLevels} onSnapshotReady={onSnapshotReady} />
            </div>
          ))}
        </div>
        <ul className="day-review-list">
          {candidates.filter((trade) => !linkedIds.includes(trade.id)).map((trade) => (
            <li key={trade.id} className="day-review-row is-unlinked">
              <label className="day-review-check" style={{ minHeight: 44, minWidth: 44, display: "inline-flex", alignItems: "center" }}>
                <input type="checkbox" checked={false} onChange={() => toggleLink(trade.id)} aria-label={`Link ${trade.symbol} ${formatListTime(trade.entry_time, prefs.timeZone)}`} />
              </label>
              <Link className="day-review-link" href={`/trades/${trade.id}`}>
                <strong>{trade.symbol}</strong>
                <span className={`direction ${trade.direction === "LONG" ? "long" : "short"}`}>{trade.direction}</span>
                <span className="muted">{formatListTime(trade.entry_time, prefs.timeZone)}</span>
                {trade.is_sample && <span className="muted">sample</span>}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="day-review-plans" aria-label="Plans today" data-guide="day-plans">
        <div className="day-review-plans-head">
          <h2>Session plans</h2>
          {!passId && <Link href={`/?date=${date}`}>Open day →</Link>}
        </div>
        {dayPlans.length > 0 ? (
          <ul>
            {dayPlans.map((plan) => (
              <li key={plan.id} className="day-review-plan-item">
                <span><strong>{plan.name}</strong>{plan.bias ? <span className="muted"> · {plan.bias}</span> : null}<span className="muted num"> · {plan.levels.length} {plan.levels.length === 1 ? "level" : "levels"}</span></span>
                {plan.observations && <span className="muted">{plan.observations}</span>}
                {plan.lesson && <span className="muted">Lesson: {plan.lesson}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="day-review-empty">No plans in this review scope.</p>
        )}
      </section>

      <p className="day-review-hr1-hint">Commentary only: write reasoning, mistakes, and lessons — no prices, stop distances, risk, or R.</p>

      {POINT_GROUPS.map((group) => (
        <DayReviewPointGroup
          key={group.kind}
          title={group.title}
          placeholder={group.placeholder}
          points={points.filter((point) => point.kind === group.kind)}
          trades={linkedTrades}
          timeZone={prefs.timeZone}
          open={adding === group.kind}
          onOpen={() => setAdding(group.kind)}
          onCancel={() => setAdding(null)}
          onAdd={(text, tradeId) => addPoint(group.kind, text, tradeId)}
          onRemove={removePoint}
        />
      ))}

      <section className="day-review-lesson" data-guide="day-lesson">
        <label>
          <span>{passId ? "Lesson for the next pass" : "Lesson for tomorrow"}</span>
          <textarea
            value={lessonDraft}
            maxLength={DAILY_REVIEW_LIMITS.lesson}
            rows={3}
            onChange={(event) => setLessonDraft(event.target.value)}
            onBlur={() => { if (lessonDraft !== (review?.lesson ?? "")) save({ lesson: lessonDraft }); }}
            placeholder="One lesson for the next session (commentary only — no prices, size, or R)"
          />
        </label>
        <small className="num">{saveState === "idle" ? "Commentary only · no prices or R · " : `${saveText} · `}{lessonDraft.length}/{DAILY_REVIEW_LIMITS.lesson}</small>
      </section>

      <div className="day-review-actions" data-guide="day-done">
        <button type="button" className="btn-primary" style={{ minHeight: 44 }} aria-pressed={done} onClick={toggleDone}>
          {passId ? (done ? "✓ Pass reviewed" : "Complete pass review") : (done ? "✓ Done for the day" : "Done for the day")}
        </button>
        {unreviewed.length > 0 && (
          <button type="button" className="btn-secondary" style={{ minHeight: 44 }} onClick={markReviewed}>
            Also mark {unreviewed.length} linked trades reviewed
          </button>
        )}
        <button ref={shareTriggerRef} type="button" className="btn-secondary" style={{ minHeight: 44 }} onClick={() => { setShareError(false); setShareOpen(true); }} disabled={shareOpen}>Share day</button>
      </div>

      {shareOpen && (
        <section ref={shareDialogRef} tabIndex={-1} className="day-share-sheet" role="dialog" aria-modal="true" aria-labelledby="day-share-title" style={SHEET_STYLE}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong id="day-share-title">Share day</strong>
            <button type="button" className="btn-ghost" style={{ minHeight: 44, minWidth: 44 }} aria-label="Close share day" onClick={() => setShareOpen(false)}>Close</button>
          </div>
          <label style={{ minHeight: 44, display: "flex", alignItems: "center", gap: 8 }}>
            <input type="checkbox" checked={exportShield} disabled={prefs.shield} onChange={(event) => setExportShield(event.target.checked)} />
            <span>Shield: hide dollars and contract size</span>
          </label>
          {shareError && <p role="alert">The day sheet could not be prepared. Try again.</p>}
          {readyShare
            ? <Image src={readyShare.url} width={readyShare.width} height={readyShare.height} unoptimized alt={`Day sheet for ${date}`} style={{ width: "100%", height: "auto", borderRadius: 12 }} />
            : <p className="muted" role="status">{shareError ? "Image preparation failed." : "Preparing the image…"}</p>}
          {shareError && <button type="button" className="btn-secondary" style={{ minHeight: 44 }} onClick={() => { setShareError(false); setShareRetry((value) => value + 1); }}>Retry image preparation</button>}
          <button type="button" className="btn-primary" style={{ minHeight: 44 }} disabled={!readyShare} onClick={shareDay}>Share image</button>
        </section>
      )}
      </fieldset>
    </div>
  );
}
