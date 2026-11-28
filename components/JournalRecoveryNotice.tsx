"use client";

import { buildQuarantineExport, getJournalRecoveryNotice } from "@/lib/journal-quarantine";
import type { JournalState } from "@/lib/store";

export function JournalRecoveryNotice({ journal }: { journal: JournalState }) {
  const recovery = getJournalRecoveryNotice(journal);
  if (!recovery) return null;

  const download = () => {
    const payload = buildQuarantineExport(journal.quarantined);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `mogmine-journal-quarantine-${payload.exportedAt.slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section className="specular-card card-pad" aria-label="Journal recovery">
      <p className="muted" role={recovery.writesBlocked ? "alert" : "status"}>
        {recovery.count} malformed journal {recovery.count === 1 ? "record needs" : "records need"} recovery.
        {recovery.writesBlocked
          ? " Browser storage could not save the recovery copy. Journal changes are unsaved until you free space and reload. Export the records first."
          : " These records are kept separately and included in journal backups."}
      </p>
      <button type="button" className="btn-secondary" style={{ minHeight: 44 }} onClick={download}>
        Export quarantined records
      </button>
    </section>
  );
}
