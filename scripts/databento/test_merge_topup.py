"""Tests for merge_topup: dedupe identical overlaps, refuse conflicts."""

import pandas as pd
import pytest

from merge_topup import merge_bars


def frame(rows):
    return pd.DataFrame(rows, columns=[
        "symbol", "timeframe", "ts", "open", "high", "low", "close",
        "volume", "session_date", "vendor_contract", "source"])


BASE = ["MES=F", "1m", "2026-11-24T15:00:00Z", 100.0, 101.0, 99.0, 100.5,
        10, "2026-11-24", "MESZ6", "databento"]
NEW = ["MES=F", "1m", "2026-11-25T15:00:00Z", 102.0, 103.0, 101.0, 102.5,
       12, "2026-11-25", "MESZ6", "databento"]


def test_disjoint_merge_appends_and_sorts():
    merged, stats = merge_bars(frame([NEW]), frame([BASE]), False)
    assert stats["added_rows"] == 1
    assert list(merged["session_date"]) == ["2026-11-24", "2026-11-25"]


def test_identical_overlap_dedupes():
    merged, stats = merge_bars(frame([BASE]), frame([BASE]), False)
    assert len(merged) == 1
    assert stats["replaced_rows"] == 0


def test_conflicting_overlap_refused_without_flag():
    changed = list(BASE)
    changed[6] = 999.0  # close differs
    with pytest.raises(SystemExit):
        merge_bars(frame([changed]), frame([BASE]), False)


def test_conflicting_overlap_replaced_with_flag_and_reported():
    changed = list(BASE)
    changed[6] = 999.0
    merged, stats = merge_bars(frame([changed]), frame([BASE]), True)
    assert stats["replaced_rows"] == 1
    assert merged.iloc[0]["close"] == 999.0


# --- validate-before-write: a conflict anywhere writes nothing ---

from merge_topup import run_merge


def _write_set(root, close_1m=100.5, close_15m=100.5):
    root.mkdir(parents=True, exist_ok=True)
    for tf, close in (("1m", close_1m), ("5m", 100.5), ("15m", close_15m),
                      ("1h", 100.5)):
        row = list(BASE)
        row[1] = tf
        row[6] = close
        frame([row]).to_parquet(root / f"MES_F_{tf}.parquet", index=False)
    pd.DataFrame([["2026-11-24", "MESZ6"]],
                 columns=["session_date", "vendor_contract"]).to_csv(
                     root / "MES_F_session_contracts.csv", index=False)


def test_late_timeframe_conflict_leaves_target_untouched(tmp_path):
    staging, target = tmp_path / "staging", tmp_path / "target"
    _write_set(target)
    _write_set(staging, close_15m=999.0)  # conflict only in the 3rd timeframe
    before = {p.name: p.read_bytes() for p in target.iterdir()}
    with pytest.raises(SystemExit):
        run_merge(staging, target, staging_wins=False, dry_run=False)
    after = {p.name: p.read_bytes() for p in target.iterdir()}
    assert before == after


def test_contracts_conflict_leaves_target_untouched(tmp_path):
    staging, target = tmp_path / "staging", tmp_path / "target"
    _write_set(target)
    _write_set(staging)
    pd.DataFrame([["2026-11-24", "MESH7"]],
                 columns=["session_date", "vendor_contract"]).to_csv(
                     staging / "MES_F_session_contracts.csv", index=False)
    before = {p.name: p.read_bytes() for p in target.iterdir()}
    with pytest.raises(SystemExit):
        run_merge(staging, target, staging_wins=False, dry_run=False)
    after = {p.name: p.read_bytes() for p in target.iterdir()}
    assert before == after


def test_clean_merge_writes_all_files(tmp_path):
    staging, target = tmp_path / "staging", tmp_path / "target"
    _write_set(target)
    _write_set(staging)
    report = run_merge(staging, target, staging_wins=False, dry_run=False)
    assert report["1m"]["merged_rows"] == 1
    assert report["session_contracts"]["merged_rows"] == 1
    assert (target / "MES_F_1m.parquet").exists()
