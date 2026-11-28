"use client";

import { useEffect } from "react";
import {
  dismissStorageEvictionWarning,
  hydrateStoragePersist,
  shouldWarnLocalEviction,
  useStoragePersistState,
} from "@/lib/storage-persist";
import type { StoragePersistStatus } from "@/lib/storage-persist";

export interface StoragePersistRowProps {
  syncEnabled: boolean;
}

function describeStatus(syncEnabled: boolean, status: StoragePersistStatus, standalonePwa: boolean): {
  label: string;
  detail: string;
  tone?: "ok" | "warn";
} {
  if (syncEnabled) {
    return {
      label: "Cloud synced",
      detail: "Trades and settings sync to your account; this browser keeps a local cache.",
      tone: "ok",
    };
  }
  if (status === "persisted") {
    return {
      label: "Persisted",
      detail: "This browser marked local storage as persistent so your journal stays on this device.",
      tone: "ok",
    };
  }
  if (status === "best-effort") {
    return {
      label: "Best-effort",
      detail: standalonePwa
        ? "Running from your Home Screen. Storage is best-effort; export periodic backups."
        : "Browser storage is best-effort and may be cleared after inactivity or low device space.",
      tone: "warn",
    };
  }
  if (status === "unsupported") {
    return {
      label: "Unsupported",
      detail: "This browser does not report persistent storage; export periodic backups to keep a copy.",
      tone: "warn",
    };
  }
  return {
    label: "Checking storage…",
    detail: "Checking whether this browser grants persistent local storage…",
  };
}

export function StoragePersistRow({ syncEnabled }: StoragePersistRowProps) {
  const storage = useStoragePersistState();

  useEffect(() => {
    if (storage.status === "unknown") {
      void hydrateStoragePersist();
    }
  }, [storage.status]);

  const info = describeStatus(syncEnabled, storage.status, storage.standalonePwa);
  const showWarning = shouldWarnLocalEviction({
    status: storage.status,
    syncEnabled,
    standalonePwa: storage.standalonePwa,
    dismissed: storage.dismissed,
  });

  const chipColor =
    info.tone === "ok"
      ? "var(--profit-text)"
      : info.tone === "warn"
        ? "var(--warn-amber)"
        : undefined;

  return (
    <section
      className="specular-card card-pad"
      aria-label="Browser storage persistence"
      aria-live="polite"
      style={{ marginTop: 10 }}
    >
      <div className="card-head" style={{ marginBottom: 6 }}>
        <b>Device storage</b>
        <span
          className="tag-chip"
          data-status={syncEnabled ? "cloud-synced" : storage.status}
          style={chipColor ? { color: chipColor } : undefined}
        >
          {info.label}
        </span>
      </div>

      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        {info.detail}
      </p>

      {showWarning && (
        <div className="banner warn" role="status" style={{ margin: "10px 0 0" }}>
          <span>
            iOS Safari can purge local script storage after 7 days without a visit. Sign in to sync your
            journal, or tap Share → Add to Home Screen to keep data on this device.
          </span>
          <button
            type="button"
            style={{ minHeight: 44, minWidth: 44 }}
            aria-label="Dismiss local storage warning"
            onClick={dismissStorageEvictionWarning}
          >
            Dismiss
          </button>
        </div>
      )}
    </section>
  );
}
