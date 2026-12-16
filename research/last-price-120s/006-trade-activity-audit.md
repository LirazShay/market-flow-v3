# 006 — Historical trade-counter and LAST consistency audit

## Objective and hypothesis
Measure contemporaneous agreement between observed cumulative trade-counter changes and LAST changes, and reconcile the discrepancy noted in step 001. Hypothesis: price changes usually coincide with positive trade-counter increments; counter increments do not necessarily change LAST. This is a descriptive data-quality audit, not a forward-looking ranking or trading signal.

## Method
Read the full uploaded JSON locally. Decoded frame sets, batch offsets and row references; asserted row ID alignment and strictly increasing receipt timestamps for each security. Computed consecutive differences in LAST, trades, cashNIS and shares across 558 securities and 839 observations each. Classified trade-counter and LAST differences by sign. Independent scalar iteration over every pair reproduced all nine contingency cells from the NumPy calculation. Main/follow-up attribution uses the later observation's phase; the first sample per security has no previous sample.

## Results
N=467604 transitions, 1502 LAST changes (754 up, 748 down), 2296 positive trade increments, 465290 unchanged trade counters, 18 negative increments.

| Trade counter | LAST up | LAST down | LAST unchanged |
|---|---:|---:|---:|
| Positive | 741 | 736 | 819 |
| Zero | 7 | 6 | 465277 |
| Negative | 6 | 6 | 6 |

1477/1502 (98.3356%) LAST changes coincided with positive counter increments. Among positive-counter transitions, 32.2735% up, 32.0557% down, 35.6707% unchanged. Sum of positive counter differences: 6469 (not a verified distinct trade count due to counter regressions). 257 securities had at least one positive increment; 222 had at least one LAST change. Main transitions: 311922, positive-counter transitions 1628, coincident price changes 1035 (63.5749% of positive-counter transitions). Follow-up transitions: 155682, positive-counter transitions 668, coincident price changes 442 (66.1677%). These are descriptive segments of the same session.

## Reconciliation
Exactly 13 price changes occurred with zero trade-counter difference; 12 with a negative difference. Their sum, 25, matches the nonpositive-increment count in step 001. The recorder's 13 is consistent with a zero-only definition. Its exact implementation has not been independently inspected. All 18 negative trade increments coincided with negative cash and share counter increments. Zero trade increments coincided with zero cash and share differences in every case. Recorder flags contain 18 cumulative-decrease events and 6 source-time-decrease events. Negative increments must be flagged, not interpreted as negative trades.

## Limitations
Observations are sequential polling samples, not individual executions. Multiple trades may occur between samples, and same-interval co-occurrence does not establish causal or temporal ordering. Positive increments can include recovery from stale snapshots. No valid population-level confidence interval from one short session; no forward prediction or profitability claim. No raw observations or security identifiers published.

## Conclusion
The counter and LAST data are largely contemporaneously consistent, with a small set of counter regressions and zero-increment price changes. Directional changes during positive-counter intervals are nearly symmetric. No predictive rule is established.

Checkpoint: S006_TRADE_ACTIVITY_AUDIT_VERIFIED.
Next: descriptive consistency and distribution audit of historical cash turnover and share volume.
