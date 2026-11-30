// Pure journal read scope. An explicit selection can combine environments for split reporting.
import { accountEnvironment, defaultAccountId, isArchivedAccount, isPracticeAccount } from "./accounts.ts";
import type { TradingAccount } from "./accounts.ts";
import type { TradeRecord } from "./trades.ts";

export type AccountView = "real" | "practice" | "all" | readonly string[];

export const DEFAULT_ACCOUNT_VIEW: AccountView = "real";

const MAX_IDS = 50;

type AccountLike = Pick<TradingAccount, "id" | "mode" | "environment">;
type AccountLinked = Pick<TradeRecord, "account_id">;

/** Invalid presets use the caller's default. Explicit lists, including empty lists, stay explicit. */
export function sanitizeAccountView(raw: unknown, fallback: AccountView = DEFAULT_ACCOUNT_VIEW): AccountView {
  if (raw === "real" || raw === "practice" || raw === "all") return raw;
  if (!Array.isArray(raw)) return fallback;
  const ids = raw.filter((id): id is string => typeof id === "string" && id.trim() !== "");
  return [...new Set(ids)].slice(0, MAX_IDS);
}

export type ResolvedAccountView =
  | { kind: "real" | "practice" | "all"; ids: null }
  | { kind: "some"; ids: ReadonlySet<string> };

export type DetailedAccountView = ResolvedAccountView & {
  droppedIds: string[];
  /** The explicit selection has no remaining accounts. */
  allCleared: boolean;
};

/** Preserve empty scopes and keep archived accounts selectable for their history. */
export function resolveAccountViewDetailed(view: AccountView, accounts: readonly AccountLike[]): DetailedAccountView {
  if (typeof view === "string") return { kind: view, ids: null, droppedIds: [], allCleared: false };
  const known = new Set(accounts.map((account) => account.id));
  const ids = new Set<string>();
  const droppedIds: string[] = [];
  for (const id of new Set(view)) {
    if (known.has(id)) ids.add(id);
    else droppedIds.push(id);
  }
  return { kind: "some", ids, droppedIds, allCleared: ids.size === 0 };
}

export function resolveAccountView(view: AccountView, accounts: readonly AccountLike[]): ResolvedAccountView {
  const resolved = resolveAccountViewDetailed(view, accounts);
  return resolved.kind === "some" ? { kind: "some", ids: resolved.ids } : { kind: resolved.kind, ids: null };
}

export interface SplitTrades<T> { trading: T[]; practice: T[]; unassigned: T[] }

function environmentById(accounts: readonly AccountLike[]) {
  return new Map(accounts.map((account) => [account.id, accountEnvironment(account)]));
}

/** Preserve journal order within each group. Missing accounts are unassigned for reporting. */
export function splitTradesByEnvironment<T extends AccountLinked>(trades: readonly T[], accounts: readonly AccountLike[]): SplitTrades<T> {
  const environments = environmentById(accounts);
  const split: SplitTrades<T> = { trading: [], practice: [], unassigned: [] };
  for (const trade of trades) {
    const environment = trade.account_id == null ? undefined : environments.get(trade.account_id);
    split[environment ?? "unassigned"].push(trade);
  }
  return split;
}

/** Whether one trade is in the view. */
export function inAccountView(trade: AccountLinked, accounts: readonly AccountLike[], view: AccountView): boolean {
  return tradeMatcher(accounts, view)(trade);
}

function tradeMatcher(accounts: readonly AccountLike[], view: AccountView) {
  const resolved = resolveAccountView(view, accounts);
  if (resolved.kind === "all") return () => true;
  if (resolved.kind === "some") {
    return (trade: AccountLinked) => trade.account_id != null && resolved.ids.has(trade.account_id);
  }
  const environments = environmentById(accounts);
  const environment = resolved.kind === "practice" ? "practice" : "trading";
  return (trade: AccountLinked) => trade.account_id == null
    ? environment === "trading" // Preserve genuinely unassigned journal entries in the legacy Real view.
    : environments.get(trade.account_id) === environment;
}

/** The trades in the view, in their original order. */
export function filterToAccountView<T extends AccountLinked>(
  trades: readonly T[], accounts: readonly AccountLike[], view: AccountView,
): T[] {
  return trades.filter(tradeMatcher(accounts, view));
}

/** True when the view permits Practice trades. */
export function viewIncludesReplay(view: AccountView, accounts: readonly AccountLike[]): boolean {
  const resolved = resolveAccountView(view, accounts);
  if (resolved.kind === "practice") return true;
  if (resolved.kind === "all") return accounts.some(isPracticeAccount);
  if (resolved.kind === "real") return false;
  return accounts.some((account) => resolved.ids?.has(account.id) && isPracticeAccount(account));
}

/** Short name for the header button. */
export function accountViewLabel(view: AccountView, accounts: readonly (AccountLike & Pick<TradingAccount, "name">)[]): string {
  const resolved = resolveAccountView(view, accounts);
  if (resolved.kind === "all") return "All accounts";
  if (resolved.kind === "real") return "All real accounts";
  if (resolved.kind === "practice") return "All practice accounts";
  const chosen = accounts.filter((account) => resolved.ids?.has(account.id));
  return chosen.length === 1 ? chosen[0].name : `${chosen.length} accounts`;
}

/** Read-only representative for account cards and display sizing. Use resolveActiveWriteAccount for recording. */
export function primaryViewAccount(
  view: AccountView, accounts: readonly TradingAccount[], trades: readonly TradeRecord[],
): TradingAccount | null {
  const resolved = resolveAccountView(view, accounts);
  if (resolved.kind === "some" && resolved.ids.size === 1) {
    return accounts.find((account) => resolved.ids.has(account.id)) ?? null;
  }
  const pool = accounts.filter((account) => {
    if (isArchivedAccount(account)) return false;
    if (resolved.kind === "some") return resolved.ids.has(account.id);
    return resolved.kind === "all" || isPracticeAccount(account) === (resolved.kind === "practice");
  });
  const id = defaultAccountId(pool, trades);
  return pool.find((account) => account.id === id) ?? null;
}

/** Toggling the final ID is an explicit empty selection. Preset changes are separate actions. */
export function toggleAccountInView(view: AccountView, id: string, accounts: readonly AccountLike[]): AccountView {
  const current = typeof view === "string" ? [] : view;
  if (current.includes(id)) return current.filter((item) => item !== id);
  return accounts.some((account) => account.id === id) ? [...current, id] : view;
}
