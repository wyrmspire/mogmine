"use client";

import { NamedScreenState } from "./NamedScreenState";

export function StrategyLabOfflineNotice({ onRetry }: { onRetry?: () => void } = {}) {
  return (
    <NamedScreenState
      kind="offline"
      variant="banner"
      title="Offline mode"
      body="Local recipes and cached bars remain available; archive and history refreshes will recover when you reconnect."
      actionKind={onRetry ? "retry" : "open_tools"}
      actionHref={onRetry ? undefined : "/tune"}
      onAction={onRetry}
    />
  );
}

export function StrategyLabEmptyArchive({ onLoad }: { onLoad: () => void }) {
  return (
    <NamedScreenState
      kind="empty"
      title="MES archive is empty"
      body="No sessions are cached yet. Load the archive to add history for Strategy Lab runs."
      actionKind="retry"
      actionLabel="Load MES Archive"
      actionVariant="primary"
      onAction={onLoad}
      className="sl-card"
    />
  );
}

export function StrategyLabEmptyRecipes({ onLoadStarter }: { onLoadStarter?: () => void } = {}) {
  return (
    <NamedScreenState
      kind="empty"
      title="No recipes yet"
      body="Create a recipe, load the starter recipe, or import a backup to begin."
      actionKind={onLoadStarter ? "add_trade" : "open_tools"}
      actionLabel={onLoadStarter ? "Load starter recipe" : "Open Tools"}
      actionHref={onLoadStarter ? undefined : "/tune"}
      onAction={onLoadStarter}
      className="sl-card"
    />
  );
}

export function StrategyLabFilteredEmpty({ onReset }: { onReset: () => void }) {
  return (
    <NamedScreenState
      kind="filtered_empty"
      title="No recipes match this playbook"
      body="Switch back to All recipes or create a recipe for this playbook."
      actionKind="reset_filters"
      actionLabel="Show all recipes"
      onAction={onReset}
      className="sl-card"
    />
  );
}

export function StrategyLabRunLoading({ done, total }: { done: number; total: number }) {
  return (
    <NamedScreenState
      kind="loading"
      title="Loading run history"
      body={`Loading bars · ${done} of ${total} sessions`}
      skeletonCount={1}
      className="sl-status"
    />
  );
}

export function StrategyLabRunError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <NamedScreenState
      kind="error"
      variant="banner"
      title="Run history error"
      body={`${message} Your saved recipes were not changed.`}
      actionKind="retry"
      actionLabel="Retry"
      onAction={onRetry}
    />
  );
}
