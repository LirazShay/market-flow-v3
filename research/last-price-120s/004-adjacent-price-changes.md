# 004 — Adjacent historical LAST changes

## Objective and hypothesis
Describe whether the magnitudes and signs of endpoint price changes in adjacent 120-second intervals are associated in this recording. This is an aggregate historical analysis, not a security ranking or a trading signal.

## Method
Locally parsed the original JSON, resolved every row reference using frame set and batch offset, and verified security ID alignment, positive prices and strictly increasing receipt timestamps. Retained main anchors t with complete recorded time coverage from t-120000 through t+120000. The past endpoint is the first actual observation at or after t-120000; the future endpoint is the last actual observation at or before t+120000. Both changes are percent changes relative to the initial observed price of their respective intervals. No interpolation or forward filling. Calculated Spearman correlations of signed returns and absolute returns, counts of same/opposite endpoint direction, and summaries by 120-second anchor blocks. Independently checked 2,790 endpoint selections with direct timestamp masks.

## Results
N=248,868 paired windows across 558 securities. Past interval duration min/median/max 117745/119482/119999 ms; subsequent interval 115641/119449/119999 ms.
- Mean absolute endpoint change: earlier 0.04589294%, later 0.04198957%.
- Spearman correlation, absolute changes: 0.36903913; signed changes: -0.03583525.
- Both endpoint changes nonzero: 17,702; same sign 8,310; opposite sign 9,392.
- Only one nonzero: 39,065; both zero: 192,101.
- Among pairs where both endpoint changes are nonzero, absolute-change Spearman correlation is 0.29055329. This is a retrospective subset, not an available-at-anchor condition.

| Anchor time (seconds) | N | Absolute-change rho | Signed-change rho |
|---|---:|---:|---:|
| [120,240) | 62496 | 0.420514 | -0.034819 |
| [240,360) | 62870 | 0.353734 | -0.004316 |
| [360,480) | 63612 | 0.345836 | -0.106532 |
| [480,600) | 59890 | 0.364712 | 0.006358 |

## Dependence sensitivity
Greedily retained anchors at least 240000 ms apart per security. N=1116 (2 anchors per security). Absolute-change rho 0.412947; signed-change rho -0.030869. Both nonzero 85, same sign 40, opposite 45, only one changed 163, neither changed 868. These are nested samples, not independent replications. Cross-security and temporal dependencies remain.

## Limitations
Endpoint changes differ from the any-up-within-horizon target of step 002. Zero endpoint changes may conceal intermediate movements. Pooled absolute correlation may reflect differences in typical activity across securities rather than within-security temporal persistence. Time block analysis uses the same session and is not a holdout test. No population-level CI or significance claim from a single session. No predictive parameters estimated. No raw data or individual security identifiers published.

## Conclusion
Magnitude association was positive across the observed blocks, while signed correlation was weak. The data do not establish reliable directional continuity or reversal. Further analysis is limited to historical aggregate statistical research, not operational security selection.

Checkpoint: S004_ADJACENT_CHANGES_VERIFIED.
Next: distinguish within-security variability from between-security heterogeneity in observed price changes.
