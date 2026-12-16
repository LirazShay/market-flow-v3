# 006 — Sampling and trade-counter integrity

Scope: descriptive offline data quality audit. No ranking, prediction, trade recommendations, or live integration.

## Method
Independently decoded the uploaded 2026-12-16 JSON using Python. For each batch, resolved refs through the frame set and offset, asserted matching row IDs and uniqueness of all 558 securities per frame, then compared adjacent observations per security using actual observedMs. Counted gaps, last-price transitions and trade-counter changes. Quote validity requires positive BID and ASK and BID <= ASK. Calculated empirical percentiles with NumPy's default linear interpolation. No forward-fill.

## Results
- 839 frames, 468162 observations; 467604 adjacent pairs; all timestamps strictly increasing per security.
- 1502 observed LAST changes (754 up, 748 down); 1477 accompanied by a trade-counter increase, 13 unchanged counter, 12 decreased counter. 18 total counter drops including 6 without LAST change. The recorder's 13 priceChangesWithoutDealIncrement count corresponds to unchanged counter, not all non-increases.
- 2296 adjacent trade-counter increases; 455246 identical adjacent row refs.
- Adjacent observation gaps in milliseconds: min 665, median 1025, p95 1435, p99 1995, max 4617. 4645 gaps >2000 ms (0.99336%); 15 of 1502 observed LAST changes followed such gaps.
- Within-frame receipt span (last batch observedMs minus first batch observedMs): median 611 ms, p95 922 ms, max 2562 ms. 36 frames >1000 ms, 4 >2000 ms.
- 14162 observations had missing/nonpositive BID or ASK; 5034 had crossed quotes; none locked. Total 19196 invalid MID observations (4.10%).

## Interpretation and limits
The recorder is complete by observation count but not strictly periodic or simultaneous. A changed LAST with an increased counter is consistent with trading activity, not proof of exact trade time or execution at that price. Counters may reset and gaps may conceal intermediate movements. This audit independently corroborates most recorder quality metadata and clarifies the counter anomaly definition. No raw data or security-level results are published. No production code changed. No model accuracy measured.

Checkpoint 006: sampling and trade-counter audit complete.
