# Can AI Read the News? — data for the website

Chad Schmerling. Companion data to "Can AI Read the News? A Reasoning Model Spots the Stocks to Avoid".

Each trading morning from 1 August 2024 to 30 October 2026 (565 decision days), OpenAI's o3
(snapshot `o3-2025-04-16`, training cutoff 1 June 2024) was shown the previous day's Reuters stories
about one US stock at a time and asked for the probability, 0-100, that the stock rises over six holding
periods bought at that day's open: 1d (open to close), 1w (5 trading days), 1m (21), 1q (63), 6m (126),
1y (252). The exact prompt is in Appendix A of the paper.

## What is and is not included

* **Included:** every o3 answer (probabilities and reason), Reuters story identifiers and timestamps,
  and portfolio-level returns and statistics.
* **Not included:** Reuters headlines or story text (licensed), and stock-level returns or prices from
  CRSP (licensed). Portfolio returns are aggregates over many stocks, as reported in the paper.

## Files

### o3's answers
* `o3_forecasts.csv` — one row per decision day and stock o3 was asked about.
  `date`, `ticker` (as tagged by Reuters), `permno` (CRSP identifier; blank if the ticker did not match a
  CRSP common stock — these rows are excluded from all portfolios), `p_up_1d` … `p_up_1y` (o3's
  probabilities), `decile_1d` … `decile_1y` (decile of that probability within the day among
  CRSP-matched stocks; 1 = least likely to rise, ties at a boundary get the average rank),
  `n_articles`, `reuters_alt_ids` (semicolon-separated Reuters story IDs shown to o3), `reason` (o3's
  short explanation; it may paraphrase the news).
* `reuters_story_ids.csv` — one row per Reuters story shown to o3: `reuters_alt_id`, `published_et`
  (time of the story's first version, US Eastern), `first_decision_date`, `tickers` it was shown for.

### Portfolio returns (calendar time)
* `decile_calendar_daily.csv`, `quintile_calendar_daily.csv` — daily return and cumulative value
  (starting at 1) of each book. Each day stocks are sorted by o3's probability for horizon `horizon`; a
  book holds equal capital in every daily cohort still within its holding period (one-day cohorts are
  bought at the open and sold at the close). Returns are before costs.
  * `variant`: `raw`, or `size_neutral` (sorted within terciles of market cap).
  * `portfolio` — long-short and excess books: `top-bottom` (top group minus bottom group),
    `top-EW` (top minus all stocks equal-weighted), `U-EW` (every stock o3 rated minus all stocks),
    `top-U`, `U-bottom`. Long-only books (raw returns, not excess): `long-top`, `long-bottom`,
    `long-U`, `long-EW` (all CRSP common stocks priced at $5 or more, equal-weighted).
* `decile_calendar_summary.csv`, `quintile_calendar_summary.csv` — annualised return, volatility,
  Sharpe ratio, maximum drawdown and Newey-West (5 lags) t-statistic of each book.

### Portfolio returns (event time) and tests
* `decile_event_time.csv`, `quintile_event_time.csv` — mean excess return over the full holding period
  of each group (`T1` = bottom … `T10`/`T5` = top), U and the spreads, with Newey-West t-statistics.
* `main_tests.csv` — the two main tests: mean daily IC (Spearman correlation of P(up) with the excess
  return) and the top-minus-bottom quintile return, by horizon, with Holm-adjusted p-values.
* `daily_ic_and_q5q1.csv` — the daily IC and quintile spread behind those tests.
* `size_neutral_ic.csv` — IC with market cap removed, and the correlation of P(up) with size.
* `factor_alphas.csv` — Fama-French five factors plus momentum alphas of the calendar-time books,
  with and without the news-universe factor (U-EW). Factor data end 30 September 2026.

### Why the bottom decile works (Section 4.6 of the paper)
* `why_profile.csv` (characteristics by group), `why_path.csv` (return legs around the decision day,
  D1 and D10 minus U), `why_fm.csv` (Fama-MacBeth), `why_splits.csv` (D1 minus U by subgroup),
  `why_tradable.csv` (deciles re-formed among larger and higher-priced stocks), `why_reasons.csv`
  (news categories from keywords in o3's reasons and the headlines).

All excess returns are relative to the equal-weighted return of CRSP common stocks priced at $5 or
more over the same period.
