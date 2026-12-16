# P100 — Final consolidated offline pattern study
Checkpoint: P100_FINAL_REPORT_VERIFIED (final report; no deployable stock selection model).
Source: leumi-market-complete-2026-12-16T12-12-04-619Z(3).json, SHA256 debe46a94bf95a0279bf463d142faace0c6fcad6efc2c6354bdb95f82e44962a. Fifteen minutes, 558 securities, 839 complete frames, 468162 observations. Final independent Python reruns confirmed baseline, all five marginal association tables, incremental associations in all five population views, and all 15 synthetic results. No raw data or identifiers committed.

## Historical outcomes and counts
For each security with observed prices P(t), eligible iff final observed time >= t+120000 ms. Y(t)=1 iff max observed P(s)>P(t) for t<s<=t+120000; otherwise 0. Censor incomplete windows regardless of early outcomes. All phases included; main-only sensitivity separately.
Eligible 405108, positives 37139, negatives 367969, censored 63054; rate 9.1676787%. Nonoverlap 3906/357 (9.1398%). Main 312480/29155, eligible followUp 92628/7984. 754 actual upward changes, 748 downward, 707 distinct first-hit endpoints. Positive-window median first hit 45873 ms; median max observed increase 0.12913223%. Observed price change is not a fill or return.

## Group statistics
Rows variable/category,n,positive. Rate=positive/n; effect in percentage points=100*(rate-37139/405108); lift=rate/(37139/405108).
Full-record LAST changes: 0,243936,0; 1-2,71148,5884; 3-9,60984,15025; 10+,29040,16230.
Full-record net direction: down,76956,11668; flat,252648,2084; up,75504,23387.
LAST NIS bands: <1,51546,905; 1-<10,134310,3681; 10-<100,149556,16709; >=100,69696,15844.
LAST versus base: down,175339,22418; flat,103414,85; up,126355,14636.
Book: incomplete,12241,0; crossed,4356,0; normal,388511,37139.
Full-record activity/direction are retrospective, incorporate future data and are not predictors.

## Comparative descriptive effect
M(X)=sum_g n_g*(p_g-p)^2/(N*p*(1-p)) = Cramer's V squared for binary Y. V=sqrt(M).
D(X|A)=sum_ax n_ax*(p_ax-p_a)^2/(N*p*(1-p)), incremental descriptive association after retrospective activity stratification A.
Columns X,M,D:
activity,.2921164873,NA
direction,.1667597141,.0223953330
price,.0646407368,.0045714293
base,.0342935444,.0047491575
book,.0043116674,0
Marginal order stable across full, main, eligible followUp, nonoverlap and varying-only views. Incremental order not stable. P005 details all five views. Retrospective varying-only 161172/37139 (23.0431%); book quality has no variation there. No iid significance, causal or future accuracy inference.

## Synthetic benchmark — factory inspection, no market inputs
P006 recipe reproduced in final stage with NumPy 2.3.5, sklearn 1.8.0. Ten seeds 6100–6109, 5000 training and 5000 test products per seed/scenario; batches of 50. 150000 test items total; 1000 batches per scenario. Columns scenario/method: rank1 positives /1000, top5 positives /5000, mean per-seed AUC.
additive/random:185,921,.501288
additive/single:481,2248,.759096
additive/equal:642,2558,.767136
additive/linear:678,2809,.804513
additive/quadratic:676,2788,.803563
interaction/random:166,908,.501355
interaction/single:330,1557,.597252
interaction/equal:628,2163,.600211
interaction/linear:789,2874,.621914
interaction/quadratic:785,3051,.803583
null/random:113,618,.501625
null/single:111,599,.497276
null/equal:106,585,.496981
null/linear:131,649,.507088
null/quadratic:138,612,.500092
Test positive prevalence: 9254/50000 additive; 8945/50000 interaction; 6008/50000 null.

## Pseudocode — retrospective aggregate reproduction
Decode by frame/batch/ref:
  id = sets[frame.set][batch.offset+i]
  if ref is null: skip
  row = map(fields, rows[ref])
  assert row.id == id
  append (batch.observedMs, batch.phase, row) to observations[id]
For each id, sort by observedMs; assert strictly increasing timestamps, positive LAST.
  activity = count of consecutive unequal LAST across complete recording
  direction = sign(final LAST - initial LAST)
  previousChosen = -Infinity
  For each observation i:
    if finalTime < time[i]+120000: count censored; continue
    y=0
    for j=i+1 while j<len AND time[j]<=time[i]+120000:
      if LAST[j]>LAST[i]: y=1; break
    update aggregate counts for all five categories and phase
    if time[i]-previousChosen>=120000:
      update nonoverlap aggregate counts
      previousChosen=time[i]
Compute rates and M and D from grouped counts, no per-security ranking output.
Category definitions: activity bins 0/1-2/3-9/10+; price bands agorot 100/1000/10000; base direction sign(LAST-base); book incomplete if any bid,ask,bidSize,askSize nonfinite or <=0; crossed if bid>ask; locked if equal; otherwise normal. No locked rows eligible. Repeated refs are fresh observations; no forward fill.

## Pseudocode — independent synthetic reproduction
For scenario in additive,interaction,null:
  for seed 6100..6109:
    rng = NumPy-compatible default_rng(seed)
    generate train then test, each 5000 rows:
      a,b,c independent Uniform(-1,1) (matrix row-major)
      z = -2+2*a+1.2*b+0.4*c (additive)
          OR -2+0.6*a+0.3*b+4*a*b (interaction)
          OR -2 (null)
      after all X drawn, draw 5000 independent U(0,1)
      y = U < sigmoid(z)
    methods: rng.random(5000), test a, test mean(a,b,c),
      fitted liblinear logistic on train X,
      fitted liblinear logistic on polynomial degree 2 X
    within each consecutive test batch of 50:
      stable descending sort by method score
      accumulate first label, sum first five, any first five
    AUC = P(score positive > score negative)+0.5*P(tie)
  aggregate counts / denominators, mean AUC across seeds.
Exact cross-language reproduction requires matching NumPy PCG64 random generator and sklearn liblinear solver behavior; generic JS RNG/solver may differ. No market data shared with simulation.

## Completion and limits
All eight deliverable categories addressed within descriptive/synthetic scope. Five descriptive variables studied; this is not an exhaustive search across all source fields. No operative real-security scoring or market model accuracy measured. In-sample finite-population prevalence differs from future predictive performance; overlapping labels and retrospective group definitions preclude interpreting rates as prospective accuracy. Synthetic results depend on invented factory distributions and cannot establish financial performance. P001–P007 contain detailed evidence and QA. No production code changed; no raw recording uploaded.
