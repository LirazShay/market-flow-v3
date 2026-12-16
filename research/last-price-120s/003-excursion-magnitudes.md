# 003 — Historical LAST excursion magnitudes

## Objective and hypothesis
Describe the distribution and asymmetry of observed upward and downward LAST excursions during 120-second historical windows. No predictive scoring or trading recommendations.

## Method
Decoded the complete original recording locally using frame sets, batch offsets and row references. Checked ID alignment, strictly increasing per-security receipt timestamps, complete horizon and nonempty future observations. For each main observation with positive reference price p at time t, selected samples in (t,t+120000 ms]. Upward excursion = max(0,100*(max(future LAST)/p-1)); downward excursion = max(0,100*(1-min(future LAST)/p)); terminal change = 100*(last observed future LAST/p-1). Magnitudes are percentages of the reference price, not realized returns. NumPy linear percentile interpolation; conditional quantiles exclude zero excursions. Threshold counts use a 1e-10 percentage point numerical tolerance. Rechecked 8,928 windows with direct timestamp masks; exact sample matches. Baseline counts independently reproduced: up 29,155, down 28,898, both 7,587, neither 262,014.

## Results
N=312,480 windows, 558 securities. Conditional positive excursion sample sizes: upward 29,155; downward 28,898.

| Statistic | Up (%) | Down (%) |
|---|---:|---:|
| p10 | 0.03272251 | 0.03260515 |
| p25 | 0.06439979 | 0.07032349 |
| p50 | 0.13042061 | 0.13762731 |
| Mean | 0.25047704 | 0.30905051 |
| p75 | 0.26825860 | 0.27662517 |
| p90 | 0.51618958 | 0.61080359 |
| p95 | 0.79176564 | 1.22982321 |
| p99 | 1.98598131 | 2.98888889 |
| Maximum | 6.12903226 | 7.41641337 |

Unconditional mean excursions including zeros: up 0.02337000%, down 0.02858084%.

| Minimum excursion (%) | Up count | Down count |
|---|---:|---:|
| 0.05 | 23740 | 24255 |
| 0.10 | 16952 | 17639 |
| 0.15 | 12954 | 13162 |
| 0.20 | 9780 | 9386 |
| 0.50 | 3070 | 3661 |
| 1.00 | 867 | 1741 |

Terminal changes: positive 23,632, negative 23,295, zero 265,553. Of the 29,155 upward windows, 5,523 (18.9436%) had terminal change <=0; 23,632 (81.0564%) ended above reference. Positive and negative terminal conditional medians are +0.13869626% and -0.13816926%. Among 7,587 both-direction windows, median upward excursion 0.08298755%, downward excursion 0.10857763%, terminal change 0%.

## Dependence sensitivity
Greedy per-security nonoverlapping sample (first main observation, then first >=120000 ms after previously retained start) gives N=2,790, up=260, down=271. Conditional up median 0.13331823%, down median 0.12338063%; conditional means up 0.26085938%, down 0.31360590%; p95 up 0.77864825%, down 1.18291216%; p99 up 2.137954%, down 3.23871904%. Central median ordering reverses; larger downward tail persists descriptively. The two samples are nested, not independent replications. No valid out-of-session confidence interval from a single short recording; no claim of statistical significance.

## Limitations and conclusion
Excursions are sampled maxima/minima, not fill prices, not returns, not evidence of profitability. Sampling gaps may miss extremes. Overlapping windows overweight repeated price changes; one short session cannot support population-level generalization. Conditional excursion medians are close, but downward extreme magnitudes were larger in both descriptive samples. No predictor has been estimated and no ranking formula has been established. Only aggregate results, no raw data or security identifiers, are published.

Checkpoint: S003_EXCURSION_MAGNITUDES_VERIFIED.
Next: descriptive analysis of historical price behavior, using past-only measurements and explicit time separation.