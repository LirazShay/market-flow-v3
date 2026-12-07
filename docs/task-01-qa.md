# Task 01 — final review / native QA gate

Review R01–R05 completed for the synthetic path. Current status: code reviewed and isolated regression passed; native acceptance is blocked. Not a completed Task 01.

## Evidence

At R04 commit c9d476821d38828b55ab7679c3f1654bb6c20951, all nine saved logic test suites were fetched through GitHub and re-executed in a JavaScript isolate with imports/exports resolved into local function bindings (not the native Node module loader); URLSearchParams and structuredClone substituted with limited test shims. Counts: collector 18, sender 25, server protocol 27, store 18, dashboard 17, contract review 20, transport review 22, storage review 18, dashboard review 17. Total 182 passed. Native-only modules and the updated smoke test passed syntax compilation after stripping imports/exports; referenced dashboard DOM IDs exist. This is not native module, SQL or browser execution.

Direct versions pinned to npm releases confirmed on 2026-12-07: ws 8.23.1, @duckdb/node-api 2.0.1-r.1 (the npm package release, not the engine version). Sources: https://www.npmjs.com/package/ws?activeTab=versions and https://www.npmjs.com/package/@duckdb/node-api . Prior native probe: Node v22.16.0, npm 10.9.2; dependencies not installed/cached and registry lookup failed EAI_AGAIN. Installation, lockfile generation, transitive dependency audit and native QA remain unverified; no fabricated lockfile.

## Run locally (Windows)

1. Obtain the synthetic test version from main after the authorized merge.
2. Use Node.js 22 or newer supported LTS. In the repository root run:
   ```sh
   npm install
   npm run test:all
   ```
3. Keep port 8765 free for tests. The native integration test uses a temporary DB and its own server. It attempts four batches of 561 synthetic rows, reports acquisition gaps, elapsed durable throughput and ACK latencies; checks 750–1500 ms acquisition gap tolerance, reads actual rows, validates partial/replay/conflict/invalid input, checks ingress counters and static assets, confirms independent DB counts and restart.
4. After successful tests, run npm start and open http://127.0.0.1:8765/ . Start short synthetic collection; check displayed coverage, queue, stored count, rates, history and errors. Stop; confirm history remains. Restart server and verify persistence. No bank session or account data.
5. Retain the real test output; review generated package-lock.json and npm audit before final acceptance.

## Acceptance

| Requirement | Status |
|---|---|
| WebSocket to DuckDB | Implemented; native execution pending |
| Database rows match dashboard | Implemented; native execution pending |
| Persistence on restart and disconnected read | Implemented; native execution pending |
| Replay, missing, invalid input, ACK ordering | Isolated regression passed; native execution pending |
| One-second synthetic cadence and durable throughput | Native measurement pending |
| Authorized live source | Not implemented; permission, compatibility, source rate unverified |
| Manual browser and user acceptance | Pending |

No further features or review loops before evidence. No Actions or prolonged tests. User explicitly authorized merging the synthetic implementation to main for local testing on 2026-12-07. This supersedes the earlier hold on merging, not the native acceptance gate. Merge is not evidence of passing native QA or live-source readiness. TASK.md is the scope authority.
