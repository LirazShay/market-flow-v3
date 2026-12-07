# C03 — local ingress server

Node.js 20+; dependency: ws 8.x. Server uses the same JavaScript runtime as the existing collector. No database driver yet.

```sh
npm install
npm test
npm start
```

Open http://127.0.0.1:8765/health (JSON). This checkpoint reports storageConfigured=false. Only the exact local host and same-origin browser are accepted; no external site injection, bank account access or security bypass. Browser modules are served on an explicit path list. Single active socket and one in-flight batch, 4 MiB native WebSocket payload limit, no compression.

The actual server starts without a storage adapter. Valid messages close with 1013 (storage unavailable); **there is no production success ACK**. The injected persist interface must return {committed:true,persistedCount:N} only after a durable transaction. It must handle exact replay and detect conflicts (error code BATCH_CONFLICT). Tests use a fake storage adapter solely to verify ACK sequencing. C04 will implement DuckDB, including replay and a durable receipt; no memory store masquerades as DB.

The validator accepts synthetic v1 data only: synthetic IDs, exact envelope, counts, UTC acquisition times, stable measurement identifiers, matching market Key, nullable known fields and scalar Synthetic-prefixed extension fields. The synthetic allowlist deliberately rejects arbitrary account/unknown non-synthetic fields; it is not a general live-source schema. Unknown real market fields must be reviewed under a future authorized adapter, not silently dropped. Nested market values are rejected at this boundary; current documented market fields are scalar. Source times remain unparsed original strings. No raw payload logging. Access controls are a local development boundary, not authentication against other local processes.

QA: 27 assertions executed on the same protocol functions in the JavaScript tool isolate. Native Node execution, dependency installation, HTTP/WebSocket sockets, and DuckDB are NOT verified in this checkpoint. No GitHub Actions or load run. Run npm test locally to execute saved modules. Next checkpoint: C04 persistent DuckDB adapter, single table, transaction and replay checks. Keep TASK.md as authority.
