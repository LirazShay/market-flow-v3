# Task 01 review and correction pass

Base: 14c214f24f9a554683a0dcbac130ec5acfbd47f2. Scope: existing synthetic ingestion implementation, no live bank/account access, no trading, no extra product features. GitHub source of truth; no Actions. Do not imply native QA passed.

Plan:
- R01 collector and shared data contract (this checkpoint).
- R02 sender, server ingress, lifecycle and error handling.
- R03 persistence, transaction/replay, SQL and resource use.
- R04 dashboard correctness, metrics, usability.
- R05 regression, dependency/reproducibility and native QA gate; delivery status against TASK.md.

R01 corrected contract drift: browser and server now use one shared synthetic schema, same identifiers, scalar market values, timestamp provenance, optional name, dense arrays and data-only objects. Unknown synthetic-prefixed scalar fields allowed; other unapproved fields rejected, not silently stripped. Reject unsafe integers and negative zero rather than silently change them during JSON serialization. This is not a live-source schema. Acquisition stopped before handoff is cancelled explicitly; an already dispatched batch may finish. Observer exceptions cannot turn a completed handoff into a failure. Interval bounded to timer range. Source field list copied.

QA: 20 regression assertions actually executed with the same function definitions in the isolated JS runtime; not native modules or browser. Existing collector test adjusted to match scalar synthetic extension contract. Existing 105 historical checks not rerun here. Native dependency/install/SQL/socket/browser gate remains pending. Next R02. No merge.
