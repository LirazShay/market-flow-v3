# P004 — Multivariate descriptive confounding audit
Checkpoint: P004_MULTIVARIATE_DESCRIPTIVE_VERIFIED
Input: uploaded leumi-market-complete-2026-12-16T12-12-04-619Z(3).json, SHA256 debe46a94bf95a0279bf463d142faace0c6fcad6efc2c6354bdb95f82e44962a. Reconstructed and sorted source observations. Direct forward scan and reverse monotone stack agree for all 405108 eligible observations, 37139 positive. Nonoverlap sample 3906, 357 positive. No raw data or identifiers stored.

## Method
Y is the observed strictly greater LAST event within 120 seconds, complete horizons only.
A is retrospective number of price changes over entire recording, grouped 0,1–2,3–9,10+. X is each P003 descriptive variable in turn. For binary Y, total sum of squares T=N*p*(1-p), p=mean(Y). Marginal association M(X)=sum_x n_x*(p_x-p)^2/T (equals Cramer's V squared here). Incremental descriptive association after stratifying on A: D(X|A)=sum_a sum_x n_ax*(p_ax-p_a)^2/T. Empty groups contribute zero. D is the additional reduction in squared deviations from group means, not causal effect, not predictive performance. D/M is a descriptive ratio of these two quantities, not a causal fraction explained. A and full-record net direction incorporate future information and are strictly retrospective. No optimization or real-security scores.

## Results
Columns: variable,M,D,D/M; fractions not percentages.
full-record net direction,0.1667597141138498,0.022395333007833394,0.13429702207658922
price band,0.06464073682685734,0.004571429310587177,0.0707205631463008
base direction,0.034293544430672514,0.004749157473130077,0.138485465762541
book quality,0.004311667354978844,0,0
Activity alone M(A)=0.29211648727025197.
All 12241 incomplete-book and 4356 crossed-book eligible observations belong to retrospective constant-price securities. No within-activity book variation among changing securities; zero additional descriptive contribution is not proof of absence of a causal effect.

Nonoverlap sensitivity: greedily choose earliest eligible timestamp per security then next >=120000 ms after previous chosen timestamp. Columns variable,M,D,D/M.
full-record net direction,0.1683999118950089,0.024841241999705957,0.1475133907147977
price band,0.0650133851979431,0.004740044139299119,0.0729087421746666
base direction,0.032777087681479036,0.004126382486860395,0.12589228570151587
book quality,0.004296496144210628,0,0
Activity alone M(A)=0.2946303578791739.

Interpretation: the retrospective activity grouping accounts for much of the descriptive structure; marginal associations substantially exceed within-activity incremental associations. Conditioning on a future-dependent variable may remove or distort associations; no causal claims or independent significance claims. Neither marginal nor incremental associations are real-time ranking formulas. Next P005 compare aggregate evidence, coverage and robustness; later separate synthetic benchmark.
