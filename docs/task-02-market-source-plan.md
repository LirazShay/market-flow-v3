# Task 02 — Market data source integration (development plan)

Date: 2026-12-08. Base main: 7ebe8c3a198d79cf75a677812ac41ed7209aa6e3.
Development branch: feature/task-02-market-source.
Checkpoint: T02-S13_DASHBOARD_QA_VERIFIED_BROWSER_PENDING. Next: S14 end-to-end acceptance evidence review.

## Fixed outcome
Retain the existing synthetic source and add an authorized, read-only market-data source for Leumi, with a bookmarklet as the intended browser entry point where supported and authorized. Target one acquisition per second, transfer via WebSocket to a loopback-only server on the same computer, preserve measurements in DuckDB, and choose the source in the existing local dashboard. No trading, account information, credentials, security bypass, ranking, new research engine or MCP. Use the existing documentation; no separate repeated source feasibility research stage. Actual permissions, browser compatibility and achievable cadence remain acceptance conditions, not assumed facts. The final deliverable is the working system, not this plan.

## Baseline and constraints
Reviewed current main tree and core modules in the preceding conversation; branch head rechecked at the above SHA. TASK.md and docs/task-01-qa.md record 182 isolated assertions, but native npm, DuckDB, real sockets, DOM and local acceptance remain pending. Development continuation does not mark Task 01 native acceptance complete. Preserve existing regression tests and attempt available short native tests before delivery; report what could not be run. No Actions or prolonged load runs. GitHub is source of truth. Do not connect to bank sessions or handle private account data in development/testing. Use sanitized fixture data for tests. Historical internal-interface observations in docs/leumi-api are not an official access contract; do not circumvent restrictions. One-second scheduling target is distinct from actual source freshness and completion cadence (historical full snapshot ~5 s).

## Change map
- browser/contract.mjs: currently synthetic-only IDs, names, sourceKind and field validation. Define source-specific validation on a shared envelope; retain strict synthetic behavior and approved market-only fields. Test fixtures, missing/zero/null, timestamps, identity and invalid data.
- browser/collector.mjs and synthetic-client.mjs: currently synthetic batch construction with injected source. Generalize shared lifecycle without weakening validation; keep non-overlap and explicit skipped ticks. Intended authorized source integration must not handle session secrets.
- browser/websocket-sender.mjs: reuse bounded FIFO, immutable retries, persisted ACK semantics; validate both supported sources. Do not silently lose batches or present queued records as durable.
- server/protocol.mjs and local-server.mjs: current local-origin-only upgrade and synthetic validation. Preserve loopback restriction and explicit authorization; do not relax browser protections or broadly permit origins. Unsupported/unauthorized external connection must fail closed. Expose source status.
- server/duck-store.mjs, store-core.mjs: existing market_data has source_kind and JSON payload. Prefer keeping schema; review identity collision and replay behavior across sources. All dashboard metrics, latest batch, history and SQL examples must respect source filtering. Preserve existing history.
- web/index.html, dashboard.mjs and dashboard-core.mjs: explicit source selection and status; prevent synthetic and live measurements mixing. One active source by default, enforced consistently; switching must not mislabel or discard pending data silently.
- tests and docs: use existing test suites as baseline, add source-specific cases and short end-to-end tests with fixtures, update schema/query documentation and usage guide.

## Stages
One substantive segment per continuation, with a verifiable checkpoint; split oversized segments safely. No automatic advancement. Autonomous decisions within fixed scope, record substantial choices. Every development segment includes focused tests, self-review, fixes and recheck when feasible. Separate review passes below are cross-component, not excuses to repeat planning.

| Stage | Scope | Exit evidence |
|---|---|---|
| S01 | Baseline and focused plan | Verified base, plan and change map recorded |
| S02 | Design self-review | Shared envelope, source isolation, lifecycle, acceptance and failure cases decided |
| S03 | Shared source contract | Implementation preserves synthetic behavior |
| S04 | Contract QA and fixes | Positive/negative fixtures and regression evidence |
| S05 | Collector and browser entry | Shared collector and testable source interface; authorized bookmarklet entry as supported |
| S06 | Collector QA and review | Cadence, stop, partial, skipped, failure cases |
| S07 | Transport and local ingress | Source validation and connection policy, fail closed |
| S08 | Transport QA | Reconnect, ACK, rejection, bounds and isolation |
| S09 | DuckDB source isolation | Source-scoped reads, replay/identity correctness, preserved history |
| S10 | Storage QA | Fixture integrity, replay, restart tests where executable |
| S11 | Cross-component review | Demonstrable vertical slice using permitted fixture source, gaps documented |
| S12 | Dashboard source selection | Source-specific data and lifecycle/status |
| S13 | UI QA and fixes | Switching, stale reads, errors, regression |
| S14 | End-to-end QA | Short native or isolated tests, evidence separated |
| S15 | Architecture/code review | Findings prioritized by impact on deliverable |
| S16 | Security/reliability/performance review | No sensitive data, bounded resources, honest timing; no bypasses |
| S17 | Fix outstanding relevant findings | Fixes and targeted rechecks |
| S18 | Final regression | Recorded actual outputs and unresolved blockers |
| S19 | Delivery docs | Installation, source selection, safe operation, local QA guide |
| S20 | Final review and merge | Verified deliverable and QA limits; merge eligible work to main per task goal, never claim live verification without evidence |

## Acceptance
Existing synthetic workflow works; source selection is explicit; permitted market measurements travel through the shared pipeline and are durably stored without mixing sources; identical new observations retained, replays deduplicated, missing samples not invented; errors, latency, source freshness and actual cadence shown honestly; no personal/account information; documented local install and verification. Native/live verification remains a local acceptance gate. If authorization or supported access is unavailable, stop that portion and report the blocker rather than claiming a working live connection. Do not broaden scope to compensate. Merge does not equal live acceptance.

## Checkpoint S01
Plan only, no application changes or new test execution. Next S02 review the design against actual code, particularly source boundary, source-filtered SQL and pending batch switching. Do not implement S03 in the same segment.


## S02 — design self-review (2026-12-08)

Re-read contract, collector, sender, protocol, server, ingress metrics, store, SQL reads, dashboard mapping and refresh controller at S01 commit 1b24273fb05e42fa564741d8449f51a61281c242. Review is static; no application code or execution in S02. The following decisions refine S01, not expand the task.

| Finding in existing implementation | Decision | Owner stage |
|---|---|---|
| Validator and batch builder hardcode synthetic source, IDs and names | Keep v1 envelope, introduce explicit per-source rules; default existing APIs to synthetic for compatibility | S03–S04 |
| Primary key is measurement_id and replay lookup uses batch_id alone | Preserve legacy synthetic identity format; use a distinct source-qualified identity for additional source; lookup and compare by (source_kind,batch_id), not batch alone; no destructive migration | S03, S09–S10 |
| Origin check accepts only the local dashboard; one socket alone does not prove source identity | Preserve current local boundary; additional supported source must be explicitly authorized, and declared source must match trusted connection context. Unknown origin, invalid context or mismatched batch fail closed. No wildcard origin, browser security bypass or bank session data | S07–S08 |
| Sender validates queue but does not pin a source; stop leaves pending data in RAM | Pin each sender to its source; retain immutable retransmissions; stop collection then drain confirmed batches before intentional source switch. If not possible, retain pending work or clearly block switch; report unavoidable page-close loss. Never reinterpret queue contents under a new source | S05–S08, S12–S13 |
| Dashboard SQL aggregates all rows; ingress metrics and last error are global | Scope every dashboard query (including both interval subqueries, joins, history and counts), ingress counters and errors to selected source; default old calls to synthetic. Keep viewing selection distinct from active collector state | S09–S13 |
| Dashboard refresh revision tracks offset/limit only | Include selected source in request/revision; reset offset and old detail/table state on source switch; ignore stale responses. Disconnected history remains available | S12–S13 |
| Timer skips if previous source cycle still running | Keep non-overlap, bounded cancellation/deadline, explicit skipped/error reporting, distinguish actual observation interval from timer target and source update age. No invented samples; no attempts to exceed permitted rates | S05–S06 |
| Existing docs contain historical market samples, not an official access grant | Build/test source-neutral fixture pipeline, with an authorized provider boundary. Any real bookmarklet/source connection requires supported access, permission, and browser policy compatibility; no private endpoint/session automation or workarounds in absence of that evidence. Fixture results never constitute real-source proof | S05, S07, S14, S19 |

### Contract decisions for S03
- Retain existing synthetic v1 behavior, including measurement identity JSON([batchId,securityId]), name validation, fields, extensions, array bounds and UTC timestamps. Do not change historical rows.
- Shared envelope remains sourceKind, batchId, collectedAt, expectedCount, receivedCount, missingIds, complete, records (plus type/version as today). Source-specific dispatch must reject unknown kinds; default synthetic behavior must not loosen existing tests.
- Additional market-data shape must use explicitly approved market-only fields and per-field types/limits; do not accept arbitrary response objects, account identifiers, credentials, headers or opaque blobs. Security IDs are canonical strings, with no lossy numerical conversion; names optional and only from authorized market metadata. Source timestamps remain original strings/null with matching provenance; measuredAt is acquisition time, not exchange time. No inference of sub-minute update precision.
- Keep the existing 17-column physical schema unless later native evidence shows a necessary change. Preserve null vs missing vs zero vs empty, safe numeric values, partial coverage and immutable batch identity. Separate source-key namespace for additional source avoids collisions with legacy two-element JSON IDs.
- Test provider-shaped fixtures only in disposable test databases or isolated mock stores, never persist them into the normal user history as live observations. Runtime source availability must not be inferred from schema support. No third production mode required.

### Lifecycle and failure acceptance
| Scenario | Required behavior |
|---|---|
| Same values in a new observation | New record, distinct observation identity |
| Same batch replay, ACK lost | Original rows/times unchanged, same durable count |
| Same batch identifier from another source | Distinct namespace and source-scoped lookup; never update other source |
| Incomplete/empty acquisition | Explicit missing coverage; empty batch not a successful stored measurement |
| Source error/slow response | Show error or skipped cycle; do not fabricate fresh observations |
| Unauthorized source or mismatched batch | Reject before storage |
| Switching while pending data exists | Do not silently discard, relabel or mix queued data |
| Late dashboard response after switch | Ignore; no cross-source stale rows/metrics |
| Restart/disconnect | Previously committed history remains viewable; RAM-only unconfirmed data limitation disclosed |

### Review conclusion
No additional tables, server, research stage or framework required. Prioritize contract implementation now; implement and verify a fixture vertical slice before broader UI work. Source selection is a display filter and an explicit collection control, not permission to access an external service. Native baseline and permitted real-source acceptance remain open; these are not reasons to claim success or bypass access controls. S03 next, no implementation in S02.


## S03 — shared source contract (2026-12-08)
Implemented source-specific policy in browser/contract.mjs with explicit caller-selected source, synthetic default, legacy IDs unchanged, and source-qualified IDs for the additional source. The 'leumi' policy is a provisional market-only fixture shape based on the existing 60-field sample; numeric fields accept finite safe numeric values or null, string fields are restricted to identity/type/time fields, name optional and bounded. No synthetic extensions or caller allowlist expansion for this policy. No coercion. Timestamp keys must match recorded provenance. Digit-string IDs and types are provisional for documented fixtures, not an official provider contract. Metadata outside the 60-field record is not included yet. No new bank access, source client, transport enablement, storage or UI change. Default validator rejects additional-source batches, so existing ingress remains synthetic-only. New smoke suite included in npm test.
Initial candidate regression caught Array.map passing index to modified requireSecurityId signature; corrected by preserving single-argument legacy function and adding requireSourceSecurityId. Added explicit callback compatibility check. Executed actual candidate function bodies and saved test bodies in JS isolate (imports/exports stripped, not native Node): collector 18, contract review 20, server protocol 27, source smoke 17; total 82, all passed after correction. Static review: default synthetic gate preserved, namespaced identity, fixed field allowlist. Full contract QA in S04; native verification remains pending.


## S04 — contract QA and corrections (2026-12-08)
Reviewed committed S03 contract and related callers. Corrected two gaps: denseArray now rejects custom prototypes/array subclasses (inherited iterator or serialization behavior can violate validated coverage); standalone validateRecord now validates collectedAt before comparing timestamps. Standard arrays, existing synthetic API and identities preserved. Added source-contract-review.test.mjs to npm test. The new suite uses invented market values only, tests full 60-field shape, null/missing/zero/empty, provenance, canonical IDs, duplicate coverage, numeric precision, field bounds, unusual object/array shapes, source separation and default deny. Compared documented sample keys with allowlist: all 60 match. New suite failed against old code at custom-prototype case; passed after fixes. Six relevant logic suites re-executed in JS isolate with actual function/test bodies (imports/exports stripped); 166 assertions passed, including 59 new assertions. No native npm, DuckDB, browser or live test. No live source enabled. Schema validates structure, not real-world provenance or authorization; provisional field types still subject to supported source contract. Empty batch shape can represent missing coverage but storage must not acknowledge it as persisted. Next S05 only.

Additional S04 regression evidence: re-read committed functions and ran the remaining five saved logic suites (store-core 18, dashboard 17, transport-review 22, storage-review 18, dashboard-review 17) in the isolated JS runtime, with simple URLSearchParams and JSON structuredClone shims. All 92 passed. Combined S04 evidence: 258 passed assertions across all 11 suites (182 original, 17 S03, 59 S04). No native module loader, actual DB, DOM or network verification. No additional implementation or live access in this documentation update.


## S05 — shared collector and browser lifecycle (2026-12-08)
Generalized buildBatch and createCollector with an explicit sourceKind (synthetic default), source-specific ID validation, namespaced identities, detached values, and the existing non-overlap/stop behavior. Added shared createSourceClient to the already served collector module; synthetic-client delegates to it and retains its prior entry point. The generic entry requires an injected normalized snapshot source and sender factory; no implicit external transport or bank access. Source is fixed at creation, rejection stops the collector, synchronous rejection prevents startup, and arbitrary additional-source error text is not echoed. No server/transport/storage enablement in S05. The existing normalized snapshot contract is the provider boundary; no new simulator or production fixture mode.

Executed 155 assertions in 6 relevant saved suites in isolated JS (actual function and test bodies with imports/exports stripped): collector.test.mjs 18; contract-review.test.mjs 20; source-contract-smoke.test.mjs 17; source-contract-review.test.mjs 59; transport-review.test.mjs 22; source-collector-smoke.test.mjs 19. Native Node/browser/DB not run. Source collector smoke uses invented values and mocked transport only. Full lifecycle/deadline QA remains S06.

Live bookmarklet is NOT implemented: the available documentation describes a private historical bank interface, not a supported authorized provider entry, and actual browser compatibility remains unknown. Do not implement private-session automation or relax browser policy. To complete the intended live source, a supported read-only market-data interface with permitted automated access and its data contract is needed; the shared client can consume its normalized snapshots. Do not represent fixture collection as Leumi connectivity. Continue only directly relevant shared collector QA at S06; reassess the source blocker before expanding other work and do not substitute a new simulation project for the requested outcome.


## S06 — collector lifecycle review (2026-12-08)
Corrected stale interval callbacks after stop/restart, lack of acquisition deadline, late result handoff after timeout, cancelled acquisition rejection being reported as an ordinary failure, and partial startup rollback. Default acquisition deadline 10 seconds, configurable; cooperative AbortSignal where available. A noncooperative timed-out source keeps its acquisition slot until settlement; skipped cycles are explicitly reported, no overlapping requests or fabricated observations. Stop clears acquisition deadline and requests cancellation; already dispatched handoff may complete. Reused existing source contracts and synthetic entry. No additional source adapter, bank access, transport or storage changes. Added collector-lifecycle-review.test.mjs to npm test.

Executed 99 assertions across 5 relevant suites in isolated JS using actual function and test bodies (imports/exports stripped): collector.test.mjs 18; contract-review.test.mjs 20; transport-review.test.mjs 22; source-collector-smoke.test.mjs 19; collector-lifecycle-review.test.mjs 20. Lifecycle test uses injected fake timers/controllers; native timer/browser/network/DB behavior not verified. New timeout is acquisition-only, not proof of source freshness or one-second cadence. No live source enabled.

Goal checkpoint: the actual requested bookmarklet remains blocked as recorded in S05; do not proceed to general transport/storage expansion without addressing that gap. A supported read-only market-data interface with permitted automated use and its data contract is needed. The existing historical private interface documentation alone does not establish that. If not available, retain this branch as partial work and report blocker rather than merge as finished or build a substitute system. No Actions or merge.


## S07 — source-bound transport core (2026-12-08)
Following user clarification that historical API work was already performed, continued directly relevant shared pipeline work without repeating source feasibility research. Sender now fixes source at construction, always checks the shared contract even with an injected validator, and validates source-tagged receipts for additional-source batches. Synthetic receipts remain wire-compatible. Additional-source sender requires an explicitly supplied socket factory; fixture tests use mock sockets only. Server protocol accepts a trusted source context, default synthetic; mismatch rejected before storage or telemetry; ACK only after committed callback. Production local-server explicitly binds current same-origin connections to synthetic. No change to origin/host/path/loopback boundary, production startup, storage, or external access; no new network path for fixtures into normal history. Source fixture protocol exercised only with injected mock persistence.
111 assertions passed in 5 relevant suites (actual JS function/test bodies, imports/exports stripped): websocket-sender.test.mjs 25; server-protocol.test.mjs 27; transport-review.test.mjs 22; source-collector-smoke.test.mjs 19; source-transport-smoke.test.mjs 18. Native WebSocket/Node/DuckDB/browser not run. Actual supported source entry still absent; no claim of connectivity or permission. Next S08 review transport bounds, immutable retries, source mismatch and stale receipts; keep production fail-closed until supported source integration and source-isolated storage are available.


## S08 — transport review and corrections (2026-12-08)
Found that the optional sender validator could mutate an envelope after mandatory validation, and observer callbacks on ingress could mutate the validated batch before storage. Sender now captures validated wire and original identity/count before optional validation, passes a detached parsed copy, rejects if stopped during validation, and avoids echoing arbitrary additional-source validation error text. Ingress telemetry receives an independent parsed copy; persistence receipt count is checked against original validated count. Existing synthetic receipt format and connection boundary unchanged. No external provider access, production source enablement, or database changes.
New regression suite demonstrates failure against S07 (true), then passes with fixes; covers callback mutation, duplicate queue input, queue overflow, exact replay, old socket and wrong-source receipts, lost ACK, rejection and durable count. Executed 104 assertions across 5 suites in isolated JS, imports/exports stripped and mock sockets/timers/storage callbacks: websocket-sender.test.mjs 25; server-protocol.test.mjs 27; transport-review.test.mjs 22; source-transport-smoke.test.mjs 18; source-transport-review.test.mjs 12. Native Node, WebSocket and DuckDB not run. Actual live source still unimplemented; production remains synthetic-only. Next S09 source-scoped identity/replay and reads, preserve existing schema and historical data. No Actions or merge.


## S09 — source-isolated storage and reads (2026-12-08)
Kept 17-column market_data schema, primary key and existing batch index; added non-destructive composite source/batch index. Lookup/readback now keyed by (batch_id,source_kind), preserving legacy measurement IDs. DuckDB writes remain synthetic-only by default, with explicit internal allowedSources option for disposable integration tests; production startup and ingress unchanged. Count defaults to synthetic and accepts explicit source; dashboard summary, latest, both interval batches and their joins, and page rows use parameter-bound source scope. Added sourceKind query parsing with old pagination compatibility; API suppresses active-source connection, ingress and error status when viewing inactive source. Store validates source and captures read arguments before serialization. No migration/delete or user data touched.
67 isolated JS assertions passed: store-core 18; storage-review 18; dashboard 17; source-store-smoke 14; actual logic and test bodies with imports/exports stripped and simple URLSearchParams shim. New tests use in-memory fake database, not DuckDB. Native SQL execution, reopen, index creation and migration compatibility still pending S10; SQL is statically reviewed only. Source fixtures are invented and not written into production DB. SQL reference documentation and UI selection remain subsequent steps. No real source access or merge.


## S10 — storage review and integration coverage (2026-12-08)
Fixed replay/readback verification to require uniform received_at and stored_at across rows within a batch (single receipt and transaction). Existing stored row identities and schema unchanged. This detects inconsistent times, not uniform timestamp tampering. Added source-storage-review.test.mjs to npm test: cross-source corruption, wrongly scoped adapter, wrong insert source/time, rollback, commit failure, concurrency, partial coverage and scalar fidelity. New test fails against S09 at inconsistent receipt then passes after fix. 79 assertions passed in isolated JS (imports/exports stripped, simple URLSearchParams shim, fake DB): store-core.test.mjs 18; storage-review.test.mjs 18; dashboard.test.mjs 17; source-store-smoke.test.mjs 14; source-storage-review.test.mjs 12.
Added source-duck-store.integration.test.mjs to npm run test:duckdb. Uses a temporary persistent DB and invented values only; tests legacy index upgrade, default write gate, same batch IDs in two sources, different intervals (1s and 5s), empty source, filtered pagination, raw JSON, partial records, reopen and replay/conflict. Syntax checked only. Native Node/DuckDB execution is not available in the GitHub-only workflow; no actual SQL result, migration or restart verification claimed. Existing native suite retained. No production DB touched, no origin/source enablement, no merge. S11 next: connect existing components in isolated fixture review, record remaining gap to real supported source entry. Do not repeat source feasibility research or add unrelated features.


## S11 — cross-component fixture pipeline review (2026-12-08)
Added source-pipeline-review.test.mjs to npm test. Runs actual collector, sender, ingress gate, protocol, metrics, store core and receipt logic together, with invented source snapshots, mock sockets/timers, and transactional in-memory adapter. No new production mode, no provider access. Verified 15 assertions in isolated JS (imports/exports stripped), including same batch IDs across sources, partial coverage, commit held before ACK, lost ACK after commit, exact retry/replay, rollback and successful retry, conflicting replay, scoped readback and default ingress denial. Ingress counters measure arrivals (including retransmissions), not unique committed records. No native SQL, actual socket, browser or restart evidence. No application code changes needed for these scenarios.
Remaining integration gaps: (1) supported external source adapter/bookmarklet and browser-compatible authorized ingress absent; do not imply live connection; (2) production server remains synthetic-only, storage allows both only by explicit internal fixture configuration; (3) dashboard source selection and status separation remain S12/S13; source switch must not discard pending RAM queue or mislabel fixtures, keep active collector distinct from view filter; (4) native integration suites still unexecuted. No new feasibility research. S12 is the planned direct next step, not a substitute research system. No Actions or merge.


## S12 — dashboard source selection (2026-12-08)
Added RTL source view selector, explicit separate synthetic collection controls and status explaining additional source is history-only. Selection changes read filter, not collector or pending queue. Reset page, detail, table, metrics and view-specific errors immediately. Refresh controller includes source in every table/metrics request and revision; stale results/errors ignored. UI checks response source and every row before rendering; server returns configured ingress source independently from selected source and suppresses unrelated telemetry as in S09. Synthetic collection failures are shown in their own panel rather than attributed to selected view. No new live source or connection policy.
47 isolated logic assertions passed: dashboard-review.test.mjs 17; dashboard.test.mjs 17; source-dashboard-smoke.test.mjs 13; imports/exports stripped, simple URLSearchParams shim. Dashboard module syntax and 36 HTML IDs statically checked, no actual DOM/browser/native server execution. S13 deeper UI regression and lifecycle review next. No merge or production source enablement.


## S13 — dashboard review and corrections (2026-12-08)
Reviewed actual dashboard rendering and lifecycle. Corrected wrong-page responses and unrelated live telemetry being accepted, stale detached detail callbacks after switching away/back, misleading previous-page error after a source reset, unhandled resume errors, stopped-client control state and page bounds. Added source/page response validation before rendering. Extracted existing DOM setup into mountDashboard with injectable document/fetch/scheduler/client for tests; production auto-mount and routes unchanged, imports relative to same routes. No new UI mode. 
64 isolated JS assertions passed (dashboard-review.test.mjs 17; dashboard.test.mjs 17; source-dashboard-smoke.test.mjs 13; source-dashboard-view-review.test.mjs 17). New suite exercises actual UI handlers with fake DOM elements, fetch promises, collector state and timer; no real browser, CSS layout, native server or DuckDB execution. Source view does not stop/resume/recreate collector or discard queue. External source remains history-only and no actual adapter/authorized ingress implemented. No merge. Next S14 acceptance evidence, preserve distinction between native and mock results.
