# 010 — Chronological separation audit

## Objective
Quantify the historical sample available after separating raw observation windows in time. No model fitting or operational ranking.

## Method
Decoded the original JSON locally; asserted unique aligned IDs per frame (558), positive floating-point LAST and strictly increasing per-security receipt timestamps. For all main anchors t, required full future elapsed coverage and measured any observed upward and downward LAST movement in (t,t+120000]. Classified anchors in this order: warmup if t-120000 is before the first observed timestamp for that security; early if t+120000 < 360000; late if t-120000 >= 360000; otherwise purged. The six-minute cutoff was chosen for approximately equal two-minute anchor ranges and full 120-second lookback and outcome separation, not optimized on labels. Checked actual sample boundaries for every early and late window. Independently compared 4464 early/late windows against direct timestamp masks for both outcome labels.

## Results
| Group | N | Any up | Any down | Both | Neither | Anchor receipt range (ms) |
|---|---:|---:|---:|---:|---:|---|
| Warmup | 63612 | 6486 | 6720 | 2087 | 52493 | 302–120824 |
| Early | 62496 | 5501 | 5680 | 1586 | 52901 | 121538–239650 |
| Purged | 126482 | 11540 | 11818 | 2784 | 105908 | 240123–479933 |
| Late | 59890 | 5628 | 4680 | 1130 | 50712 | 480166–599936 |

All groups contain observations from 558 securities. Total 312480 anchors, 29155 positive, reproducing stage 002. Early up frequency 8.802163%, late 9.397228%; difference 0.595065 percentage points. Early+late 122386 anchors (39.1657% of total). All direct checks passed. No individual security results or raw observations published.

## Limitations
Separation prevents overlap of raw data support between early and late windows under these definitions, but neither independence nor generalization follows. Earlier steps already examined the entire recording; the late group is not a genuinely untouched test set for this research. Both groups come from one short session and have strong within-group overlap. No model tested or trained; no confidence interval for independent future sessions established. A genuinely untouched additional recording is necessary for external validation. The observed-up label is not an executable fill or profit.

## Conclusion
Chronological separation is mechanically feasible but costly in available anchor coverage, and it cannot retroactively create a pristine holdout. The existing recording supports descriptive historical statistics, not a validated operational ranking or a 90% directional precision claim.

Checkpoint: S010_CHRONOLOGICAL_SEPARATION_VERIFIED.
Next: final synthesis of verified descriptive findings and reproducible offline outcome-analysis pseudocode; no live security-selection formula.
