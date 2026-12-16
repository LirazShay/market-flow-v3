# P005 — Comparative descriptive evidence and stability
Checkpoint: P005_EVIDENCE_COMPARISON_VERIFIED
Input: uploaded (3).json SHA256 debe46a94bf95a0279bf463d142faace0c6fcad6efc2c6354bdb95f82e44962a. Recomputed directly from JSON refs with Python/NumPy/Pandas, using batch observation times, sorted per security, full 120s coverage, strict future LAST increase. Direct forward scan reproduced all P003 group counts and P004 aggregate metrics. 558 securities; 405108 eligible; 37139 positive; nonoverlap 3906/357. No raw data or identifiers committed.

## Marginal descriptive association
M(X)=sum_g n_g*(p_g-p)^2/(N*p*(1-p)), equivalent to squared Cramer's V for binary outcome. Columns: population,N,positive,M(activity),M(direction),M(price),M(base),M(book). Fractions, not percentages.
all,405108,37139,.29211649,.16675971,.06464074,.03429354,.00431167
nonoverlap,3906,357,.29463036,.16839991,.06501339,.03277709,.00429650
main,312480,29155,.28423986,.17274117,.05808391,.03521126,.00438770
followUp eligible,92628,7984,.32790585,.14721450,.09126740,.03131441,.00405507
retrospective varying only,161172,37139,.16448441,.03336638,.02166818,.00786409,0

## Incremental descriptive association after retrospective activity stratification
D(X|A)=sum_a,x n_ax*(p_ax-p_a)^2/(N*p*(1-p)).
Columns population,D(direction),D(price),D(base),D(book).
all,.02239533,.00457143,.00474916,0
nonoverlap,.02484124,.00474004,.00412638,0
main,.02540247,.00385661,.00406161,0
followUp eligible,.01842771,.02289521,.01270178,0
retrospective varying only,.02643323,.00539566,.00560544,0

## Evidence interpretation
Marginal ordering matches across all five views, but effect magnitudes change. In particular, incremental association ordering changes by phase and sampling approach. Price and base direction show much larger incremental association in eligible followUp than main. Activity and full-record direction are future-dependent retrospective descriptions, not predictors. Varying-only restriction also uses future observations. Nonoverlap sensitivity reduces repeated windows within each security, but does not establish independence across entities or periods; phases share outcome windows near the boundary. This finite-population analysis is not a statistical significance test, prediction accuracy or causal estimate. No deployable market ranking or thresholds derived.
Definitions and group counts remain in P003 and P004. Next P006: independent synthetic algorithm comparison on invented non-market entities, with reproducible metrics, no linkage to real securities.
