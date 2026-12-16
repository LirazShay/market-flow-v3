# 100 — Final descriptive research report

## Scope and status
The requested historical analysis of observed LAST movements has been completed within the limits of the recording. The requested optimized stock-ranking formula and its JS implementation have not been produced. No predictive model was fitted or compared, no independent session was available, and no claim of 90% predictive precision is supported. The reproducibility pseudocode below computes retrospective aggregate outcomes only.

## Evidence
| Stage | Document | Main result |
|---|---|---|
| 001 | [Quality](001-data-quality.md) | 468162 observations, 839 frames, 558 securities |
| 002 | [Baseline](002-observed-baseline.md) | 29155/312480 up, 28898 down, 7587 both, 262014 neither |
| 003 | [Magnitude](003-excursion-magnitudes.md) | Conditional medians up 0.13042061%, down 0.13762731%; p95 up 0.79176564%, down 1.22982321% |
| 004 | [Adjacent changes](004-adjacent-price-changes.md) | N=248868; Spearman absolute 0.369039, signed -0.035835 |
| 005 | [Within/between](005-within-between-variation.md) | Between rank mean 0.950756; within -0.193739, changes to 0.043597 in nonoverlap sensitivity |
| 006 | [Trade consistency](006-trade-activity-audit.md) | 1477/1502 price changes coincide with positive trade-counter increments |
| 007 | [Turnover](007-turnover-volume-audit.md) | 56401867 NIS positive increments; contemporaneous activity associations |
| 008 | [Sampling](008-volatility-sampling.md) | 2790 nonoverlapping windows; 10s thinning misses 8 up events |
| 009 | [Dependence](009-dependence-uncertainty.md) | 571 neighboring label changes in 311922 pairs; 99.8169% agreement |
| 010 | [Chronology](010-chronological-separation.md) | 62496 early, 59890 late, 126482 purged, 63612 warmup |

## Final independent recalculation
Reopened complete original JSON locally, resolved frame sets and batch references and validated row IDs, unique IDs per frame, positive LAST and strictly increasing observation times. Recalculated all main future windows with binary search on actual timestamps. Reproduced all baseline counts, terminal up/down/equal counts 23632/23295/265553, conditional median and p95 excursions, signed and absolute adjacent endpoint correlations, trade consistency counts, turnover/share/trade positive sums (56401867/2341952/6469), neighboring label change count, chronological group outcome counts, and nonoverlap sample (2790, up 260, down 271). This is a recalculation of selected central results, not an independent recording or a fresh validation of every earlier statistic.

## Interpretation
Observed price activity and directional predictability are distinct. The absolute-change pooled association is affected by between-security heterogeneity. Contemporaneous activity correlations do not establish future direction. There are many rows but few independent time blocks. A classification that always predicts no up event has 90.6698% accuracy and zero positive recall; accuracy does not establish a 90% positive precision claim. No defensible independent-session confidence interval is available. The previously examined late data cannot retroactively become an untouched holdout. Observed LAST is not an executable fill or profitability measure. No operational security-selection rules, fitted weights or ranking have been established. Several planned prospective feature association/model comparison experiments were not completed; this report does not imply that such models have been disproven.

## Offline reproducibility pseudocode
```text
require complete historical recording
fieldIndex = map each field name to its array index
histories = empty mapping
for frame in recording.frames:
    ids = recording.sets[frame.set]
    for batch in frame.batches:
        for i, ref in batch.refs:
            if ref is null: record missing; continue
            row = recording.rows[ref]
            id = ids[batch.offset + i]
            assert row[fieldIndex.id] == id
            append {t: batch.observedMs, last: row[fieldIndex.last],
                    phase: batch.phase} to histories[id]
for each historical series:
    assert timestamps strictly increase and prices finite and positive
    for each main anchor (t, p):
        if last timestamp < t + 120000: count censored; continue
        future = actual samples with t < sample.t <= t + 120000
        if future empty: count unavailable; continue
        up = max(future.last) > p
        down = min(future.last) < p
        maxUpPct = max(0, 100 * (max(future.last)/p - 1))
        maxDownPct = max(0, 100 * (1 - min(future.last)/p))
        terminalPct = 100 * (future.lastSample.last/p - 1)
        add outcomes to aggregate counters and distributions
report aggregate frequencies, conditional quantiles and censored counts
repeat with nonoverlapping anchors for dependence sensitivity
```
Do not interpolate or treat repeated references as missing. This describes historical outcomes only; it uses subsequently observed prices and cannot be used as a contemporaneous prediction or ranking.

## Completion
Descriptive study closed; original optimized ranking and independent validation goals not attained. No raw data or individual security identifiers published. No more stages are necessary to document this limitation.

Checkpoint: S100_DESCRIPTIVE_REPORT_COMPLETE.
