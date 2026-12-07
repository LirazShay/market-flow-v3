# Task 01 — C06 native QA gate

## State

- Base C05 commit: d9aa7adae8f03cc50e7c1952227373a93e8d221f.
- Synthetic collector, WebSocket, server, single-table DuckDB adapter and dashboard implemented.
- Previous 105 assertions were executed in isolated logic/mock environments, not the native stack.
- C06 adds a native smoke test (real child server, real WS, real persistent DuckDB, dashboard read, restart). It has NOT been run.
- Local environment probe: Node v22.16.0, npm 10.9.2; ws and @duckdb/node-api unavailable, no cached matching packages. Native integration is blocked in the current workflow. No Actions, no external bank connection.

## Run on the local Windows machine

1. Obtain this development branch through GitHub. Install Node.js 20+ (supported by project).
2. In repository root: npm install
3. npm run test:all
4. npm start
5. Open http://127.0.0.1:8765/ and run a short synthetic collection manually. Stop and verify history remains. Restart the server and verify history again.

Port 8765 must be unused when running the smoke test. It launches its own process and uses a temporary DB, not data/market.duckdb. The smoke test attempts four scheduled batches of 561 synthetic rows (~3 seconds of acquisition), checks three gaps in 750–1500 ms tolerance, compares persisted rows with HTTP responses, tests replay/conflict/invalid/partial input, disconnect, independent SQL count and process restart. This is not sustained-load evidence or a browser-rendering test. The test reports measured gaps when run. Do not report acceptance until test output is available. A browser manual check remains necessary.

## Acceptance status

| Requirement | Evidence |
|---|---|
| WebSocket -> DuckDB | Implemented; native test pending |
| DB rows and dashboard agree | Implemented; native test pending |
| Persist after restart and disconnected read | Implemented; native test pending |
| Replay, invalid, missing data | Mock checks passed; native test pending |
| One-second synthetic acquisition | Target configured; actual cadence unverified |
| Live authorized data | Not implemented or verified; authorization/source capability not established |
| User acceptance | Pending |

No further infrastructure or features are needed before native verification. Do not merge or call task 01 complete on the strength of mock checks. Obtain native evidence and fix concrete failures; if runtime access cannot be established, stop at the gate and provide the short local test command. TASK.md remains the scope authority.
