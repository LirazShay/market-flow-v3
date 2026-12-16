# 004 — Repeated observation bias

Scope: offline descriptive statistics only; no ranking, signal generation, execution, or live integration.

## Reproducible method
Read the 2026-12-16 recording JSON. Decode each batch ref via sets[frame.set][batch.offset+i], verify ID and uniqueness per frame, retain actual batch observedMs and frame endMs. For every main-frame security, compare its LAST against subsequent observed LAST in [frame.endMs+1000, frame.endMs+120000]. Group positive observations by security and the first qualifying observed frame. A first-hit group is not necessarily an upward transition; repeated observations of an already higher price can qualify. Use no forward-fill.

## Verified results
- 839 frames, 558 securities, 468162 observations, 560 main frames.
- 467604 adjacent security observations: 466102 unchanged LAST, 1502 changed (754 up, 748 down). Identical row refs: 455246.
- 312480 main observations, 29246 positive (9.359319%), 28961 negative; both 7622; up only 21624; down only 21339; neither 261895.
- 1020 unique (security, first qualifying observation) groups; 555 groups first qualify at an upward observed transition, 465 otherwise. Mean group size 28.6725, maximum 114, 515 singleton groups. 28731 positive observations belong to nonsingleton groups (98.239%). Largest 102 groups account for 39.1883% of positive observations.
- Among 1280 within-security intervals between observed price transitions, quartiles are 6.1415, 23.5365, 73.2035 seconds. 336 securities did not change LAST.

## Interpretation
Neither positive observations nor first-hit groups are independent trades or realized profits. The data contain one brief market session, overlapping horizons, common market shocks, and intermittent sampling. No generalizable predictive accuracy can be inferred. Raw recording and identifiers are not included in the repository. No production code changed.

Checkpoint 004: repeated-observation bias quantified and baseline independently reproduced.
