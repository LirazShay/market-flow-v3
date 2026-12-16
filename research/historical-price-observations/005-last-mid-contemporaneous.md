# 005 — Contemporaneous LAST and MID changes

Scope: descriptive offline statistics only; no prediction, rankings, trading recommendations, or live integration.

## Method
Python JSON decoding of the 2026-12-16 recording. For every frame and batch, validate row ID against set and offset, and assert 558 unique securities per frame. Compare consecutive observed rows for each security. MID is (bid+ask)/2; use the sign of the difference of bid+ask to avoid unnecessary division. Both adjacent quotes must have finite positive BID and ASK and BID <= ASK. No forward-fill. Count contemporaneous change directions only. All 839 frames included.

## Results
467604 adjacent pairs; 19174 excluded due to invalid MID on at least one endpoint; all excluded pairs had unchanged LAST. 448430 eligible pairs.

| LAST direction | MID up | MID unchanged | MID down |
|---|---:|---:|---:|
| Up | 406 | 223 | 125 |
| Unchanged | 3102 | 440555 | 3271 |
| Down | 90 | 209 | 449 |

All 754 upward and 748 downward LAST changes retained. MID changed while LAST did not in 6373 eligible pairs. For upward LAST transitions, MID up 53.85%, unchanged 29.58%, down 16.58%. For downward LAST transitions, MID up 12.03%, unchanged 27.94%, down 60.03% (rounding applies).

## Limitations
Contemporaneous observed changes do not establish sequence, causality, future predictive performance, or execution feasibility. Intra-batch timing and intermittent sampling prevent exact ordering of underlying market events. Single session, non-independent repeated observations. No raw recording or security-level results published; no production code changed.

Checkpoint 005: completed contemporaneous descriptive comparison.
