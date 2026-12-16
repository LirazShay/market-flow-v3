# P101 — Historical coverage audit
Input uploaded (3).json SHA256 debe46a94bf95a0279bf463d142faace0c6fcad6efc2c6354bdb95f82e44962a. Actual local Python rerun reconstructed 468162 observations across 558 securities, asserted identities and strictly increasing per-security times. Direct forward window scan and reverse monotone stack agreed on every eligible binary outcome (zero mismatches). Eligibility: t+120000 <= final observation time for the same security, and t-first observation time >= required historical span. No assertion of continuous coverage; gaps may exist. All phases included, with main-only sensitivity. Columns: history seconds, eligible, positive, main eligible, main positive.
0,405108,37139,312480,29155
10,399528,36554,306900,28570
30,388926,35426,296298,27442
60,373302,33799,280674,25815
120,341496,30653,248868,22669
180,310435,27849,217807,19865
300,247193,22941,154565,14957
Rate = positives/eligible. These are historical prevalence statistics, not algorithm performance or trading recommendations. No real-security ranking model, raw data or production changes. Checkpoint P101_COVERAGE_VERIFIED.