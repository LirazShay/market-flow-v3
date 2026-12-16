# 009 — Independent baseline reproduction

Scope: offline descriptive audit only. No model fitting, securities ranking, trading recommendations, or live integration.

## Method
Decoded the original uploaded JSON using Python and NumPy. Mapped each batch reference to the security ID in the frame's set and offset; asserted matching row IDs, unique observations, positive LAST and strictly increasing receipt timestamps for every security. For all 560 main frames, compared the observed LAST with later observations of the same security whose actual receipt timestamps fell in the inclusive interval [frame.endMs+1000, frame.endMs+120000]. Used binary searches on receipt timestamps and classified each window by whether any observed price was above and/or below its starting LAST. Counted right-censored windows separately.

## Reproduced results
- 839 frames, 558 securities, 468162 observations, 312480 main observations.
- 754 upward, 748 downward, 466102 unchanged adjacent LAST comparisons. 172 securities had an upward change; 222 changed at least once.
- Neither: 261895; up only: 21624; down only: 21339; both: 7622. Right-censored: 0.
- Any upward observation: 29246 / 312480 = 9.3593189964%.
- Latest main frame end: 599936 ms; earliest per-security final observation: 899344 ms.

## Conclusion and limits
The baseline counts in the earlier descriptive reports were reproduced exactly. This checks the baseline only, not every statistic in earlier reports. Overlapping windows, repeated securities and one short recording prevent treating these observations as independent trials. The LAST comparison is not a transaction or return. No predictive performance or profitability established. No raw data or individual security results published; no production code changed.

Checkpoint 009: independent baseline reproduction complete; descriptive audit closed.
