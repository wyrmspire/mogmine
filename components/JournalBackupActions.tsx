"use client";

export function JournalBackupActions({
  disabled,
  onDownload,
  onImport,
}: {
  disabled: boolean;
  onDownload: () => void;
  onImport: () => void;
}) {
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
        <button type="button" className="btn-primary" style={{ minHeight: 44, minWidth: 44 }} onClick={onDownload} disabled={disabled}>
          Download backup
        </button>
        <button type="button" className="btn-secondary" style={{ minHeight: 44, minWidth: 44 }} onClick={onImport} disabled={disabled}>
          Restore from file
        </button>
    </div>
  );
}
