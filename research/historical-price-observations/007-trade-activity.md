# 007 — Trade activity and contemporaneous LAST changes

Scope: offline descriptive statistics only, no rankings, trading signals, or live integration.

## Method
Recomputed from the uploaded 2026-12-16 JSON using Python. Resolve refs through each frame's set and batch offset, assert matching row IDs and 558 unique securities per frame. Compare adjacent observed rows per security; count signs of differences in cumulative trades and LAST. No interpolation, future window, or fitted model.

## Results
839 frames; 468162 observations; 467604 adjacent pairs.

| Trade counter | LAST up | LAST unchanged | LAST down |
|---|---:|---:|---:|
| Increased | 741 | 819 | 736 |
| Unchanged | 7 | 465277 | 6 |
| Decreased | 6 | 6 | 6 |

2296 positive counter changes: LAST up 32.27%, unchanged 35.67%, down 32.06%. Sum of positive counter increments 6469 (not independently verified individual trades). 257 securities had at least one positive counter increment, 222 changed LAST, 35 had positive counter increments but never changed LAST. All 222 securities with changed LAST had at least one positive counter increment somewhere in the recording.

## Limits
Contemporaneous association only; cannot infer prediction or precise ordering within sampling intervals. Counter drops and intermittent sampling remain limitations. No model fitting, no individual securities or raw recording published, no production code changed.

Checkpoint 007: descriptive trade activity cross-tabulation completed.
