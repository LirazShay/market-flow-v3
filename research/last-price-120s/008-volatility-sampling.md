# 008 — Historical volatility and sampling sensitivity

## Objective and hypothesis
Measure how retrospective thinning of observed LAST samples affects descriptive intrawindow price ranges, realized volatility and observed movement counts. Hypothesis: coarser sampling misses some intermediate price movements. No predictive ranking or security selection.

## Method
Parsed the full uploaded JSON locally, expanded frame/batch references using set and offset, asserted security-ID alignment, positive LAST, 558 distinct IDs per frame, 839 observations per security and strictly increasing receipt timestamps. Used the same greedy nonoverlapping main-anchor sample as step 002: first main observation, then first observation at least 120000 ms after previous anchor, for each security. Each of 2790 windows includes anchor and all actual subsequent observations through t+120000; verified all selections against direct boolean timestamp masks and verified full horizon coverage. Five windows per security. Compared original observations with greedy thinning: retain anchor, then first actual sample at least 5000 or 10000 ms after previously retained sample, always include last observed sample in window (even if closer than requested interval). No interpolation or forward filling. Range = 100*(max LAST-min LAST)/anchor LAST. Realized volatility = 100*sqrt(sum squared consecutive log-price differences). Both descriptive, not annualized. Up/down detection compares any retained price against anchor. Verified subset invariants: no increased range or newly detected direction in thinned samples. Full-sample nonoverlap up/down counts reproduce step 002.

## Results
N=2790 windows, 558 securities. 

| Metric | Original | 5-second thinning | 10-second thinning |
|---|---:|---:|---:|
| Total retained observations (including anchors) | 314339 | 65295 | 36270 |
| Median observations/window | 114 | 23 | 13 |
| Nonzero range windows | 452 | 450 | 449 |
| Any up | 260 | 255 | 252 |
| Any down | 271 | 268 | 261 |
| Consecutive observed price changes | 1047 | 885 | 817 |
| Mean range (%) | 0.05477084 | 0.05407487 | 0.05360400 |
| Mean realized volatility (%) | 0.05615732 | 0.05533740 | 0.05497058 |
| Conditional nonzero range median (%) | 0.16682307 | 0.16485448 | 0.16411379 |
| Conditional nonzero range p95 (%) | 1.08463548 | 1.09241707 | 1.09630787 |

Compared with original, 5-second thinning missed all movement in 2 windows, missed up events in 5, down events in 3, and reduced range in 23. 10-second thinning missed all movement in 3 windows, up events in 8, down events in 10, and reduced range in 35. Realized volatility decreased/increased/was unchanged (tolerance 1e-10 percentage points) in 44/34/2712 windows for 5 seconds and 58/45/2687 for 10 seconds. Coarser sampling need not monotonically reduce realized volatility, since merging same-direction increments can increase squared changes. Counts of consecutive observed changes are not counts of underlying trades.

## Limitations
Thinning is retrospective and preserves final observed samples, so it is not equivalent to a separate real polling system. Timing is irregular; observed extremes may already miss intra-gap prices. Windows are nonoverlapping within security except shared boundary observations if timestamps coincide, but cross-security and time dependencies remain. One recording cannot support population-level confidence intervals or generalization. No predictive weights, future ranking, or trading utility assessed. No raw data or security identifiers published.

## Conclusion
Thinning substantially reduces recorded intermediate change counts while mean observed range and realized volatility change modestly in this sparse sample. Some direction events are missed. These are measurement-sensitivity findings only.

Checkpoint: S008_VOLATILITY_SAMPLING_VERIFIED.
Next: aggregate historical dependence and uncertainty audit, including effective sample limitations and sensitivity to time blocks.
