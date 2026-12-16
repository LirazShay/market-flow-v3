# 001 — Offline data quality audit

## Objective and hypothesis
Verify whether the uploaded recording is structurally usable for descriptive historical LAST-price research with a 120-second observation horizon. No live trading, order execution, individual security recommendations, or raw data publication.

## Method
Parsed the complete JSON locally. Expanded every frame/batch reference using sets[frame.set][batch.offset+i] and rows[ref]; checked row ID and field count, uniqueness of IDs within frame, positive finite LAST, missing counters, per-security observation order, and consecutive observation differences. Repeated row references are fresh observations, not imputed data. Used batch observedMs, not assumed one-second spacing.

## Results
- 839 full frames, 558 securities each; 468,162 decoded observations, 12,916 referenced distinct rows.
- Main: 312,480 observations; follow-up: 155,682. No missing references or invalid LAST; zero missing cashNIS/trades/shares counters.
- All securities have 839 observations; no non-increasing observation timestamps.
- 467,604 consecutive observation intervals: median 1,025 ms, p95 1,435 ms, maximum 4,617 ms, 4,645 intervals >2 s.
- Within-frame first-to-last receipt span: median 611 ms, p95 922 ms, maximum 2,562 ms. Frames are not simultaneous.
- Minimum follow-up after any security's last main observation: 299,630 ms (maximum 300,172 ms).
- 1,502 consecutive LAST changes across 222 securities; 257 securities had at least one positive trade-counter increment.
- 455,246 consecutive identical row references (out of 467,604 transitions).
- 14,162 incomplete/nonpositive book observations; 5,034 crossed valid books; zero locked valid books.
- 18 negative increments in each cumulative counter (cashNIS, trades, shares). These are retained and must be flagged, not silently corrected.
- Independent definition of LAST change with nonpositive trade increment gives 25 cases; recorder reports 13 priceChangesWithoutDealIncrement. Definitions may differ; do not assume equivalence without investigation.

## Limitations
One 15-minute recording, only 10 minutes of main observation candidates, one market session. Main and follow-up are not independent development/test splits. Large row count is not independent sample size. Polling can miss intra-gap trades. LAST reaching a price is not evidence of executable fills or profit. Counter-derived changes spanning a reset need exclusion/flagging; book defects should not invalidate otherwise valid LAST data automatically.

## Conclusion
Structurally usable for observed-price descriptive research. Full 120-second follow-up coverage in elapsed time exists for all main observations, but intermittent sampling prevents claims about unobserved prices. No predictive performance, 90% claim, or operational ranking established. Next checkpoint: descriptive baseline of observed 120-second outcomes, with explicit overlap/dependence and censoring handling.

Checkpoint: S001_DATA_QUALITY_VERIFIED.
