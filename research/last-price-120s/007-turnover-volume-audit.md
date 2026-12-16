# 007 — Historical cash turnover and volume consistency

## Objective and hypothesis
Describe observed positive increments in cashNIS, shares and trades; check agreement of counter directions and consistency of cash and quantity units with LAST. This is a contemporaneous aggregate data audit, not a predictor or security-selection rule.

## Method
Read the complete original JSON locally. Decoded all 839 frames with 558 unique aligned security IDs each; checked finite numeric values and strictly increasing receipt times per security. Calculated consecutive differences in LAST, cashNIS, trades and shares (467,604 transitions). Positive trade increments define the descriptive active subset. Quantiles use NumPy linear interpolation. Spearman correlations use average ranks on the positive subset. Independently iterated over all consecutive pairs to reproduce sign counts, positive totals, and absence of sign mismatches. For single-increment transitions, compared delta cashNIS with delta shares * later LAST / 100, since LAST is in agorot; the comparison is a consistency check, not proof of individual trade records.

## Results
All three counter signs agreed for every transition: 2296 positive, 465290 zero, 18 negative. Positive sums: cashNIS 56401867, shares 2341952, trades 6469. Negative sums: cashNIS -270468, shares -5566, trades -44. Net changes: 56131399 NIS, 2336386 shares, 6425 trades. Neither positive sums nor net increments are independently verified distinct executions.

| Statistic (active intervals only, N=2296) | CashNIS | Shares | Trades |
|---|---:|---:|---:|
| min | 37 | 1 | 1 |
| p10 | 883.5 | 6 | 1 |
| p25 | 2749 | 26 | 1 |
| median | 8141.5 | 98 | 2 |
| mean | 24565.2731 | 1020.0139 | 2.81751 |
| p75 | 23799.25 | 408.5 | 3 |
| p90 | 57668.5 | 1634.5 | 6 |
| p95 | 100978.25 | 3817.75 | 8 |
| p99 | 263596.4 | 15073.45 | 15 |
| max | 891416 | 200000 | 104 |

Spearman rho: cash/trades 0.69199171; cash/shares 0.54485394; trades/shares 0.46304930. These are contemporaneous associations conditional on a positive increment.

Main (later sample phase): 1628 active intervals, 43136701 NIS positive increments, 1492764 shares, 4737 trade increments; median cash 8250 NIS, median shares 99. Follow-up: 668 active intervals, 13265166 NIS, 849188 shares, 1732 trade increments; median cash 7739 NIS, median shares 98.

Single trade increment: N=1011, median absolute difference between delta cash and delta shares * later LAST / 100 is 0.20 NIS; 1009/1011 (99.8022%) within 1 NIS; maximum difference 2.92 NIS. Multiple trade increments: N=1285; median absolute difference 0.50 NIS, 807 within 1 NIS. Multi-trade price averages need not equal LAST.

## Limitations
Negative increments can reflect corrections or stale snapshots; subsequent recovery may be double counted in positive sums. No reconstruction of distinct executions was attempted. Unequal polling durations and cross-security price differences affect interpretation. Main/follow-up are not independent samples; no generalization or population CI from one short session. No future price association, predictive weights, trading ranking, or execution inference established. Only aggregate findings are published; no raw data or individual security identifiers.

## Conclusion
Counter directions are internally consistent and the single-increment cash/quantity/LAST check supports the stated units. Turnover is highly right-skewed. The activity measures are correlated but not identical. These results describe the recording and do not establish prediction performance.

Checkpoint: S007_TURNOVER_VOLUME_AUDIT_VERIFIED.
Next: descriptive distribution of observed intrawindow volatility and sensitivity to polling intervals.
