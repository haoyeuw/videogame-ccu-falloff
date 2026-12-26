"""Build web/data/games.json, the data file behind the static site in web/.

Input, all already in the repository:
  processed/steam_monthly.parquet        ~7,000 games: monthly average and peak players
  processed/steam_games.parquet          names and genres (genres for about a quarter)
  processed/steamcharts_recent.parquet   widely owned games the first file misses (fetch_web_data.py)
  processed/steam_genres.parquet         more genres (fetch_web_data.py)
  processed/multiplayer_monthly.parquet  newer SteamCharts months for five games
  data/steamcharts_monthly.csv           newer SteamCharts months for five games
  data/game_info.csv                     team-checked genres

Output: a JSON array with one game per line:
  id  Steam AppID
  n   name
  s   first month, counted as year * 12 + month - 1
  a   average concurrent players per month from s on; null where a month is missing
  g   genres (left out when unknown)
  cut 1 when the history starts later than the game did, so an earlier peak may be missing

Run: python build_web_data.py
"""
from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent
OUT_PATH = ROOT / "web" / "data" / "games.json"
FIRST_MONTH = 2012 * 12 + 6      # SteamCharts begins in July 2012
NAMES = {1404210: "Red Dead Online", 1151340: "Fallout 76", 1063730: "New World",
         319510: "Five Nights at Freddy's"}
NOT_GENRES = {"Free to Play", "Free To Play", "Early Access", "Violent", "Gore", "Nudity"}


def month_number(year_month: pd.Series) -> pd.Series:
    """'2012-07' -> 24150."""
    return year_month.str[:4].astype(int) * 12 + year_month.str[5:7].astype(int) - 1


def short(value: float) -> float | int | None:
    """Three significant digits: plenty for a chart, and a much smaller file."""
    if pd.isna(value):
        return None
    if value < 100:
        rounded = round(float(value), 1)
        return int(rounded) if rounded == int(rounded) else rounded
    return int(float(f"{value:.3g}"))


def fetched(name: str, columns: list[str]) -> pd.DataFrame:
    """A file written by fetch_web_data.py; empty if that hasn't been run."""
    path = ROOT / "processed" / name
    return pd.read_parquet(path, columns=columns) if path.is_file() else pd.DataFrame(columns=columns)


def load_months() -> pd.DataFrame:
    """One row per game and month. The team's SteamCharts files win where they overlap:
    they hold the same numbers, but run later."""
    cols = ["appid", "year_month", "avg_ccu"]
    base = pd.read_parquet(ROOT / "processed/steam_monthly.parquet", columns=[*cols, "source"])
    base["mendeley"] = base["source"].str.startswith("Mendeley")
    team = [
        fetched("steamcharts_recent.parquet", cols),
        pd.read_parquet(ROOT / "processed/multiplayer_monthly.parquet", columns=cols),
        pd.read_csv(ROOT / "data/steamcharts_monthly.csv")
          .rename(columns={"month": "year_month", "avg_players": "avg_ccu"})[cols],
    ]
    # The later file wins where two cover the same month.
    newer = pd.concat(team).drop_duplicates(["appid", "year_month"], keep="last").assign(mendeley=False)
    # These series are complete, so they replace a game's older one rather than mixing sources.
    base = base[~base["appid"].isin(newer["appid"])]
    months = pd.concat([base, newer])[[*cols, "mendeley"]].copy()
    months["appid"] = months["appid"].astype(int)
    months["year_month"] = months["year_month"].astype(str)
    months["t"] = month_number(months["year_month"])
    return months.sort_values(["appid", "t"]).reset_index(drop=True)


def load_genres(games: pd.DataFrame) -> dict[int, list[str]]:
    info = pd.read_csv(ROOT / "data/game_info.csv")
    own = info["genres_override"].fillna(info["genres"])
    more = fetched("steam_genres.parquet", ["appid", "genres"])
    known = games.dropna(subset=["genres"])
    raw = {**dict(zip(more["appid"], more["genres"])), **dict(zip(known["appid"], known["genres"])),
           **dict(zip(info["appid"], own))}
    out = {}
    for appid, text in raw.items():
        if isinstance(text, str):
            parts = [p.strip() for p in text.replace(",", "|").split("|")]
            out[int(appid)] = [p for p in dict.fromkeys(parts) if p and not p.isdigit() and p not in NOT_GENRES]
    return out


def build() -> list[dict]:
    months = load_months()
    games = pd.read_parquet(ROOT / "processed/steam_games.parquet")
    recent = fetched("steamcharts_recent.parquet", ["appid", "game"])
    names = {**dict(zip(recent["appid"], recent["game"])), **dict(zip(games["appid"], games["game_name"])), **NAMES}
    genres = load_genres(games)
    rows = []
    for appid, x in months.groupby("appid"):
        start, end = int(x["t"].iloc[0]), int(x["t"].iloc[-1])
        series = x.set_index("t")["avg_ccu"].reindex(range(start, end + 1))
        row = {"id": int(appid), "n": str(names.get(appid, appid)).strip(), "s": start,
               "a": [short(v) for v in series]}
        if genres.get(appid):
            row["g"] = genres[appid]
        if start <= FIRST_MONTH or x["mendeley"].iloc[0]:
            row["cut"] = 1
        rows.append(row)
    return rows


def main() -> None:
    rows = build()
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    lines = ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in rows)
    OUT_PATH.write_text(f"[\n{lines}\n]\n", encoding="utf-8")
    points = sum(v is not None for r in rows for v in r["a"])
    print(f"Wrote {len(rows):,} games, {points:,} months to {OUT_PATH.relative_to(ROOT)} "
          f"({OUT_PATH.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
