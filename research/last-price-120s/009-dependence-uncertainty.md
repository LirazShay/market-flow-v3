# 009 — Historical outcome dependence and uncertainty

## Objective and hypothesis
Quantify dependence among overlapping historical any-up labels and assess how it limits uncertainty estimates and interpretation of claims of 90% accuracy. Aggregate descriptive research only.

## Method
Locally decoded the complete JSON using frame set, batch offset and row references, asserting security ID alignment and strictly increasing per-security receipt times. Retained fractional LAST values (a preliminary integer conversion was caught and corrected before reporting). For each main anchor t, defined binary Y = any actual observed LAST > anchor LAST in (t,t+120000 ms]. Asserted full elapsed horizon coverage and independently checked 8928 windows using direct timestamp masks. Computed pooled Pearson (phi) correlations of paired binary labels at fixed per-security observation-index lags, reporting actual median time differences. Repeated the greedy nonoverlap sample from step 002. Calculated descriptive leave-one-anchor-time-block-out sensitivity. No predictive feature fitting.

## Results
558 securities x 560 main observations = 312480 labels; 29155 positive (9.330197%). Greedy nonoverlap sample: 558 x 5 = 2790 labels; 260 positive (9.318996%). Both reproduce step 002. Of 311922 neighboring label pairs, 571 differ; agreement 99.816941%. 400 securities had no positive labels and 158 had at least one, retrospectively.

| Index lag | Median elapsed seconds | Paired labels | Phi |
|---:|---:|---:|---:|
| 1 | 1.025 | 311922 | 0.989180 |
| 5 | 5.208 | 309690 | 0.951573 |
| 10 | 10.545 | 306900 | 0.908723 |
| 30 | 31.847 | 295740 | 0.762477 |
| 60 | 63.892 | 279000 | 0.571210 |
| 112 | 119.217 | 249984 | 0.304036 |
| 120 | 127.603 | 245520 | 0.300082 |
| 224 | 238.275 | 187488 | 0.259336 |

Pooled phi for adjacent nonoverlapping labels: 0.299000. Pooled dependence includes between-security heterogeneity; it is not a pure within-security serial correlation.

| Omitted anchor block (seconds) | Block N | Block positives | Block rate (%) | Remaining rate (%) |
|---|---:|---:|---:|---:|
| 0–120 | 63054 | 6442 | 10.216640 | 9.106108 |
| 120–240 | 63054 | 5545 | 8.794050 | 9.465733 |
| 240–360 | 62870 | 4636 | 7.373946 | 9.822924 |
| 360–480 | 63612 | 6904 | 10.853298 | 8.940884 |
| 480–600 | 59890 | 5628 | 9.397228 | 9.314304 |

Range of leave-one-block-out rates: 8.940884–9.822924%; descriptive sensitivity, not a confidence interval. Only five anchor time blocks, whose outcomes may overlap across blocks. No defensible population-level CI or precise effective sample size under unspecified cross-security/session dependence. As an illustration only, a naive independence-assuming Wilson 95% interval on all rows is 9.228717–9.432677%; this interval is invalid for population inference in this design and must not be reported as a valid CI.

Always-negative historical classification has accuracy 90.669803%, with zero sensitivity for positive events. Accuracy alone cannot establish predictive utility, and a 90% accuracy claim is distinct from 90% precision among predicted positives.

## Limitations and conclusion
One short recording, overlapping outcomes, cross-security dependency and between-security heterogeneity preclude reliable generalization. Even nonoverlapping same-security labels are associated. The evidence is descriptive and does not support a verified prediction formula or operational security-selection system. No raw data, identifiers or trading recommendations published.

Checkpoint: S009_DEPENDENCE_UNCERTAINTY_VERIFIED.
Next: assess feasible chronological separation and independent validation limits using only the available recording.
