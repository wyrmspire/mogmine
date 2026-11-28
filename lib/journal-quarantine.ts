import { buildBackup } from "./journal-backup.ts";

const QUARANTINE_KEY = "mogmine-trades-quarantine-v1";
const RAW_RECOVERY_KEY = "mogmine-trades-raw-recovery-v1";

/** Keep even an unreadable quarantine payload available as a raw string. */
export function readQuarantine(): unknown[] {
  const raw = localStorage.getItem(QUARANTINE_KEY);
  if (raw === null) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [raw];
  }
}

/** Merge records by exact JSON representation, preserving their original values. */
export function mergeQuarantine(existing: unknown[], records: unknown[]) {
  const merged = [...existing];
  const seen = new Set(merged.map((record) => JSON.stringify(record)));
  for (const record of records) {
    const key = JSON.stringify(record);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(record);
    }
  }
  return merged;
}

/** Persist the byte-for-byte source payload and the separate recovery records. */
export function preserveQuarantine(raw: string, records: unknown[], existing: unknown[]) {
  const merged = mergeQuarantine(mergeQuarantine(existing, readQuarantine()), records);
  if (localStorage.getItem(RAW_RECOVERY_KEY) === null) localStorage.setItem(RAW_RECOVERY_KEY, raw);
  localStorage.setItem(QUARANTINE_KEY, JSON.stringify(merged));
  return merged;
}

export function writeQuarantine(records: unknown[]) {
  localStorage.setItem(QUARANTINE_KEY, JSON.stringify(records));
}

export function getJournalRecoveryNotice({ hydrated, quarantined, quarantineWriteBlocked }: {
  hydrated: boolean;
  quarantined: unknown[];
  quarantineWriteBlocked: boolean;
}) {
  return hydrated && quarantined.length ? { count: quarantined.length, writesBlocked: quarantineWriteBlocked } : null;
}

export function buildQuarantineExport(records: unknown[]) {
  return { ...buildBackup([]), quarantined: records };
}
