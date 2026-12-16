# P002 — Outcome distribution and dependence audit
Checkpoint: P002_OUTCOME_DISTRIBUTION_VERIFIED
Input: uploaded leumi-market-complete-2026-12-16T12-12-04-619Z(3).json; SHA256 debe46a94bf95a0279bf463d142faace0c6fcad6efc2c6354bdb95f82e44962a, identical to P001. Reconstructed from original rows and references. No raw data or security identifiers committed.

## Methods and cross-check
For each security sort observedMs ascending and require t+120000 <= final observed timestamp. Direct forward scan uses observations with t < s <= t+120000; compare LAST strictly. Independently compute next strictly greater price using reverse monotone stack. All labels equal across the two methods.
405108 eligible, 37139 positive (9.1676787424588%), 367969 negative, 558 securities, 171 with positive labels. 754 actual consecutive upward changes, 748 downward, 466102 unchanged. 417 contiguous positive-label runs across securities. 707 distinct (security, observation index) first-hit endpoints; neither runs nor endpoints are independent trials.
Main: 312480 eligible, 29155 positive; followUp: 92628 eligible, 7984 positive. Use all eligible observations as defined in P001, even though source recorder originally designated main for candidate times.
Minute bins use floor(observedMs/60000), zero-based. Each row minute,n,positive:
0,31622,3340
1,31432,3102
2,31064,2844
3,31990,2701
4,31622,2210
5,31248,2426
6,31432,3219
7,32180,3685
8,28642,2902
9,31248,2726
10,31806,2480
11,30132,2749
12,30690,2755

## First-hit delay and maximum observed increase
For positive windows only, delay = first strictly greater observation time minus reference time; ms quantiles min/p10/p25/p50/p75/p90/max = 729,7476,20170,45873,79154,102605,119994. Half-open histogram [0,10000),[10000,30000),[30000,60000),[60000,90000),[90000,120001): 4854,8185,9777,7694,6629.
Maximum increase = 100*(max LAST in future window / reference LAST - 1). Conditional on positive labels, percent quantiles min/p25/p50/p75/p90/max = 0.00654922,0.06112469,0.12913223,0.26334026,0.49450549,6.12903226. These are retrospective outcomes, not execution or return estimates.

## Dependence sensitivity
Per security choose first eligible observation, then earliest eligible observation at least 120000 ms after previous chosen observation. Aggregate 3906 windows, 357 positive (9.13978494623656%). Difference from full-population rate approximately -0.028 percentage points. This does not establish independence across securities or future performance. All positive counts are descriptive finite-population statistics; no iid p-values claimed. Positive-count histogram across securities [0,1),[1,51),[51,101),[101,201),[201,401),[401,1000): 387,7,9,80,51,24.

Next: P003 descriptive single-variable group associations, without operational real-security selection rules. Synthetic ranking benchmark remains separate.
