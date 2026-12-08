#!/usr/bin/env python3
"""Build static JSON for the /data/charting-the-close/ explorer.

Reads charting_the_close_data/*.csv (see its README.md for the data
dictionary) and writes compact JSON under data/charting-the-close/:

  manifest.json   sample spans, CSV download table (name, bytes, group,
                  description), and the README's reproduction checks
  series.json     rolling out-of-sample 2001-2025, one block per sample x
                  weighting combo (all_ew, all_vw, top30_ew, top30_vw):
                    {"dates": [base month, 2001-01, ..., 2025-12],
                     "combos": {combo: {
                        "cum":     {measure: [...]}   cumulative SUM of daily
                                    D10-D1 returns in %, at each month-end
                                    (the paper's convention), starting at 0
                        "nightly": {measure: mean bp/night}
                        "deciles": {measure: [D1..D10 mean bp/night]}}},
                     "yearly": {"years": [...], measure: [bp/night]}}
                  measures for cum/nightly: on_trd, on_mid, cc_mid, exec,
                  ccexec, d10_exec; deciles: on_trd, on_mid, cc_mid. "yearly"
                  is yearly_long_short_all_ew.csv as published (all stocks,
                  EW; on_trd, on_mid, cc_mid), not recomputed
  fixed.json      fixed split (train 1993-2015, validate 2016-19, test
                  2020-25), networks trained on three labels:
                    {"dates": [...], "test_start": "2020-01",
                     "series": {label: {combo: {measure: cum %}}}}
  tables.json     the summary tables, column-compressed:
                    summary       summary_stats.csv   {"cols": [...], "rows": [[...]]}
                    subperiod     subperiod_alphas.csv (same layout)
                    profile       decile_profile_2001_2025.csv (list of dicts)
                    decomposition decomposition_2001_2025.csv (list of dicts)
                    encodings     image_encodings_seeds.csv (list of dicts)
                    live          live_trading_summary.csv (list of dicts)
                    costs         trading_costs_top30_vw.csv reshaped per
                                  evaluation: scalars, book sizes ($M), and
                                  per impact coefficient Y the impact cost,
                                  net long-short and net long-only alpha
                                  (bp, t) at each book size; borrow scenarios

Floats are rounded to 5 significant digits (cumulative % to 2 decimals).
The CSVs are never modified.

Rerun after regenerating the CSVs:  python3 scripts/build_ctc_data.py
"""
from __future__ import annotations

import csv
import json
import re
import statistics
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "charting_the_close_data"
OUT = ROOT / "data" / "charting-the-close"

COMBOS = ["all_ew", "all_vw", "top30_ew", "top30_vw"]
LS_MEASURES = ["on_trd", "on_mid", "cc_mid", "exec", "ccexec", "d10_exec"]
DEC_MEASURES = ["on_trd", "on_mid", "cc_mid"]
LABELS = ["trade_c2o", "mid_c2o", "mid_c2c"]

# (file, group, description) for the downloads table on methodology.html
FILES: list[tuple[str, str, str]] = []
for s, sl in (("all", "all stocks"), ("top30", "size top 30%")):
    for w, wl in (("ew", "equal weight"), ("vw", "value weight")):
        for f, fl in (("daily", "daily"), ("monthly", "monthly")):
            FILES.append((f"long_short_{s}_{w}_{f}.csv", "Headline series",
                          f"D10−D1 under every return measure, {sl}, {wl}, {fl}"))
for s, sl in (("all", "all stocks"), ("top30", "size top 30%")):
    for w, wl in (("ew", "EW"), ("vw", "VW")):
        for m, ml in (("on_trd", "close→open, trade"), ("on_mid", "close→open, midquote"),
                      ("cc_mid", "close→close, midquote")):
            for f in ("daily", "monthly"):
                FILES.append((f"deciles_{s}_{w}_{m}_{f}.csv", "Decile portfolios",
                              f"D1–D10 returns, {sl}, {wl}, {ml}, {f}"))
FILES += [
    ("yearly_long_short_all_ew.csv", "Headline series", "Mean nightly D10−D1 by calendar year, all stocks, EW"),
    ("summary_stats.csv", "Summary tables", "Raw and six-factor statistics for D10, D1 and D10−D1 by evaluation, label, period, sample, weighting and measure"),
    ("subperiod_alphas.csv", "Summary tables", "Raw and six-factor alphas of each long–short series over five subperiods"),
    ("decile_profile_2001_2025.csv", "Summary tables", "Per decile: mean return under each measure, closing spread, share of closes at bid and ask"),
    ("decomposition_2001_2025.csv", "Summary tables", "D10, D1, D10−D1 and rank IC by measure within size, price and spread subsamples"),
    ("image_encodings_seeds.csv", "Summary tables", "Fixed split: OHLC vs. bright vs. combined image encodings, five seeds each"),
    ("trading_costs_top30_vw.csv", "Summary tables", "Spreads, break-even costs, borrow fees and square-root price impact by book size, size top 30% VW"),
    ("live_trading_summary.csv", "Summary tables", "Aggregate results of the live, paper-account and simulated implementations, Sept–Oct 2026"),
    ("fixed_split_long_short_daily.csv", "Fixed split", "Daily long–short series 2016–2025 for networks trained on trade-price and midquote labels"),
    ("README.md", "Documentation", "Data dictionary: every file, column, unit and convention"),
    ("charting_the_close_data.zip", "Documentation", "Everything above in one archive"),
]

# Reproduction checks from the README (bp/night; alpha bp and t)
CHECKS = [
    {"label": "EW D10−D1, close→open trade", "sample": "all", "weight": "EW", "measure": "on_trd",
     "raw_bp": 130.6, "alpha6_t": 48.5},
    {"label": "EW D10−D1, close→open midquote", "sample": "all", "weight": "EW", "measure": "on_mid", "raw_bp": 40.9},
    {"label": "EW D10−D1, close→close midquote", "sample": "all", "weight": "EW", "measure": "cc_mid", "raw_bp": 3.4},
    {"label": "EW D10−D1, executable", "sample": "all", "weight": "EW", "measure": "exec", "raw_bp": -93.1},
]
CHECK_SUB = {"label": "Size top 30% VW D10−D1, executable, 2004–2025", "alpha6_bp": 7.2, "alpha6_t": 10.4}


def sig(x: float, n: int = 5) -> float:
    return float(f"{x:.{n}g}")


def prev_month(ym: str) -> str:
    y, m = int(ym[:4]), int(ym[5:7])
    return f"{y - 1}-12" if m == 1 else f"{y}-{m - 1:02d}"


def dump(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False) + "\n")


def read(name: str) -> list[dict[str, str]]:
    with (SRC / name).open(newline="") as fh:
        return list(csv.DictReader(fh))


def cum_monthly(dates: list[str], rets: list[float], months: list[str]) -> list[float]:
    """Cumulative sum (in %) of daily returns, sampled at each month-end of `months`.

    `months[0]` is the base month (value 0). Months with no observations carry
    the previous value forward.
    """
    end: dict[str, float] = {}
    s = 0.0
    for d, r in zip(dates, rets):
        s += r
        end[d[:7]] = s
    out, last = [0.0], 0.0
    for m in months[1:]:
        last = end.get(m, last)
        out.append(round(last * 100, 2))
    return out


def month_range(first: str, last: str) -> list[str]:
    out, y, m = [], int(first[:4]), int(first[5:7])
    while f"{y}-{m:02d}" <= last:
        out.append(f"{y}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def fnum(v: str):
    """Parse a CSV cell to a rounded float, int-like floats to int; keep text."""
    try:
        x = float(v)
    except ValueError:
        return v
    if x.is_integer() and abs(x) < 1e15:
        return int(x)
    return sig(x)


def compress(rows: list[dict[str, str]]) -> dict:
    cols = list(rows[0])
    return {"cols": cols, "rows": [[fnum(r[c]) for c in cols] for r in rows]}


def main() -> None:
    # --- rolling headline series -> series.json ---
    combos: dict[str, dict] = {}
    months: list[str] = []
    for combo in COMBOS:
        rows = read(f"long_short_{combo}_daily.csv")
        dates = [r["date"] for r in rows]
        if not months:
            months = [prev_month(dates[0][:7])] + month_range(dates[0][:7], dates[-1][:7])
        cum, nightly = {}, {}
        for m in LS_MEASURES:
            rets = [float(r[f"ls_{m}" if m != "d10_exec" else m]) for r in rows]
            cum[m] = cum_monthly(dates, rets, months)
            nightly[m] = sig(statistics.fmean(rets) * 1e4)
        deciles = {}
        for m in DEC_MEASURES:
            drows = read(f"deciles_{combo}_{m}_daily.csv")
            assert [r["date"] for r in drows] == dates, (combo, m)
            deciles[m] = [sig(statistics.fmean(float(r[f"D{k}"]) for r in drows) * 1e4, 4) for k in range(1, 11)]
            # D10 - D1 decile means must reproduce the long-short mean
            ls = deciles[m][9] - deciles[m][0]
            if abs(ls - nightly[m]) > 0.02:
                sys.exit(f"{combo} {m}: D10-D1 {ls:.3f} vs long-short {nightly[m]:.3f}")
        combos[combo] = {"cum": cum, "nightly": nightly, "deciles": deciles}
        print(f"series {combo}: {len(dates)} nights, on_trd {nightly['on_trd']:.1f} bp, deciles reconcile")

    # The yearly file groups nights by the year of formation day t, which the
    # daily files (stamped with realization day t+1) cannot recover exactly
    # across missing nights, so it is published as-is rather than recomputed.
    yrows = read("yearly_long_short_all_ew.csv")
    yearly = {"years": [int(r["year"]) for r in yrows]}
    for m in ("on_trd", "on_mid", "cc_mid"):
        yearly[m] = [sig(float(r[f"ls_{m}_bp"]), 4) for r in yrows]
    dump(OUT / "series.json", {"dates": months, "combos": combos, "yearly": yearly})
    print(f"series.json: {len(months) - 1} months {months[1]} → {months[-1]}; {len(yrows)} years")

    # --- fixed split -> fixed.json ---
    fx: dict[tuple, tuple[list[str], dict[str, list[float]]]] = {}
    for r in read("fixed_split_long_short_daily.csv"):
        key = (r["training_label"], f"{r['sample']}_{r['weight'].lower()}")
        dates, vals = fx.setdefault(key, ([], {m: [] for m in LS_MEASURES}))
        dates.append(r["date"])
        for m in LS_MEASURES:
            vals[m].append(float(r[f"ls_{m}" if m != "d10_exec" else m]))
    first = min(d[0][0] for d in fx.values())[:7]
    last = max(d[0][-1] for d in fx.values())[:7]
    fmonths = [prev_month(first)] + month_range(first, last)
    fixed = {"dates": fmonths, "test_start": "2020-01", "series": {}}
    for (label, combo), (dates, vals) in sorted(fx.items()):
        order = sorted(range(len(dates)), key=dates.__getitem__)
        dates = [dates[i] for i in order]
        fixed["series"].setdefault(label, {})[combo] = {
            m: cum_monthly(dates, [vals[m][i] for i in order], fmonths) for m in LS_MEASURES
        }
    assert set(fixed["series"]) == set(LABELS), fixed["series"].keys()
    dump(OUT / "fixed.json", fixed)
    print(f"fixed.json: {len(fx)} label×combo series, {fmonths[1]} → {fmonths[-1]}")

    # --- tables.json ---
    summary = read("summary_stats.csv")
    for c in CHECKS:
        row = next(r for r in summary if r["evaluation"] == "rolling_2001_2025" and r["sample"] == c["sample"]
                   and r["weight"] == c["weight"] and r["portfolio"] == "LS" and r["measure"] == c["measure"])
        for k in ("raw_bp", "alpha6_t"):
            if k in c and abs(round(float(row[k]), 1) - c[k]) > 1e-9:
                sys.exit(f"CHECK FAILED {c['label']} {k}: csv {row[k]} vs README {c[k]}")
    sub = read("subperiod_alphas.csv")
    row = next(r for r in sub if r["sample"] == "top30" and r["weight"] == "VW" and r["start_year"] == "2004"
               and r["end_year"] == "2025" and r["series"] == "ls_exec")
    for k in ("alpha6_bp", "alpha6_t"):
        if abs(round(float(row[k]), 1) - CHECK_SUB[k]) > 1e-9:
            sys.exit(f"CHECK FAILED {CHECK_SUB['label']} {k}: csv {row[k]} vs README {CHECK_SUB[k]}")
    print("README reproduction checks pass")

    costs: dict[str, dict] = {}
    pat_net = re.compile(r"^(impact_cost_LS|net_LS|net_D10)_(bp|t)?_?Y([\d.]+)_(\d+)M$")
    pat_be = re.compile(r"^breakeven_book_usd_per_leg_(LS|D10)_Y([\d.]+)$")
    pat_borrow = re.compile(r"^LS_alpha6_(bp|t)_borrow_([\d.]+)%$")
    for r in read("trading_costs_top30_vw.csv"):
        ev = costs.setdefault(r["evaluation"], {"scalars": {}, "books": [], "Y": {}, "borrow": {}})
        k, v = r["metric"], float(r["value"])
        if m := pat_net.match(k):
            kind, unit, y, book = m.groups()
            name = {"impact_cost_LS": "impact", "net_LS": "net_ls", "net_D10": "net_d10"}[kind]
            if unit == "t":
                name += "_t"
            yb = ev["Y"].setdefault(y, {})
            yb.setdefault(name, {})[int(book)] = sig(v)
            if int(book) not in ev["books"]:
                ev["books"].append(int(book))
        elif m := pat_be.match(k):
            ev["Y"].setdefault(m.group(2), {})[f"be_{m.group(1).lower()}"] = sig(v)
        elif m := pat_borrow.match(k):
            ev["borrow"].setdefault(m.group(2), {})[m.group(1)] = sig(v)
        else:
            ev["scalars"][k] = sig(v)
    for ev in costs.values():
        ev["books"].sort()
        for yb in ev["Y"].values():
            for name in ("impact", "net_ls", "net_ls_t", "net_d10", "net_d10_t"):
                yb[name] = [yb[name][b] for b in ev["books"]]
    print(f"costs: {len(costs)} evaluations, books {next(iter(costs.values()))['books']}")

    def dicts(name: str) -> list[dict]:
        return [{k: fnum(v) for k, v in r.items()} for r in read(name)]

    tables = {
        "summary": compress(summary),
        "subperiod": compress(sub),
        "profile": dicts("decile_profile_2001_2025.csv"),
        "decomposition": dicts("decomposition_2001_2025.csv"),
        "encodings": dicts("image_encodings_seeds.csv"),
        "live": dicts("live_trading_summary.csv"),
        "costs": costs,
    }
    dump(OUT / "tables.json", tables)
    print(f"tables.json: {len(summary)} summary rows, {len(sub)} subperiod rows")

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
        "sample": {"first": months[1], "last": months[-1]},
        "fixed": {"first": fmonths[1], "last": fmonths[-1], "test_start": "2020-01"},
        "checks": CHECKS + [CHECK_SUB],
        "files": files,
    })
    total = sum(p.stat().st_size for p in OUT.glob("*.json"))
    print(f"manifest.json: {len(files)} files listed; JSON total {total / 1024:.0f} KB")


if __name__ == "__main__":
    main()
