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

## R02 — transport and lifecycle review
Fixed prequeue shared-contract validation, empty batch handling, exact UTF-8 wire-size accounting, rejected input counts, stale timeout/reconnect callbacks, duplicate open, rejection code reporting and collector stop on server rejection outside the UI. One global ingress gate blocks overlapping writes across socket replacement and drains during shutdown. Server reports actual open connections and records errors even after socket closes. Empty batches are rejected before storage. Historical protocol fixture now includes all null source timestamp fields required by R01. Existing sender fixtures updated to valid contract. 22 assertions executed using the same transport/gate/client functions and a minimal injected test validator and mock sockets/timers; saved regression suite uses the real shared validator. Native transport, DB and browser checks remain pending; no merge. Next R03.

## R03 — persistence review
Single-table schema retained. Explicit INSERT columns; verify actual stored row contents, IDs, timestamps and batch hash before commit and on replay, not just aggregate count/hash. Original receipt remains unchanged on replay. Bounded readback (10001 rows, one beyond allowed batch size). Serial store queue limited to four active/queued operations; ambiguous begin or rollback failure disables further operations until restart. Shutdown attempts DB close even if server close fails. Materialized SQL results explicitly closed when supported. Added altered-row test to disposable native DB test, not executed. 18 new assertions executed on equivalent store logic against fake transactional backend with JSON clone shim; saved regression test uses actual modules. Native integration and actual throughput still pending. Full-history dashboard query cost remains for R04; readback cost unmeasured. No extra tables, no schema migration, no live source, no merge. Next R04.

## R04 — dashboard and read review
Separate valid ingress attempts (including replay, in-memory ten calendar-second buckets) from durable unique-row counts/rates (DuckDB); last actual received group visible even if not stored. Source cadence remains unknown. Replace full-history GROUP BY for two latest batches with two ordered selections and bounded batch join; total/rate scan and offset pagination remain, not benchmarked. Refresh controller ignores superseded responses, retries failed historical navigation, avoids concurrent fetches and keeps history frozen while metrics refresh; fetch timeout 4 seconds. Avoid rebuilding unchanged rows, label stale table, distinguish strings from numbers/null/missing. 17 isolated helper assertions executed using same functions and fake requests/clock; actual DOM, SQL and end-to-end tests pending. Next R05. No merge.

## R05 — final regression and delivery gate
Re-executed nine saved suites (182 assertions, all passed) in JS isolate using actual repository function bodies, injected URLSearchParams/structuredClone shims and mock dependencies. Native module loading, DOM, DuckDB, sockets not tested. Six native/UI modules or tests syntax-compiled with imports/exports removed; UI IDs matched HTML. Fixed exact npm direct dependency versions; extended native test to report durable rate and ACK latency, compare row identity/content/source times, verify ingress restart and static assets. Native packages unavailable in prior runtime probe; lockfile and native acceptance remain open. Review implementation complete, TASK.md not accepted. See task-01-qa.md. No merge.
