// Canonical named screen states and recovery descriptors (RM-B9, DS-11).
// Pure module shared across screens and source-contract tests: zero DOM or browser globals.

export const SCREEN_STATE_KINDS = [
  "loading",
  "empty",
  "filtered_empty",
  "offline",
  "error",
  "recovery",
  "caught_up",
] as const;

export type ScreenStateKind = (typeof SCREEN_STATE_KINDS)[number];

export const RECOVERY_ACTION_KINDS = [
  "retry",
  "reset_filters",
  "add_trade",
  "open_tools",
] as const;

export type RecoveryActionKind = (typeof RECOVERY_ACTION_KINDS)[number];
export type ScreenStateRole = "status" | "alert";
export type ScreenStateLive = "polite" | "assertive";

export interface ScreenStateDescriptor {
  kind: ScreenStateKind;
  title: string;
  body: string;
  role: ScreenStateRole;
  ariaLive: ScreenStateLive;
  actionKind?: RecoveryActionKind;
  actionLabel?: string;
  actionHref?: string;
}

export interface ScreenStateOverrides {
  title?: string;
  body?: string;
  role?: ScreenStateRole;
  ariaLive?: ScreenStateLive;
  actionKind?: RecoveryActionKind | null;
  actionLabel?: string;
  actionHref?: string;
}

export const RECOVERY_ACTION_LABELS: Readonly<Record<RecoveryActionKind, string>> = {
  retry: "Retry",
  reset_filters: "Clear filters",
  add_trade: "＋ Add a trade",
  open_tools: "Open Tools",
};

export const SCREEN_STATE_DEFAULTS: Readonly<Record<ScreenStateKind, ScreenStateDescriptor>> = {
  loading: {
    kind: "loading",
    title: "Loading…",
    body: "Reading saved records on this device.",
    role: "status",
    ariaLive: "polite",
  },
  empty: {
    kind: "empty",
    title: "Nothing here yet",
    body: "Log a trade to get started.",
    role: "status",
    ariaLive: "polite",
    actionKind: "add_trade",
    actionLabel: RECOVERY_ACTION_LABELS.add_trade,
  },
  filtered_empty: {
    kind: "filtered_empty",
    title: "Nothing matches these filters",
    body: "No items fit the active filters yet.",
    role: "status",
    ariaLive: "polite",
    actionKind: "reset_filters",
    actionLabel: RECOVERY_ACTION_LABELS.reset_filters,
  },
  offline: {
    kind: "offline",
    title: "Offline mode",
    body: "Saved data on this device remains available. Remote updates will recover when you reconnect.",
    role: "status",
    ariaLive: "polite",
    actionKind: "retry",
    actionLabel: RECOVERY_ACTION_LABELS.retry,
  },
  error: {
    kind: "error",
    title: "Something could not load",
    body: "Your saved journal was not changed. Retry when ready.",
    role: "alert",
    ariaLive: "assertive",
    actionKind: "retry",
    actionLabel: RECOVERY_ACTION_LABELS.retry,
  },
  recovery: {
    kind: "recovery",
    title: "Recovery needed",
    body: "Some stored records could not be loaded automatically. Open Tools to export or restore them.",
    role: "alert",
    ariaLive: "assertive",
    actionKind: "open_tools",
    actionLabel: RECOVERY_ACTION_LABELS.open_tools,
    actionHref: "/tune",
  },
  caught_up: {
    kind: "caught_up",
    title: "All caught up",
    body: "Everything in this view has been reviewed.",
    role: "status",
    ariaLive: "polite",
  },
};

export function resolveScreenState(
  kind: ScreenStateKind,
  overrides: ScreenStateOverrides = {},
): ScreenStateDescriptor {
  const base = SCREEN_STATE_DEFAULTS[kind];
  const role = overrides.role ?? base.role;
  const ariaLive = overrides.ariaLive ?? (role === "alert" ? "assertive" : "polite");
  const actionKind = overrides.actionKind === null ? undefined : (overrides.actionKind ?? base.actionKind);
  const actionLabel = actionKind
    ? (overrides.actionLabel ?? (actionKind === base.actionKind ? base.actionLabel : RECOVERY_ACTION_LABELS[actionKind]))
    : overrides.actionLabel;
  const actionHref = overrides.actionHref ?? (actionKind === "open_tools" ? "/tune" : base.actionHref);

  return {
    kind,
    title: overrides.title?.trim() ? overrides.title : base.title,
    body: overrides.body?.trim() ? overrides.body : base.body,
    role,
    ariaLive,
    ...(actionKind ? { actionKind } : {}),
    ...(actionLabel ? { actionLabel } : {}),
    ...(actionHref ? { actionHref } : {}),
  };
}

export function isAlertScreenState(kind: ScreenStateKind): boolean {
  return SCREEN_STATE_DEFAULTS[kind].role === "alert";
}
