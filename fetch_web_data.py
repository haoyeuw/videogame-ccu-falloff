"""Fetch what the older data files lack, for the site in web/:

  processed/steamcharts_recent.parquet  monthly average and peak players (SteamCharts) for
                                        games that steam_monthly.parquet misses and that have
                                        500,000 owners or are among Steam's 100 most played now
  processed/steam_genres.parquet        genres (SteamSpy) for those games, and for games in the
                                        older files that have no genre and reached 100 players

Pages are requested slowly, one at a time per site, and kept in data/raw/web/ (git-ignored),
so a second run continues where the first one stopped. Then run build_web_data.py.

Run: python fetch_web_data.py
"""
from __future__ import annotations

import json
import re
import threading
import time
import urllib.error
import urllib.request
from html import unescape
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / "data" / "raw" / "web"
CHARTS_OUT = ROOT / "processed" / "steamcharts_recent.parquet"
PAGES = 2          # of SteamSpy's list, 1,000 games each; the second already reaches games few people own
OWNERS = 500_000
MOST_PLAYED = "https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/"
GENRES_OUT = ROOT / "processed" / "steam_genres.parquet"
ROW = re.compile(r'month-cell left">\s*([A-Z][a-z]+ \d{4})\s*</td>\s*'
                 r'<td class="right num-f">([\d.]+)</td>.*?<td class="right num">(\d+)</td>', re.S)


def get(url: str, name: str, pause: float) -> str | None:
    """The page's text, from the cache if it was fetched before. None if the site has no such page."""
    path = CACHE / name
    if path.is_file():
        return path.read_text(encoding="utf-8") or None
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (monthly data build script)"})
    text = None
    for attempt in range(4):
        time.sleep(pause * 4 ** attempt)       # slower after every refusal
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                text = response.read().decode("utf-8")
            break
        except urllib.error.HTTPError as error:
            if error.code == 404:
                text = ""
                break
            if error.code == 500 and attempt:      # some little-played games always fail like this
                break
        except (urllib.error.URLError, TimeoutError):
            pass
    if text is None:
        print(f"  ! gave up on {url}", flush=True)
        return None
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return text or None


def parse_months(page: str) -> pd.DataFrame:
    """The table on a SteamCharts game page, without its unfinished 'Last 30 Days' row."""
    rows = [(f"{pd.Timestamp(month):%Y-%m}", float(avg), int(peak)) for month, avg, peak in ROW.findall(page)]
    return pd.DataFrame(rows, columns=["year_month", "avg_ccu", "peak_ccu"]).iloc[::-1]


def fetch_charts(games: dict[int, str]) -> None:
    frames = []
    for i, (appid, name) in enumerate(games.items(), 1):
        page = get(f"https://steamcharts.com/app/{appid}", f"charts_{appid}.html", 1.2)
        months = parse_months(page) if page else pd.DataFrame()
        if len(months):
            frames.append(months.assign(appid=appid, game=name))
        if i % 50 == 0:
            print(f"  SteamCharts {i}/{len(games)}", flush=True)
    out = pd.concat(frames, ignore_index=True)[["appid", "game", "year_month", "avg_ccu", "peak_ccu"]]
    out.to_parquet(CHARTS_OUT, index=False)
    print(f"Wrote {out['appid'].nunique()} games, {len(out):,} months to {CHARTS_OUT.name}", flush=True)


def fetch_genres(appids: list[int]) -> None:
    rows = []
    for i, appid in enumerate(appids, 1):
        text = get(f"https://steamspy.com/api.php?request=appdetails&appid={appid}", f"spy_{appid}.json", 1.1)
        genre = (json.loads(text).get("genre") or "") if text else ""
        if genre:
            rows.append((appid, "|".join(g.strip() for g in genre.split(","))))
        if i % 100 == 0:
            print(f"  SteamSpy {i}/{len(appids)}", flush=True)
    pd.DataFrame(rows, columns=["appid", "genres"]).to_parquet(GENRES_OUT, index=False)
    print(f"Wrote genres for {len(rows)} games to {GENRES_OUT.name}", flush=True)


def main() -> None:
    owned = {}
    for page in range(PAGES):              # SteamSpy allows one of these a minute
        text = get(f"https://steamspy.com/api.php?request=all&page={page}", f"all_{page}.json", 61 if page else 1)
        owned.update({int(v["appid"]): unescape(v["name"]) for v in json.loads(text).values()
                      if int(v["owners"].split(" ")[0].replace(",", "")) >= OWNERS})
    for rank in json.loads(get(MOST_PLAYED, "most_played.json", 1))["response"]["ranks"]:
        appid = rank["appid"]
        if appid not in owned:
            details = json.loads(get(f"https://steamspy.com/api.php?request=appdetails&appid={appid}",
                                     f"spy_{appid}.json", 1.1) or "{}")
            if details.get("name"):
                owned[appid] = unescape(details["name"])
    months = pd.read_parquet(ROOT / "processed/steam_monthly.parquet", columns=["appid", "avg_ccu"])
    games = pd.read_parquet(ROOT / "processed/steam_games.parquet", columns=["appid", "genres"])
    have = set(months["appid"].astype(int))
    missing = {a: n for a, n in owned.items() if a not in have}
    top = months.groupby("appid")["avg_ccu"].max()
    unlabelled = set(games.loc[games["genres"].isna(), "appid"]) & set(top[top >= 100].index.astype(int))
    print(f"{len(missing)} games to add, {len(unlabelled)} more need a genre", flush=True)
    jobs = [threading.Thread(target=fetch_charts, args=(missing,)),
            threading.Thread(target=fetch_genres, args=([*missing, *sorted(unlabelled)],))]
    for job in jobs:
        job.start()
    for job in jobs:
        job.join()


if __name__ == "__main__":
    main()
