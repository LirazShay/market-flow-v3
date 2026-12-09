# Local ingestion and DuckDB persistence

**Current Task 02 (2026-12-09):** [setup](../README.md), [market-only bookmarklet](../browser/LEUMI-BOOKMARKLET.md). Normal startup defaults to leumi, with no fixed origin setting or key. HTTPS origin syntax, fixed loopback host/port/path, protocol, single socket and payload/source validation remain. Origin identity is not authenticated; accepted records do not prove provider provenance. Legacy synthetic mode is internal test-only. No bank credentials. Source-scoped validation, measurement identity, batch lookup, dashboard telemetry and reads. Composite source/batch index, same 17-column table, 16 MiB expanded bulk JSON limit (not heap bound). Oversized batches rejected before transaction. Normal dashboard shows market records only; historical synthetic rows are retained. External fixture test uses the same market ingestion protocol with a disposable DB. Historical source rows may coexist. `npm run test:all` runs four native integration scripts after 25 logic suites, using temporary DBs, with port 8765 free. 461 isolated assertions passed; native execution delegated to user, provider access and cadence unverified.

The sections below describe historical Task 01 checkpoints.

Node.js 20+ (22+ supported LTS recommended for local QA), ws 8.23.1 and official @duckdb/node-api (pinned 2.0.1-r.1; API reference: https://duckdb.org/docs/stable/clients/node_neo/overview). Run npm install, npm test, npm run test:duckdb, npm start. Native package installation has not yet been executed in the GitHub-only workflow. No package lock generated yet. Default persistent path data/market.duckdb; MARKETFLOW_DB_PATH may override it. The server fails to start if DB initialization fails. /health reports whether storage is configured, not a verified persistence count.

C03 access controls remain: 127.0.0.1:8765, exact local origin, one active socket, 4 MiB payload, synthetic only. No bank or account data. No arbitrary SQL endpoint.

C04: one table market_data, one row per measurement. Stable measurement ID primary key; batch ID index and SHA-256 fingerprint of canonical full batch (object key order ignored, array order retained). Single serialized DB connection. Each nonempty batch is verified, written via one parameterized JSON bulk insert in a transaction, counted and checked, committed before returning success. Exact replay does not insert or update old timestamps; conflicting content or incomplete stored batch is rejected. Empty batches have no durable row in the single-table design, so explicitly rejected as EMPTY_BATCH (no measurement ACK); no invented rows. Partial nonempty batches retain missing IDs and counts. Ingress received_at captured before validation; stored_at is DB transaction timestamp, not exact physical commit time; ACK follows commit. Source times original JSON, acquisition and collection UTC, name presence explicit, market JSON retains scalar null/zero/empty/absent. Storage schema has no account identifiers. Synthetic allowlist remains; live source not implemented. Closing waits for queued writes; rollback failure disables further operations.

QA: 18 isolated store-core assertions actually executed with a fake transactional backend, NOT DuckDB. Native integration test provided (temporary DB, insert/replay/conflict/reopen, raw JSON and one table), NOT executed. Actual Node dependency resolution, SQL execution, persistence after process restart, native sockets and one-second throughput remain unverified. No Actions or load tests. Next checkpoint C05: local viewing interface reading real DB rows, counts and receipt timestamps, then short native end-to-end checks. TASK.md remains authoritative.

## C05 — dashboard

Open http://127.0.0.1:8765/ after npm start. The dashboard does not start collection automatically. Default synthetic count 561 is configurable within source bounds (1–10000); oversized messages fail visibly. Stop/resume preserve the in-memory queue. GET /api/dashboard?limit=25&offset=0 reads through a single serialized DuckDB operation. Fixed parameterized SQL, page size 1–100, no arbitrary SQL, no in-memory data fallback. All market keys present on the page plus full JSON detail; missing/null/empty/zero distinct. Historical rows remain frozen until navigation or manual refresh; metrics refresh every second. Offset pagination can shift as data arrives. Failed reads mark stale data.

Rates are persisted unique measurement counts with received_at/stored_at in the preceding 10 seconds divided by 10, not packets or exact commit time. Last batch by stored_at; median actual acquisition gap for common securities in the two latest acquired batches. Source-update cadence unknown. Last server error retained in RAM. Queries may become expensive with large history; not benchmarked. One dashboard read at a time.

QA: 17 isolated helper checks executed with mock URL parameters. Native URLSearchParams test saved. SQL execution, native HTTP/WebSocket, DOM and timing not tested. Next C06: short native end-to-end verification and explicit blocker reporting. No live bank connection.

## C06 — native verification gate

Run `npm run test:all` with dependencies installed and port 8765 free. The end-to-end test starts a real child server against a temporary DuckDB, sends four synthetic batches, verifies replay and conflicts, partial data, disconnected dashboard reads, independent DB counts and process restart. See [QA gate](../docs/task-01-qa.md). Native run is pending because the required packages are not installed in the available runtime. No results are claimed.

## R03 review
The store verifies actual rows (including market JSON, source timestamps, and identity) before commit and on identical replay. A replay mismatch rejects the batch, never repairs or overwrites history. First receipt time is immutable. Queue limit four; ambiguous transaction initialization/rollback disables operations until restart. Native execution and readback cost remain unverified. See ../docs/task-01-review.md.

## R04 review
Dashboard now exposes `ingress` separately from persisted database rates. Valid messages processed by the ingress gate count including repeats (ten calendar-second buckets including current second; reset on restart/clock regression), not unique measurements. Last received group may differ from last stored group. History request failures retry the same page; metrics refresh separately, with stale warnings and 4-second HTTP timeout. SQL avoids grouping the whole history by batch, but scans and offset paging still have unmeasured cost. Native verification pending.

## R05 final review
All nine saved logic suites passed isolated re-execution (182 assertions); native tests and dependency installation still pending. Exact npm direct versions pinned. Follow ../docs/task-01-qa.md; do not report native acceptance without output.

## SQL reference for AI and developers

See [DuckDB schema and query guide](../docs/duckdb-ai-reference.md) for the complete physical and JSON field dictionary, provenance, null semantics and read-only query templates.

**Current receiver simplification:** normal startup has one fixed market message format, no sender origin check, no alternate launch mode, no browser simulator assets. Legacy schema helpers and tests remain temporarily for compatibility with historical data. Native tests use external fixtures and disposable files. Existing rows are not modified.
