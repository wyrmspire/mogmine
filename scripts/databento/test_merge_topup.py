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
