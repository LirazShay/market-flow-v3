# 002 — Observed LAST outcomes: descriptive baseline

## Objective
Measure the unconditional observed historical frequency of any LAST increase or decrease within 120 seconds. Hypothesis: the outcome frequency may vary across the recording. This is descriptive, not a trading or prediction model.

## Method
Parsed the entire original recording locally; resolved frame/batch references using sets and rows, verified row identifiers and strictly increasing per-security receipt timestamps. For each main observation at t with reference LAST p, selected subsequent observations with t < receipt <= t+120000 ms, including follow-up observations. Up iff any observed LAST > p; down iff any observed LAST < p. End direction uses the last observed sample within the horizon, not interpolation. Censored if recorded series ends before t+120000. No forward filling or minimum price threshold. Independently cross-checked 8,928 windows with direct timestamp masks and price comparisons. All checks passed.

## Results
312,480 valid main windows; zero censored and zero empty windows. Samples per future window: min 106, median 112, p95 114, max 115. Last sample lag relative to horizon endpoint: median 538 ms, p95 1104 ms, max 4359 ms.

| Outcome | Count | Rate |
|---|---:|---:|
| Any up | 29155 | 9.3302% |
| Any down | 28898 | 9.2480% |
| Up only | 21568 | 6.9022% |
| Down only | 21311 | 6.8200% |
| Both | 7587 | 2.4277% |
| Neither | 262014 | 83.8506% |

End direction: up 23,632; down 23,295; equal 265,553.

| Main start interval (seconds since capture start) | N | Any up | Rate |
|---|---:|---:|---:|
| [0,120) | 63054 | 6442 | 10.2166% |
| [120,240) | 63054 | 5545 | 8.7940% |
| [240,360) | 62870 | 4636 | 7.3739% |
| [360,480) | 63612 | 6904 | 10.8533% |
| [480,600) | 59890 | 5628 | 9.3972% |

## Dependence sensitivity
Greedily retained first main observation for each security, then first observation >=120000 ms after previous retained observation. Exactly 5 windows per security, 2790 total. Any up 260 (9.3190%), any down 271, up only 181, down only 192, both 79, neither 2338. Difference from full-sample up rate 0.0112 percentage points. This does not imply independence across securities or adjacent windows. Time-block rates are descriptive; no valid population-level CI or out-of-session generalization established from a single short session. Avoid naive binomial CIs on overlapping rows. No predictive or investment recommendation is inferred.

## Limitations and conclusion
Observed LAST can miss intragap trades, and observed price does not establish executable trades or returns. Main/follow-up division provides coverage rather than independent train/test samples. The descriptive unconditional observed-up frequency is 9.33% in this recording; not a forecast of future sessions. No raw observations or per-security results published.

Checkpoint: S002_OBSERVED_BASELINE_VERIFIED.
Next: descriptive distribution of observed price changes and excursion magnitudes.
