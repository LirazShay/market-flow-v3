# 003 — Historical LAST observation stability

Scope: descriptive offline statistics only. No trading signals, recommendations, execution, or live integration. Source: 15-minute market recording, 2026-12-16; 839 complete frames, 558 securities, 468,162 observations. No raw recording or identifiers included here.

## Method
Decode each batch reference against its frame security set; verify row ID and one observation per security per frame. Compare the LAST available at each main frame end to the observed LAST values between 1 and 120 seconds after that end, inclusive, using actual batch receipt times. Follow-up frames provide outcomes. Observed price increases are not fills or profit.

## Results
All 560 main frames: 312,480 security-frame observations. 29,246 with any later increase (9.36%). 21,624 increase only; 21,339 decrease only; 7,622 both; 261,895 neither. Across the full recording: 754 upward and 748 downward observed price transitions, 222 securities changed price, 172 had an upward transition.

For five nonoverlapping outcome windows anchored at frame ends 1117, 122460, 244135, 366466 and 488016 ms, upward outcomes were respectively 59, 45, 41, 58, 58 out of 558 each: 261/2790 (9.35%). These windows remove temporal overlap but observations still share securities and market conditions. Two-minute groups of all main frames: 6457/63054, 5560/63054, 4605/62496, 6923/63612, 5701/60264.

## Limitations
One recording only; intermittent updates and sampling gaps; no independent-day validation. Repeated observations are not independent events. Baseline stability is not evidence of a predictive model or executable returns. No model fitting or optimization performed.

Checkpoint 003: descriptive baseline stability computed; no production code changed.
