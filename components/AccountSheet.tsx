"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { accountEnvironment, accountPurpose, dollarsToCents, isArchivedAccount } from "@/lib/accounts";
import type { AccountEnvironment, AccountLifecycle, AccountMode, AccountPurpose, DrawdownMode, SimulatedRulesKind, TradingAccount } from "@/lib/accounts";
import { addAccount, updateAccount } from "@/lib/accounts-store";
import { NO_SETUP_ID } from "@/lib/playbooks";
import { usePlaybooks } from "@/lib/playbooks-store";
import { usePrefs } from "@/lib/prefs";
import { DEFAULT_R_SIZE_CENTS } from "@/lib/r-size";
import { showToast } from "@/lib/toast";

const PURPOSES = { eval: "Eval", funded: "Funded", personal: "Personal", sim: "Sim", practice: "Practice" } as const;
const LIFECYCLES = { active: "Active", completed: "Completed", passed: "Passed", breached: "Breached", archived: "Archived" } as const;
const LEGACY_MODE: Record<AccountPurpose, AccountMode> = { eval: "eval", funded: "live", personal: "live", sim: "sim", practice: "replay" };

const DRAWDOWN_MODES: Array<{ value: DrawdownMode; label: string }> = [
  { value: "trailing_eod", label: "Trails the high at each day's close" },
  { value: "trailing", label: "Trails the high after every trade" },
  { value: "static", label: "Fixed below the starting balance" },
];

const R_SIZE_PRESETS = [150, 300, 500, 1000] as const;

const centsText = (cents: number | null) => (cents == null ? "" : (cents / 100).toFixed(2).replace(/\.00$/, ""));
/** 1R in this account is $1 to $100,000 (04 §3.3). Empty means the Default R size applies. */
const R_SIZE_MIN_CENTS = 100;
const R_SIZE_MAX_CENTS = 10_000_000;

const NAME_PLACEHOLDER: Record<AccountPurpose, string> = {
  eval: "Topstep 50K Combine",
  funded: "Topstep 50K Funded",
  personal: "Personal account",
  sim: "Trading simulator",
  practice: "Practice campaign",
};

export interface AccountSheetProps {
  account?: TradingAccount;
  defaultMode?: AccountMode;
  fixedEnvironment?: AccountEnvironment;
  onCreated?: (account: TradingAccount) => void;
  onClose: () => void;
}

export function AccountSheet({ account, defaultMode, fixedEnvironment, onCreated, onClose }: AccountSheetProps) {
  const { shield } = usePrefs();
  const { playbooks } = usePlaybooks();
  const [environment, setEnvironment] = useState(() => account ? accountEnvironment(account) : fixedEnvironment ?? accountEnvironment({ mode: defaultMode }));
  const [purpose, setPurpose] = useState(() => accountPurpose(account ?? { mode: defaultMode }));
  const [simulatedRules, setSimulatedRules] = useState<SimulatedRulesKind>(account?.simulated_rules_kind ?? "none");
  const [lifecycle, setLifecycle] = useState<AccountLifecycle>(account && isArchivedAccount(account) ? "archived" : account?.lifecycle ?? "active");
  const [playbookIds, setPlaybookIds] = useState(() => [...account?.playbook_ids ?? []]);
  const [reps, setReps] = useState(account?.target_reps?.toString() ?? "");
  const [sessions, setSessions] = useState(account?.target_sessions?.toString() ?? "");
  const [name, setName] = useState(account?.name ?? "");
  const [start, setStart] = useState(account ? centsText(account.starting_balance_cents) : "");
  const [maxLoss, setMaxLoss] = useState(centsText(account?.rules.max_loss_cents ?? null));
  const [drawdown, setDrawdown] = useState<DrawdownMode>(account?.rules.drawdown ?? "trailing_eod");
  const [daily, setDaily] = useState(centsText(account?.rules.daily_loss_cents ?? null));
  const [target, setTarget] = useState(centsText(account?.rules.profit_target_cents ?? null));
  const [rSizeText, setRSizeText] = useState(() =>
    account ? centsText(account.r_size_cents) : environment === "practice" ? String(DEFAULT_R_SIZE_CENTS / 100) : "",
  );
  const [submitted, setSubmitted] = useState(false);
  const firstField = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    firstField.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        const fields = dialogRef.current?.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled])");
        if (!fields?.length) return;
        const first = fields[0];
        const last = fields[fields.length - 1];
        if (event.shiftKey ? document.activeElement !== first : document.activeElement !== last) return;
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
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

  const practice = environment === "practice";
  const isNewPractice = !account && practice;
  const effectivePurpose = practice ? "practice" : purpose === "practice" ? "eval" : purpose;
  const campaignTargetError = (value: string) => value.trim() && (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(Number(value)) || Number(value) <= 0)
    ? "Enter a positive whole number or leave it empty" : undefined;

  const rawStartCents = dollarsToCents(start);
  const startCents = isNewPractice && start.trim() === "" ? 0 : rawStartCents;
  const finalName = isNewPractice && name.trim() === "" ? "Practice campaign" : name.trim();

  /** Empty is "no rule"; anything typed must be a positive amount. */
  const optional = (text: string) => (text.trim() === "" ? { cents: null, error: undefined } : (() => {
    const cents = dollarsToCents(text);
    return cents == null || cents <= 0 ? { cents: null, error: "Enter an amount above $0, or leave it empty" } : { cents, error: undefined };
  })());
  const loss = optional(maxLoss);
  const dailyLoss = optional(daily);
  const profit = optional(target);
  const rSizeCents = rSizeText.trim() === "" ? null : dollarsToCents(rSizeText);
  const rSizeError = shield || rSizeText.trim() === "" || (rSizeCents != null && rSizeCents >= R_SIZE_MIN_CENTS && rSizeCents <= R_SIZE_MAX_CENTS)
    ? undefined
    : "Enter an amount from $1 to $100,000, or leave it empty to use the Default R size";
  const errors = {
    rSize: rSizeError,
    name: finalName ? undefined : "Give the account a name",
    start: startCents == null ? "Enter the starting balance" : startCents < 0 ? "The starting balance cannot be below $0" : undefined,
    maxLoss: loss.error,
    daily: dailyLoss.error,
    target: profit.error,
    reps: practice ? campaignTargetError(reps) : undefined,
    sessions: practice ? campaignTargetError(sessions) : undefined,
  };
  const hasErrors = Object.values(errors).some(Boolean);
  const show = (key: keyof typeof errors) => (submitted ? errors[key] : undefined);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setSubmitted(true);
    if (hasErrors || startCents == null) return;
    const nextRSizeCents = shield ? (account ? account.r_size_cents : (practice ? DEFAULT_R_SIZE_CENTS : null)) : rSizeCents;
    const rules = { max_loss_cents: loss.cents, drawdown, daily_loss_cents: dailyLoss.cents, profit_target_cents: profit.cents };
    const fields = {
      name: finalName, starting_balance_cents: startCents, r_size_cents: nextRSizeCents, rules,
      environment, purpose: effectivePurpose, mode: LEGACY_MODE[effectivePurpose],
      simulated_rules_kind: practice ? simulatedRules : "none" as const,
      playbook_ids: playbookIds, target_reps: practice && reps.trim() ? Number(reps) : null,
      target_sessions: practice && sessions.trim() ? Number(sessions) : null,
      lifecycle, archived: lifecycle === "archived",
    } satisfies Partial<TradingAccount>;
    if (account) {
      updateAccount(account.id, fields);
      showToast("Account updated. The total is recalculated from your trades.");
    } else {
      const created = addAccount(fields);
      onCreated?.(created);
      showToast("Account added.");
    }
    onClose();
  };

  const archive = () => {
    if (!account) return;
    const archived = { archived: true, lifecycle: "archived" } as const;
    const previous = { archived: false, lifecycle: account.lifecycle };
    updateAccount(account.id, archived);
    showToast(`${account.name} archived`, { label: "Undo", run: () => updateAccount(account.id, previous) });
    onClose();
  };

  const sheet = (
    <div className="sheet-backdrop" style={{ zIndex: 70 }} role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="sheet" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="account-sheet-title">
        <div className="sheet-head">
          <div>
            <span className="eyebrow">Account</span>
            <h2 id="account-sheet-title">{account ? "Edit account" : "Add an account"}</h2>
            <p>
              {practice ? "Historical practice sessions with their own journal totals." : "Balances are calculated from your journal."}
            </p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">×</button>
        </div>
        <form onSubmit={submit} noValidate>
          <div className="form-grid">
            <label className="field"><span>Environment</span>
              <select value={environment} disabled={!!account || !!fixedEnvironment} onChange={(event) => {
                const next = event.target.value as AccountEnvironment;
                setEnvironment(next);
                if (next === "practice" && !rSizeText.trim()) setRSizeText(String(DEFAULT_R_SIZE_CENTS / 100));
              }}>
                <option value="trading">Trading</option><option value="practice">Practice</option>
              </select>
              {account && <span className="hint">The environment is fixed to keep account history in place.</span>}
            </label>
            <label className="field"><span>Purpose</span>
              <select value={effectivePurpose} disabled={practice} onChange={(event) => setPurpose(event.target.value as AccountPurpose)}>
                {Object.entries(PURPOSES).filter(([value]) => (value === "practice") === practice).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            {practice && (
              <label className="field"><span>Simulated rules</span>
                <select value={simulatedRules} onChange={(event) => setSimulatedRules(event.target.value as SimulatedRulesKind)}>
                  <option value="none">None</option><option value="eval">Eval</option><option value="funded">Funded</option>
                </select>
              </label>
            )}
            <label className="field"><span>Lifecycle</span>
              <select value={lifecycle} onChange={(event) => setLifecycle(event.target.value as AccountLifecycle)}>
                {Object.entries(LIFECYCLES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="field wide"><span>Name {isNewPractice && <i>optional</i>}</span>
              <input ref={firstField} value={name} placeholder={NAME_PLACEHOLDER[effectivePurpose]} aria-invalid={!!show("name")} onChange={(event) => setName(event.target.value)} />
              {show("name") && <span className="error">{show("name")}</span>}
            </label>
            <label className="field"><span>Starting balance ($) {isNewPractice && <i>optional</i>}</span>
              <input className="num" inputMode="decimal" value={start} placeholder={isNewPractice ? "0" : "50000"} aria-invalid={!!show("start")} onChange={(event) => setStart(event.target.value)} />
              {show("start") && <span className="error">{show("start")}</span>}
            </label>
            <label className="field"><span>Profit target ($) <i>optional</i></span>
              <input className="num" inputMode="decimal" value={target} placeholder={practice ? "—" : "3000"} aria-invalid={!!show("target")} onChange={(event) => setTarget(event.target.value)} />
              {show("target") && <span className="error">{show("target")}</span>}
            </label>
            <label className="field"><span>Loss limit ($) <i>optional</i></span>
              <input className="num" inputMode="decimal" value={maxLoss} placeholder={practice ? "—" : "2000"} aria-invalid={!!show("maxLoss")} onChange={(event) => setMaxLoss(event.target.value)} />
              {show("maxLoss") && <span className="error">{show("maxLoss")}</span>}
            </label>
            <label className="field"><span>Daily loss limit ($) <i>optional</i></span>
              <input className="num" inputMode="decimal" value={daily} placeholder={practice ? "—" : "1000"} aria-invalid={!!show("daily")} onChange={(event) => setDaily(event.target.value)} />
              {show("daily") && <span className="error">{show("daily")}</span>}
            </label>
            <div className="field wide">
              <label htmlFor="account-r-size-input"><span>{shield ? "R size" : "R size ($)"} <i>optional</i></span></label>
              {shield ? (
                <input
                  id="account-r-size-input"
                  type="text"
                  value="Hidden"
                  disabled
                  readOnly
                  aria-label="Account R size (hidden while Shield mode is on)"
                  aria-describedby="r-size-hint"
                />
              ) : (
                <>
                  <input
                    id="account-r-size-input"
                    className="num"
                    inputMode="decimal"
                    value={rSizeText}
                    placeholder="300"
                    aria-invalid={!!show("rSize")}
                    aria-describedby="r-size-hint"
                    onChange={(event) => setRSizeText(event.target.value)}
                  />
                  <div className="suggest" role="group" aria-label="Account R size presets" style={{ marginTop: 4 }}>
                    {R_SIZE_PRESETS.map((amount) => (
                      <button
                        key={amount}
                        type="button"
                        className="num"
                        style={{ minHeight: 44, minWidth: 44 }}
                        aria-pressed={rSizeCents === amount * 100}
                        onClick={() => setRSizeText(String(amount))}
                      >
                        ${amount}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <span id="r-size-hint" className="hint">
                {shield
                  ? "1R is your fixed at-least risk unit (rounding up by <1 micro is fine). Existing trades keep their saved R. Turn Shield mode off to view or set the dollar amount."
                  : "1R is your fixed at-least risk unit (rounding up by <1 micro is fine). Existing trades keep their saved R."}
              </span>
              {show("rSize") && <span className="error">{show("rSize")}</span>}
            </div>
            {maxLoss.trim() !== "" && (
              <label className="field wide"><span>How the loss limit moves</span>
                <select value={drawdown} onChange={(event) => setDrawdown(event.target.value as DrawdownMode)}>
                  {DRAWDOWN_MODES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </label>
            )}
            {practice && (
              <>
                <label className="field"><span>Target repetitions <i>optional</i></span>
                  <input inputMode="numeric" value={reps} aria-invalid={!!show("reps")} onChange={(event) => setReps(event.target.value)} />
                  {show("reps") && <span className="error">{show("reps")}</span>}
                </label>
                <label className="field"><span>Target sessions <i>optional</i></span>
                  <input inputMode="numeric" value={sessions} aria-invalid={!!show("sessions")} onChange={(event) => setSessions(event.target.value)} />
                  {show("sessions") && <span className="error">{show("sessions")}</span>}
                </label>
              </>
            )}
            <fieldset className="field wide" style={{ minWidth: 0 }}>
              <legend>Playbooks</legend>
              <div className="chip-row">
                {playbooks.filter((item) => item.id !== NO_SETUP_ID && (!item.archived || playbookIds.includes(item.id))).map((item) => (
                  <button type="button" key={item.id} className="chip" style={{ minHeight: 44 }} aria-pressed={playbookIds.includes(item.id)}
                    onClick={() => setPlaybookIds((ids) => ids.includes(item.id) ? ids.filter((id) => id !== item.id) : [...ids, item.id])}>
                    {item.name}{item.archived ? " (archived)" : ""}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
          <button className="btn-primary btn-block" type="submit" style={{ marginTop: 14 }}>
            {account ? "Save account" : practice ? "Add Practice account" : "Add Trading account"}
          </button>
          {account && !isArchivedAccount(account) && <button type="button" className="btn-danger-ghost btn-block" style={{ marginTop: 8 }} onClick={archive}>Archive this account</button>}
        </form>
      </section>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(sheet, document.body) : sheet;
}
