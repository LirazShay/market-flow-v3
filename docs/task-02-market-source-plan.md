# Task 02 — Market data source integration (development plan)

Date: 2026-12-08. Base main: 7ebe8c3a198d79cf75a677812ac41ed7209aa6e3.
Development branch: feature/task-02-market-source.
Checkpoint: T02-S01_PLAN_RECORDED. Next: S02 design review only.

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
