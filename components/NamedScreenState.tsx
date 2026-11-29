"use client";

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { resolveScreenState } from "@/lib/screen-states";
import type { RecoveryActionKind, ScreenStateKind, ScreenStateRole } from "@/lib/screen-states";

const TOUCH: CSSProperties = { minHeight: 44, minWidth: 44 };
const LINK_STYLE: CSSProperties = { ...TOUCH, display: "inline-flex", alignItems: "center", justifyContent: "center" };

export interface NamedScreenAction {
  label: string;
  onClick?: () => void;
  href?: string;
  ariaLabel?: string;
  variant?: "primary" | "secondary";
  disabled?: boolean;
}

export interface NamedScreenStateProps {
  kind: ScreenStateKind;
  variant?: "card" | "banner";
  title?: string;
  body?: string;
  role?: ScreenStateRole;
  actionKind?: RecoveryActionKind | null;
  actionLabel?: string;
  actionHref?: string;
  actionAriaLabel?: string;
  actionVariant?: "primary" | "secondary";
  actionDisabled?: boolean;
  onAction?: () => void;
  secondaryAction?: NamedScreenAction;
  skeletonCount?: number;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

function renderAction(action: NamedScreenAction) {
  const cls = action.variant === "primary" ? "btn-primary" : "btn-secondary";
  if (action.href && !action.onClick) {
    return <Link className={cls} style={LINK_STYLE} href={action.href} aria-label={action.ariaLabel}>{action.label}</Link>;
  }
  if (!action.onClick) return null;
  return (
    <button type="button" className={cls} style={TOUCH} disabled={action.disabled} aria-label={action.ariaLabel} onClick={action.onClick}>
      {action.label}
    </button>
  );
}

export function NamedScreenState({
  kind, variant = "card", title, body, role, actionKind, actionLabel, actionHref, actionAriaLabel,
  actionVariant, actionDisabled, onAction, secondaryAction, skeletonCount = 1, className, style, children,
}: NamedScreenStateProps) {
  const state = resolveScreenState(kind, { title, body, role, actionKind, actionLabel, actionHref });
  const primaryVariant = actionVariant ?? (state.actionKind === "add_trade" || state.actionKind === "retry" ? "primary" : "secondary");
  const primaryNode = state.actionLabel && (onAction || state.actionHref)
    ? renderAction({ label: state.actionLabel, onClick: onAction, href: state.actionHref, ariaLabel: actionAriaLabel, variant: primaryVariant, disabled: actionDisabled })
    : null;
  const secondaryNode = secondaryAction ? renderAction(secondaryAction) : null;
  const hasActions = Boolean(primaryNode || secondaryNode);

  if (variant === "banner") {
    const bannerClass = kind === "error" || kind === "recovery" || kind === "offline" ? "banner warn" : "banner";
    return (
      <div
        className={[bannerClass, className].filter(Boolean).join(" ")}
        role={state.role}
        aria-live={state.ariaLive}
        aria-busy={kind === "loading" ? "true" : undefined}
        data-screen-state={state.kind}
        style={{ margin: "0 0 12px", ...style }}
      >
        <span><strong>{state.title}:</strong> {state.body}</span>
        {hasActions && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {primaryNode}
            {secondaryNode}
          </div>
        )}
      </div>
    );
  }

  return (
    <section
      className={["specular-card empty-state", className].filter(Boolean).join(" ")}
      role={state.role}
      aria-live={state.ariaLive}
      aria-busy={kind === "loading" ? "true" : undefined}
      aria-label={state.title}
      data-screen-state={state.kind}
      style={style}
    >
      <h3>{state.title}</h3>
      <p>{state.body}</p>
      {kind === "loading" && skeletonCount > 0 && (
        <div style={{ marginTop: 14, display: "grid", gap: 8 }} aria-hidden="true">
          {Array.from({ length: skeletonCount }, (_, idx) => <div key={idx} className="skeleton skeleton-row" />)}
        </div>
      )}
      {children}
      {hasActions && <div className="actions">{primaryNode}{secondaryNode}</div>}
    </section>
  );
}
