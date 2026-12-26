"""Checks on build_web_data.py and the file it writes for the site in web/."""
import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

import build_web_data as build

ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture(scope="module")
def games():
    return {g["id"]: g for g in json.loads((ROOT / "web/data/games.json").read_text(encoding="utf-8"))}


def test_short_keeps_three_digits():
    assert [build.short(v) for v in (0, 7.04, 12.0, 456.7, 1_584_887.0)] == [0, 7, 12, 457, 1_580_000]
    assert build.short(np.nan) is None


def test_month_number():
    assert build.month_number(pd.Series(["2012-07"])).tolist() == [build.FIRST_MONTH]


def test_every_game_is_there_and_well_formed(games):
    months = pd.read_parquet(ROOT / "processed/steam_monthly.parquet", columns=["appid"])
    assert set(months["appid"].astype(int)) <= set(games)
    for g in games.values():
        assert g["n"] and g["s"] >= build.FIRST_MONTH
        assert g["a"][0] is not None and g["a"][-1] is not None      # no empty ends
        assert all(v is None or v >= 0 for v in g["a"])


def test_months_match_the_source(games):
    # Raft, July 2022, straight from the source table.
    raw = pd.read_parquet(ROOT / "processed/steam_monthly.parquet")
    want = raw.loc[raw["appid"].eq(648800) & raw["year_month"].eq("2022-07"), "avg_ccu"].item()
    g = games[648800]
    assert g["a"][2022 * 12 + 6 - g["s"]] == pytest.approx(want, rel=.005)


def test_histories_that_start_late_are_marked(games):
    assert games[440].get("cut") == 1            # Team Fortress 2 is older than the data
    assert "cut" not in games[648800]            # Raft launched inside it


def test_file_is_up_to_date(games):
    assert {g["id"]: g for g in build.build()} == games
