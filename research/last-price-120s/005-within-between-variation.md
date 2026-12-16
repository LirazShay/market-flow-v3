# 005 — Within- and between-security variation

## Objective and hypothesis
Determine whether the pooled association of adjacent absolute endpoint price changes from step 004 primarily reflects differences between securities or temporal variation within securities. Aggregate retrospective description only.

## Method
Parsed the entire original JSON locally, expanded frame/batch references with set and offset, checked security IDs, positive prices and increasing observation times. Used the same main anchors, 120-second earlier and later endpoints as step 004, with first actual sample at or after the past boundary and last actual sample at or before the future boundary. Reproduced N=248868, pooled absolute Spearman rho=0.36903913298 and signed rho=-0.03583524804. Cross-checked 2790 endpoint selections with direct masks. Computed average-tie global ranks of absolute changes separately for each interval. Decomposed each rank into its security-specific mean (computed retrospectively from all retained anchors) and deviation from that mean. Pearson correlations of global ranks, group means repeated per observation, and deviations give pooled, between and within coefficients respectively. Verified covariance identity total=between+within numerically. These retrospective group means are not past-only features or a forecast. Repeated on greedily retained anchors separated by at least 240000 ms per security.

## Results
| Sample | N | Pooled rank correlation | Between rank-mean correlation | Within rank-deviation correlation |
|---|---:|---:|---:|---:|
| All | 248868 | 0.369039 | 0.950756 | -0.193739 |
| Nonoverlap | 1116 | 0.412947 | 0.588706 | 0.043597 |

558 securities; 180 had more than one distinct absolute change in each interval. All-sample rank covariance: total 733331633.8602, between 928964299.3469, within -195632665.4867 (rank squared units). Negative within component offsets positive between component. Nonoverlap rank covariance: total 16436.18638, between 15880.28931, within 555.89707. Unweighted Spearman correlation across per-security mean absolute changes: 0.915946 (all sample).

Raw absolute magnitudes (not ranks), sensitivity: all-sample Pearson pooled 0.075164, between 0.958234, within -0.322014; nonoverlap pooled 0.482792, between 0.443182, within 0.535531. Magnitude correlations depend strongly on sampling and scale.

## Limitations
Global ranks and group means are full-sample retrospective statistics and must not be used as available-at-anchor features. Overlapping intervals inflate repeated observations; nonoverlap has only two anchors per security and remains cross-sectionally dependent. Demeaning on a short sample can itself introduce dependence. A single session cannot support population-level confidence intervals or independent validation. No causal inference, directional forecast, security ranking or trading utility established. No raw observations or identifiers published.

## Conclusion
The positive pooled rank association is primarily between securities in both samples. The within-security rank association is not stable across sampling designs, so no reliable temporal persistence or reversal conclusion follows. The current data support historical descriptive findings only.

Checkpoint: S005_WITHIN_BETWEEN_VERIFIED.
Next: aggregate historical trade-activity and price-change coverage audit (not operational security selection).
