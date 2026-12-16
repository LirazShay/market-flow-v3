# Offline market observation study — P001
Status: P001_DATA_AUDIT_VERIFIED. New study, no prior models or results reused.
Scope: descriptive historical associations in the recording; separate synthetic ranking-method comparison only. No live feeds, real-security rankings, trading signals, execution or recommendation. No raw data committed.

## Input identity
Library file leumi-market-complete-2026-12-16T12-12-04-619Z(2).json (selected newest matching complete recording because no direct attachment was present).
Bytes 4857488; SHA-256 debe46a94bf95a0279bf463d142faace0c6fcad6efc2c6354bdb95f82e44962a.
Schema leumi-market-recorder/1; UTC 2026-12-16 11:57:04.548 to 12:12:04.555 (15 minutes).

## Reconstruction and audit
For each frame f and batch b, each index i in b.refs identifies the security via sets[f.set][b.offset+i]. Non-null refs identify rows[ref]; map row fields by fields array. Time is b.observedMs (monotonic ms), not frame time. Repeated refs are fresh unchanged observations. No forward filling. Assert matching row ID, valid index, no duplicate security in frame, positive finite last, strictly increasing timestamps per security, frame received count and manifest expected count.
Verified 839 complete frames, 2517 batches, 558 securities, 12916 stored row states, 468162 reconstructed observations, 0 missing, 0 invalid LAST. Each frame has 558 records. Per-security gaps median 1025 ms, p95 1435 ms, max 4617 ms; 4645 gaps >2000 ms. Consecutive LAST differences: 754 positive, 748 negative, 466102 zero; 336 securities constant, 222 varying. Source flags book incomplete 14162, crossed 5034; separate feature-specific eligibility needed.

## Observed outcome
For each security/time t with last observation >= t+120000 ms, label one iff any observed LAST strictly exceeds reference LAST in (t,t+120000]. Otherwise zero. Incomplete horizon excluded regardless of early outcome. Use every eligible observation (including followUp phase as user specified whole file); report main-only sensitivity separately. Observed events only, not unobserved intervening prices, fills or profits. Overlapping horizons are dependent.
Reference implementation: per security sort timestamps; for each observation i with complete coverage, find j=upper_bound(times,t[i]+120000); y=any(last[k]>last[i] for i<k<j). Independent check: reverse monotonic stack, popping prices <= current, then check nearest strictly greater observation timestamp <= deadline. Both methods returned 37139 positive.
All phases: 405108 eligible, 37139 positive, 367969 nonpositive, 63054 censored, rate 9.1676787424588%. Main: 312480 eligible, 29155 positive, rate 9.330197132616487%. FollowUp: 92628 eligible, 7984 positive, rate 8.619423932288294%, 63054 censored. All 558 securities have eligible observations.

## Planned checkpoints
P002: descriptive outcome distribution, phase/time and observation-dependence audit; P003: descriptive single-variable group associations and support; P004: descriptive multivariable associations and sensitivity, without real-market selection rules; P005: compare strength of aggregate evidence, avoid treating repeated windows as independent; P006: independent synthetic ranking benchmark, with invented non-market entities and reproducible metrics; P007: QA of computations and documentation; P100: final aggregate report, mathematical definitions and reproducible descriptive/synthetic pseudocode, distinguish sample performance and generalization. One meaningful checkpoint per user continuation. No guarantee of significance or predictive accuracy.
