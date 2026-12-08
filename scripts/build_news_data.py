#!/usr/bin/env python3
"""Build static JSON for the /data/ai-read-the-news/ explorer.

Reads ai_read_the_news_data/ (see its README.md for the data dictionary;
o3_forecasts.csv is read from o3_forecasts.csv.zip) and writes compact JSON
under data/ai-read-the-news/:

  manifest.json   decision dates, horizons, CSV download table, and the
                  paper's headline numbers checked below
  days.json       one entry per decision day, aligned with manifest dates:
                    {"n": [rated stocks], "m": [CRSP-matched],
                     "ic": {h: [...]}, "q": {h: [...]}   that day's cohort IC
                          and Q5-Q1 excess return over horizon h (null when
                          the holding period ran past the end of the data),
                     "r1": {book: [...]}}  that day's one-day (open-to-close)
                          long-only returns: top (D10), bottom (D1), U (every
                          rated stock), EW (all CRSP stocks >= $5)
  d/{date}.json   every o3 answer that day:
                    {"rows": [[ticker, matched, p1d, p1w, p1m, p1q, p6m, p1y,
                               dec1d, ..., dec1y, n_articles, reason,
                               [story ids]]],
                     "stories": {story id: "YYYY-MM-DD HH:MM" ET}}
  t/{A-Z}.json    stock lookup, by first letter of the ticker:
                    {ticker: [[date index, p1d, ..., p1y, dec1d], ...]}
  tickers.json    [[ticker, days rated], ...] for the search box
  c/{decile,quintile}.json  calendar-time books:
                    {"dates": [...], h: {variant: {portfolio: [cumulative
                     value, starting at 1]}}}
  tables.json     calendar and event-time summaries, main tests, size-neutral
                  IC, factor alphas, and the why_* tables

Floats are rounded to 5 significant digits. The CSVs are never modified. Two
reasons in o3_forecasts.csv carry an apostrophe mangled upstream into a NUL
byte followed by "27"; it is restored here.

Rerun after regenerating the data:  python3 scripts/build_news_data.py
"""
from __future__ import annotations

import csv
import io
import json
import shutil
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "ai_read_the_news_data"
OUT = ROOT / "data" / "ai-read-the-news"
HORIZONS = ["1d", "1w", "1m", "1q", "6m", "1y"]

FILES = [
    ("o3_forecasts.csv.zip", "o3’s answers", "Every o3 answer: date, ticker, six probabilities, deciles, story IDs and o3’s reason (zipped CSV)"),
    ("reuters_story_ids.csv", "o3’s answers", "One row per Reuters story shown to o3: ID, first-version time (ET), first decision date, tickers"),
    ("decile_calendar_daily.csv", "Portfolio returns", "Daily return and cumulative value of each decile book, by horizon and variant"),
    ("quintile_calendar_daily.csv", "Portfolio returns", "Daily return and cumulative value of each quintile book, by horizon and variant"),
    ("decile_calendar_summary.csv", "Portfolio returns", "Annualised return, volatility, Sharpe, max drawdown and t of each decile book"),
    ("quintile_calendar_summary.csv", "Portfolio returns", "Annualised return, volatility, Sharpe, max drawdown and t of each quintile book"),
    ("decile_event_time.csv", "Tests", "Mean excess return over the holding period of each decile, U and the spreads"),
    ("quintile_event_time.csv", "Tests", "Mean excess return over the holding period of each quintile, U and the spreads"),
    ("main_tests.csv", "Tests", "The two pre-registered tests by horizon: mean daily IC and Q5−Q1, Holm-adjusted"),
    ("daily_ic_and_q5q1.csv", "Tests", "The daily IC and Q5−Q1 behind the main tests"),
    ("size_neutral_ic.csv", "Tests", "IC with market cap removed, and the correlation of P(up) with size"),
    ("factor_alphas.csv", "Tests", "Six-factor alphas of the calendar-time books, with and without the news-universe factor"),
    ("why_profile.csv", "Why the bottom decile works", "Characteristics of D1, D2–D9, D10 and U"),
    ("why_path.csv", "Why the bottom decile works", "Return legs around the decision day, D1 and D10 minus U"),
    ("why_fm.csv", "Why the bottom decile works", "Fama–MacBeth regressions on the D1 and D10 dummies"),
    ("why_splits.csv", "Why the bottom decile works", "D1 minus U, open to close, within subgroups"),
    ("why_tradable.csv", "Why the bottom decile works", "Deciles re-formed among larger and higher-priced stocks"),
    ("why_reasons.csv", "Why the bottom decile works", "News categories from keywords in o3’s reasons and the headlines"),
    ("README.md", "Documentation", "Data dictionary: every file and column"),
    ("ai_read_the_news_data.zip", "Documentation", "Everything above in one archive"),
]

# Paper headline numbers (abstract, Tables 1, 2, 4, 5), checked against the CSVs
CHECKS = [
    ("main_tests 1d IC", 0.023, 3), ("main_tests 1d IC t", 4.9, 1),
    ("main_tests 1d Q5-Q1 %", 0.29, 2), ("main_tests 1y Q5-Q1 %", 12.87, 2),
    ("decile 1d D1 %", -0.48, 2), ("decile 1d D1 t", -5.5, 1),
    ("decile 1d D10-D1 %", 0.44, 2), ("decile 1d D10-D1 t", 4.2, 1),
    ("decile 1d U-D1 %", 0.36, 2), ("decile 1d U-D1 t", 4.7, 1),
    ("decile 1d six-factor alpha % pa", 111, 0), ("decile 1d six-factor alpha t", 4.0, 1),
    ("decile 1d alpha with news factor % pa", 81, 0),
    ("decile 1d calendar Sharpe", 2.8, 1),
]


def sig(x: float, n: int = 5) -> float:
    return float(f"{x:.{n}g}")


def num(v: str):
    if v == "":
        return None
    try:
        x = float(v)
    except ValueError:
        return v
    return int(x) if x.is_integer() and abs(x) < 1e15 else sig(x)


def dump(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False) + "\n")


def read(name: str) -> list[dict[str, str]]:
    with (SRC / name).open(newline="", encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def compress(rows: list[dict[str, str]]) -> dict:
    cols = list(rows[0])
    return {"cols": cols, "rows": [[num(r[c]) for c in cols] for r in rows]}


def read_forecasts() -> list[dict[str, str]]:
    with zipfile.ZipFile(SRC / "o3_forecasts.csv.zip") as z:
        raw = z.read("o3_forecasts.csv")
    n_nul = raw.count(b"\x00")
    raw = raw.replace(b"\x0027", b"'")
    if b"\x00" in raw:
        sys.exit("unexpected NUL bytes in o3_forecasts.csv")
    print(f"o3_forecasts.csv: restored {n_nul} mangled apostrophes")
    return list(csv.DictReader(io.StringIO(raw.decode("utf-8"), newline="")))


def check(name: str, got: float, want: float, places: int) -> None:
    if round(got, places) != want:
        sys.exit(f"CHECK FAILED {name}: data {got} vs paper {want}")


def main() -> None:
    for sub in ("d", "t", "c"):
        shutil.rmtree(OUT / sub, ignore_errors=True)

    # --- o3 answers -> d/{date}.json, t/{letter}.json, tickers.json ---
    stories = {r["reuters_alt_id"]: r["published_et"] for r in read("reuters_story_ids.csv")}
    rows = read_forecasts()
    dates = sorted({r["date"] for r in rows})
    di = {d: i for i, d in enumerate(dates)}
    by_day: dict[str, list] = defaultdict(list)
    by_ticker: dict[str, list] = defaultdict(list)
    for r in rows:
        ids = [s for s in r["reuters_alt_ids"].split(";") if s]
        missing = [s for s in ids if s not in stories]
        if missing:
            sys.exit(f"{r['date']} {r['ticker']}: story ids not in reuters_story_ids.csv: {missing[:3]}")
        probs = [int(r[f"p_up_{h}"]) for h in HORIZONS]
        decs = [num(r[f"decile_{h}"]) for h in HORIZONS]
        by_day[r["date"]].append([r["ticker"], 1 if r["permno"] else 0, *probs, *decs,
                                  int(r["n_articles"]), r["reason"].strip(), ids])
        by_ticker[r["ticker"]].append([di[r["date"]], *probs, decs[0]])
    n_matched = []
    for d in dates:
        day = sorted(by_day[d], key=lambda x: (-x[2], x[0]))
        ids = {s for row in day for s in row[-1]}
        dump(OUT / "d" / f"{d}.json", {"rows": day, "stories": {s: stories[s] for s in sorted(ids)}})
        n_matched.append(sum(row[1] for row in day))
    buckets: dict[str, dict] = defaultdict(dict)
    for t, lst in by_ticker.items():
        buckets[t[0].upper()][t] = sorted(lst)
    for letter, obj in buckets.items():
        dump(OUT / "t" / f"{letter}.json", obj)
    dump(OUT / "tickers.json", sorted(([t, len(v)] for t, v in by_ticker.items()), key=lambda x: (-x[1], x[0])))
    print(f"d/: {len(dates)} days, {len(rows):,} answers; t/: {len(by_ticker):,} tickers in {len(buckets)} files")

    # --- per-day outcomes -> days.json ---
    ic = {h: [None] * len(dates) for h in HORIZONS}
    q = {h: [None] * len(dates) for h in HORIZONS}
    for r in read("daily_ic_and_q5q1.csv"):
        i = di[r["d"]]
        ic[r["h"]][i] = sig(float(r["ic"]), 4)
        q[r["h"]][i] = sig(float(r["q5q1"]), 4)
    r1 = {k: [None] * len(dates) for k in ("top", "bottom", "U", "EW")}
    book = {"long-top": "top", "long-bottom": "bottom", "long-U": "U", "long-EW": "EW"}
    cal: dict[str, list] = {}
    for sort in ("decile", "quintile"):
        cal[sort] = read(f"{sort}_calendar_daily.csv")
    for r in cal["decile"]:
        if r["horizon"] == "1d" and r["variant"] == "raw" and r["portfolio"] in book:
            r1[book[r["portfolio"]]][di[r["date"]]] = sig(float(r["daily_return"]), 4)
    assert all(v is not None for k in r1 for v in r1[k]), "missing one-day book return"
    dump(OUT / "days.json", {"n": [len(by_day[d]) for d in dates], "m": n_matched, "ic": ic, "q": q, "r1": r1})
    print(f"days.json: {len(dates)} days; complete cohorts " + ", ".join(f"{h} {sum(v is not None for v in ic[h])}" for h in HORIZONS))

    # --- calendar books -> c/{sort}.json ---
    for sort, crow in cal.items():
        cdates = sorted({r["date"] for r in crow})
        ci = {d: i for i, d in enumerate(cdates)}
        out: dict = {"dates": cdates}
        for r in crow:
            s = out.setdefault(r["horizon"], {}).setdefault(r["variant"], {}).setdefault(r["portfolio"], [None] * len(cdates))
            s[ci[r["date"]]] = sig(float(r["cumulative_value"]))
        dump(OUT / "c" / f"{sort}.json", out)
        print(f"c/{sort}.json: {len(cdates)} days")

    # --- tables.json ---
    tables = {name: compress(read(f"{name}.csv")) for name in (
        "decile_calendar_summary", "quintile_calendar_summary", "decile_event_time", "quintile_event_time",
        "main_tests", "size_neutral_ic", "factor_alphas", "why_profile", "why_splits", "why_tradable", "why_reasons")}
    # why_path and why_fm have multi-row headers: keep them as raw grids
    for name in ("why_path", "why_fm"):
        with (SRC / f"{name}.csv").open(newline="", encoding="utf-8") as fh:
            tables[name] = [[num(c) for c in row] for row in csv.reader(fh)]
    dump(OUT / "tables.json", tables)

    # --- checks against the paper ---
    mt = {(r["horizon"], r["stat"]): r for r in read("main_tests.csv")}
    ev = {(r["horizon"], r["variant"], r["portfolio"]): r for r in read("decile_event_time.csv")}
    fa = {(r["sort"], r["horizon"], r["variant"], r["portfolio"]): r for r in read("factor_alphas.csv")}
    cs = {(r["horizon"], r["variant"], r["portfolio"]): r for r in read("decile_calendar_summary.csv")}
    got = {
        "main_tests 1d IC": float(mt["1d", "ic"]["mean"]), "main_tests 1d IC t": float(mt["1d", "ic"]["t"]),
        "main_tests 1d Q5-Q1 %": 100 * float(mt["1d", "q5q1"]["mean"]),
        "main_tests 1y Q5-Q1 %": 100 * float(mt["1y", "q5q1"]["mean"]),
        "decile 1d D1 %": 100 * float(ev["1d", "raw", "T1"]["mean_excess"]), "decile 1d D1 t": float(ev["1d", "raw", "T1"]["t"]),
        "decile 1d D10-D1 %": 100 * float(ev["1d", "raw", "top-bottom"]["mean_excess"]),
        "decile 1d D10-D1 t": float(ev["1d", "raw", "top-bottom"]["t"]),
        "decile 1d U-D1 %": 100 * float(ev["1d", "raw", "U-bottom"]["mean_excess"]),
        "decile 1d U-D1 t": float(ev["1d", "raw", "U-bottom"]["t"]),
        "decile 1d six-factor alpha % pa": 100 * float(fa["decile", "1d", "raw", "top-bottom"]["alpha_pa"]),
        "decile 1d six-factor alpha t": float(fa["decile", "1d", "raw", "top-bottom"]["t_alpha"]),
        "decile 1d alpha with news factor % pa": 100 * float(fa["decile", "1d", "raw", "top-bottom"]["alpha7_pa"]),
        "decile 1d calendar Sharpe": float(cs["1d", "raw", "top-bottom"]["sharpe"]),
    }
    for name, want, places in CHECKS:
        check(name, got[name], want, places)
    print(f"paper headline checks pass ({len(CHECKS)})")

    # --- manifest.json ---
    files = []
    for name, group, desc in FILES:
        path = SRC / name
        if not path.exists():
            sys.exit(f"missing source file {name}")
        files.append({"name": name, "bytes": path.stat().st_size, "group": group, "desc": desc})
    listed = {f["name"] for f in files}
    extra = sorted(p.name for p in SRC.iterdir() if p.is_file() and p.name not in listed and not p.name.startswith("."))
    if extra:
        sys.exit(f"source files not listed in FILES: {extra}")
    dump(OUT / "manifest.json", {
        "dates": dates, "horizons": HORIZONS, "release": "2025-04-16", "lseg_start": "2026-06-01",
        "checks": [{"name": n, "value": v} for n, v, _ in CHECKS], "files": files,
    })
    total = sum(p.stat().st_size for p in OUT.rglob("*.json"))
    print(f"manifest.json: {len(files)} files listed; JSON total {total / 1048576:.1f} MB")


if __name__ == "__main__":
    main()
