# 008 — LAST versus contemporaneous displayed quotes

Scope: offline descriptive data-quality research; no forecast, ranking, signals, execution or live integration.

## Method
Decoded the uploaded 2026-12-16 JSON with Python. Verified row IDs against sets and batch offsets and 558 distinct securities per frame. All 839 frames, 468162 observations included initially. Require finite positive LAST, BID and ASK and BID <= ASK; exclude missing/nonpositive and crossed quotes. Count exact position of LAST relative to BID and ASK; relative spread = 100*(ASK-BID)/((ASK+BID)/2). Percentiles use NumPy linear interpolation. Repeated rows are observed snapshots, not independent trades.

## Results
Valid: 448966; missing/nonpositive: 14162; crossed: 5034.

| Position | Count | Percent of valid |
|---|---:|---:|
| Below BID | 27972 | 6.2303 |
| At BID | 63919 | 14.2369 |
| Strictly inside | 175023 | 38.9836 |
| At ASK | 85329 | 19.0057 |
| Above ASK | 96723 | 21.5435 |

124695 valid observations (27.7738%) had LAST outside the displayed spread. Relative spread percentiles: p25 0.297682%, median 1.066443%, p75 3.027778%, p95 8.781020%, p99 66.666667%. These are observation-weighted across the full captured universe, including inactive securities.

## Limits
LAST is a historical transaction price, not a guarantee of execution or the current quote. Asynchronous observations and stale prices can explain differences. No inference about future returns, no individual security-level output, no raw data published, no production code changes.

Checkpoint 008: quote-position and spread audit completed.
