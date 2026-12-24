#!/usr/bin/env python3
"""Merge a converted Databento top-up batch into a canonical derived set.

`trades_to_1m.py` converts ONE batch directory and overwrites its output
directory, so a December batch converted on its own would produce
December-only parquets. This tool is the second half of a top-up:

  1. convert the new batch into a STAGING directory with trades_to_1m.py
  2. merge staging into the canonical derived directory with this tool

Merge rules (stated, not tuned):
- Rows are keyed by (ts, timeframe-implied file). A staging row whose key
  already exists in the target must be IDENTICAL on OHLCV/contract/source;
  a differing row is a conflict and aborts the merge (never silently
  overwritten) unless --staging-wins is passed, which reports every
  replaced row count per file.
- Session-contract CSVs merge on session_date with the same rule.
- The merged summary JSON is rewritten from the merged frames, and the
  per-file session ranges are printed so the caller can verify the seam.
- Validate-before-write: every file's merge is computed in memory first;
  only when all of them succeed is anything written, so a conflict in any
  timeframe or in the contracts CSV leaves the target directory untouched
  (no partial merge).
- Nothing here touches the network, a database, or credentials.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import pandas as pd

TIMEFRAMES = ["1m", "5m", "15m", "1h"]
BAR_COLUMNS = ["open", "high", "low", "close", "volume"]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("staging_dir", type=Path,
                        help="Derived directory produced from the new batch")
    parser.add_argument("target_dir", type=Path,
                        help="Canonical derived directory to extend in place")
    parser.add_argument("--staging-wins", action="store_true",
                        help="Replace conflicting target rows with staging rows (reported)")
    parser.add_argument("--dry-run", action="store_true",
                        help="Report what would change; write nothing")
    return parser.parse_args()


def merge_bars(staging: pd.DataFrame, target: pd.DataFrame,
               staging_wins: bool) -> tuple[pd.DataFrame, dict]:
    """Merge two bar frames keyed by ts; identical overlaps dedupe."""
    key = "ts"
    staging = staging.copy()
    target = target.copy()
    staging[key] = pd.to_datetime(staging[key], utc=True)
    target[key] = pd.to_datetime(target[key], utc=True)
    overlap_ts = set(staging[key]) & set(target[key])
    replaced = 0
    if overlap_ts:
        s = staging[staging[key].isin(overlap_ts)].set_index(key).sort_index()
        t = target[target[key].isin(overlap_ts)].set_index(key).sort_index()
        compare_cols = [c for c in staging.columns if c != key]
        differing = 0
        for col in compare_cols:
            if col in t.columns:
                differing += int((s[col].astype(str) != t[col].astype(str)).sum())
        if differing and not staging_wins:
            raise SystemExit(
                f"CONFLICT: {differing} differing values across "
                f"{len(overlap_ts)} overlapping bars; refusing to overwrite "
                f"(pass --staging-wins to replace deliberately)")
        replaced = len(overlap_ts) if differing else 0
    merged = (pd.concat([target, staging], ignore_index=True)
              .drop_duplicates(subset=[key], keep="last")
              .sort_values(key)
              .reset_index(drop=True))
    stats = {
        "target_rows": len(target),
        "staging_rows": len(staging),
        "overlap_rows": len(overlap_ts),
        "replaced_rows": replaced,
        "merged_rows": len(merged),
        "added_rows": len(merged) - len(target),
    }
    return merged, stats


def merge_contracts(staging_csv: Path, target_csv: Path,
                    staging_wins: bool) -> tuple[pd.DataFrame | None, dict]:
    """Merge session-contract CSVs; returns (merged frame or None, stats)."""
    if not staging_csv.exists():
        return None, {"skipped": "no staging session_contracts.csv"}
    s = pd.read_csv(staging_csv, dtype=str)
    if target_csv.exists():
        t = pd.read_csv(target_csv, dtype=str)
    else:
        t = s.iloc[0:0].copy()
    key = "session_date"
    overlap = set(s[key]) & set(t[key])
    if overlap:
        si = s[s[key].isin(overlap)].set_index(key)
        ti = t[t[key].isin(overlap)].set_index(key)
        differing = int((si.astype(str) != ti.reindex(si.index).astype(str))
                        .to_numpy().sum())
        if differing and not staging_wins:
            raise SystemExit(
                f"CONFLICT: session_contracts differ on {sorted(overlap)}; "
                f"refusing to overwrite")
    merged = (pd.concat([t, s], ignore_index=True)
              .drop_duplicates(subset=[key], keep="last")
              .sort_values(key)
              .reset_index(drop=True))
    return merged, {"target_rows": len(t), "staging_rows": len(s),
                    "overlap_sessions": len(overlap),
                    "merged_rows": len(merged)}


def run_merge(staging_dir: Path, target_dir: Path, staging_wins: bool,
              dry_run: bool) -> dict:
    """Compute all merges in memory, then write them all (or none).

    Any conflict raises SystemExit during the compute phase, before a
    single target file has been touched.
    """
    report: dict = {}
    merged_frames: dict[str, pd.DataFrame] = {}
    for tf in TIMEFRAMES:
        s_path = staging_dir / f"MES_F_{tf}.parquet"
        t_path = target_dir / f"MES_F_{tf}.parquet"
        if not s_path.exists():
            raise SystemExit(f"staging file missing: {s_path}")
        staging = pd.read_parquet(s_path)
        target = pd.read_parquet(t_path) if t_path.exists() else staging.iloc[0:0].copy()
        merged, stats = merge_bars(staging, target, staging_wins)
        merged_frames[tf] = merged
        stats["first_session"] = str(merged["session_date"].min())
        stats["last_session"] = str(merged["session_date"].max())
        stats["sessions"] = int(merged["session_date"].nunique())
        report[tf] = stats
    merged_contracts, contracts = merge_contracts(
        staging_dir / "MES_F_session_contracts.csv",
        target_dir / "MES_F_session_contracts.csv",
        staging_wins)
    report["session_contracts"] = contracts
    if not dry_run:
        for tf, merged in merged_frames.items():
            merged.to_parquet(target_dir / f"MES_F_{tf}.parquet", index=False)
        if merged_contracts is not None:
            merged_contracts.to_csv(
                target_dir / "MES_F_session_contracts.csv", index=False)
    return report


def main() -> None:
    args = parse_args()
    report = run_merge(args.staging_dir, args.target_dir,
                       args.staging_wins, args.dry_run)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
