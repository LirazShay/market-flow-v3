# P003 — Univariate descriptive population associations
Checkpoint: P003_UNIVARIATE_DESCRIPTIVE_VERIFIED
Input uploaded (3).json SHA256 debe46a94bf95a0279bf463d142faace0c6fcad6efc2c6354bdb95f82e44962a. Reconstructed 468162 observations by source fields and refs, sorted within security; direct forward scan and reverse monotonic stack agreed for all 405108 eligible labels (37139 positive). Nonoverlap subset 3906/357. All groups below are aggregate historical descriptions, not security scores, trading recommendations or future prediction. No raw observations or identities committed.

## Method
p0=37139/405108. For each category g, rate=positive/n, difference in percentage points=100*(rate-p0), lift=rate/p0. Cramer's V=sqrt(sum over cells((observed-expected)^2/expected)/N) since outcome binary. Descriptive only, not iid significance. Categories fixed for descriptive inspection, not optimized. Nonoverlap selects earliest eligible observation per security then next at least 120000 ms later. Retrospective activity and net direction use entire recording and inherently include future data; never interpret as prospective features.
Rows are group,n,positive,unique securities,nonoverlap n,nonoverlap positive.
### Full-recording number of consecutive LAST changes (V=.540478)
0,243936,0,336,2352,0
1-2,71148,5884,98,686,55
3-9,60984,15025,84,588,145
10+,29040,16230,40,280,157
### Full-recording net LAST direction (V=.408362)
down,76956,11668,106,742,110
flat,252648,2084,348,2436,20
up,75504,23387,104,728,227
### Observed price (LAST agorot divided by 100; left inclusive right exclusive, V=.254245)
<1 NIS,51546,905,71,497,8
1-<10,134310,3681,185,1295,36
10-<100,149556,16709,206,1442,160
100+,69696,15844,96,672,153
### Sign of observed LAST minus valid positive base (V=.185185)
down,175339,22418,255,1691,216
flat,103414,85,152,999,3
up,126355,14636,183,1216,138
### Book quality (V=.065663)
Incomplete if bid, ask, bidSize or askSize not finite positive; otherwise crossed if bid>ask, locked if equal, normal otherwise. No locked observations.
crossed,4356,0,6,42,0
incomplete,12241,0,17,118,0
normal,388511,37139,536,3746,357
Unique security counts can overlap for time-varying groups.

## Retrospective varying-only sensitivity
161172 eligible, 37139 positive (23.043084%). This filter uses entire recording and cannot serve as a real-time eligibility rule.
Price bins n,positive:
<1,6534,905
1-<10,29766,3681
10-<100,71148,16709
100+,53724,15844
Base sign:
down,96931,22418
flat,4678,85
up,59563,14636
All varying observations have normal books. Base sign group rates reverse order between up and down when restricted to retrospectively varying securities. Book quality association is entirely confounded with constant-price securities in this recording. Price-band differences remain but cannot establish causality.
Next P004: aggregate multivariable descriptive associations and confounding sensitivity, no real-security operational selection rules. Synthetic algorithm ranking comparison remains separate.
