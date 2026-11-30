// The account view: which accounts the app is looking at right now. One choice, kept in prefs, that Today, Feed,
// Review and Add Trade all follow. Pure, no React.
//
//   "real"  every account except Pretend / Replay ones, plus trades with no account (the default)
//   "all"   every account, practice included
//   [ids]   just these accounts, one or several combined, practice or not
import { defaultAccountId, isReplayAccount } from "./accounts.ts";
import type { TradingAccount } from "./accounts.ts";
import type { TradeRecord } from "./trades.ts";

export type AccountView = "real" | "all" | readonly string[];

export const DEFAULT_ACCOUNT_VIEW: AccountView = "real";

const MAX_IDS = 50;

/** Validate a stored view. Anything unknown or empty means the default. */
export function sanitizeAccountView(raw: unknown): AccountView {
  if (raw === "all") return "all";
  if (!Array.isArray(raw)) return DEFAULT_ACCOUNT_VIEW;
  const ids = [...new Set(raw.filter((id): id is string => typeof id === "string" && id.trim() !== "").map((id) => id.slice(0, 200)))];
  return ids.length ? ids.slice(0, MAX_IDS) : DEFAULT_ACCOUNT_VIEW;
}

type AccountLike = Pick<TradingAccount, "id" | "mode">;

export interface ResolvedAccountView {
  kind: "real" | "all" | "some";
  /** The chosen accounts' ids for `some`; null otherwise. */
  ids: ReadonlySet<string> | null;
}

/**
 * The view as it applies to the accounts that exist now. Chosen accounts that were deleted are dropped; when none is
 * left the view falls back to the default rather than showing nothing.
 */
export function resolveAccountView(view: AccountView, accounts: readonly AccountLike[]): ResolvedAccountView {
  if (view === "all") return { kind: "all", ids: null };
  if (view === "real") return { kind: "real", ids: null };
  const known = new Set(accounts.map((account) => account.id));
  const ids = new Set(view.filter((id) => known.has(id)));
  return ids.size ? { kind: "some", ids } : { kind: "real", ids: null };
}

/** Whether one trade is in the view. */
export function inAccountView(trade: Pick<TradeRecord, "account_id">, accounts: readonly AccountLike[], view: AccountView): boolean {
  return tradeMatcher(accounts, view)(trade);
}

function tradeMatcher(accounts: readonly AccountLike[], view: AccountView) {
  const resolved = resolveAccountView(view, accounts);
  if (resolved.kind === "all") return () => true;
  if (resolved.kind === "some") {
    const ids = resolved.ids as ReadonlySet<string>;
    return (trade: Pick<TradeRecord, "account_id">) => trade.account_id != null && ids.has(trade.account_id);
  }
  const replay = new Set(accounts.filter(isReplayAccount).map((account) => account.id));
  return (trade: Pick<TradeRecord, "account_id">) => trade.account_id == null || !replay.has(trade.account_id);
}

/** The trades in the view, in their original order. */
export function filterToAccountView<T extends Pick<TradeRecord, "account_id">>(
  trades: readonly T[], accounts: readonly AccountLike[], view: AccountView,
): T[] {
  const matches = tradeMatcher(accounts, view);
  return trades.filter(matches);
}

/** True when the view can contain practice (Pretend / Replay) trades. */
export function viewIncludesReplay(view: AccountView, accounts: readonly AccountLike[]): boolean {
  const resolved = resolveAccountView(view, accounts);
  if (resolved.kind === "all") return accounts.some(isReplayAccount);
  if (resolved.kind === "real") return false;
  return accounts.some((account) => resolved.ids?.has(account.id) && isReplayAccount(account));
}

/** Short name for the header button. */
export function accountViewLabel(view: AccountView, accounts: readonly Pick<TradingAccount, "id" | "mode" | "name">[]): string {
  const resolved = resolveAccountView(view, accounts);
  if (resolved.kind === "all") return "All accounts";
  if (resolved.kind === "real") return "All real accounts";
  const chosen = accounts.filter((account) => resolved.ids?.has(account.id));
  return chosen.length === 1 ? chosen[0].name : `${chosen.length} accounts`;
}

/**
 * The one account a screen uses where it needs a single one (Today's account card and 1R, the default for a new
 * trade): the chosen account when there is one, else the account used last among those in the view.
 */
export function primaryViewAccount(
  view: AccountView, accounts: TradingAccount[], trades: TradeRecord[],
): TradingAccount | null {
  const active = accounts.filter((account) => !account.archived);
  const resolved = resolveAccountView(view, accounts);
  let pool: TradingAccount[];
  if (resolved.kind === "some") {
    pool = accounts.filter((account) => resolved.ids?.has(account.id));
    const open = pool.filter((account) => !account.archived);
    if (open.length) pool = open;
    if (pool.length === 1) return pool[0];
  } else if (resolved.kind === "real") {
    const live = active.filter((account) => !isReplayAccount(account));
    pool = live.length ? live : active;
  } else {
    pool = active;
  }
  const id = defaultAccountId(pool, trades) ?? pool[0]?.id ?? null;
  return accounts.find((account) => account.id === id) ?? null;
}

/** Toggle one account in or out of a combined view. Removing the last one goes back to the default. */
export function toggleAccountInView(view: AccountView, id: string, accounts: readonly AccountLike[]): AccountView {
  const resolved = resolveAccountView(view, accounts);
  const current = resolved.kind === "some" ? [...(resolved.ids as ReadonlySet<string>)] : [];
  const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
  return next.length ? next : DEFAULT_ACCOUNT_VIEW;
}
