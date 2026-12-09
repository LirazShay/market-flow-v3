# Browser collector — current Task 02 and historical Task 01

**Current (2026-12-09):** see [bookmarklet guide](LEUMI-BOOKMARKLET.md) and [root setup](../README.md). `leumi-source.mjs`, `leumi-client.mjs` and generated `leumi-bookmarklet.txt` add explicit credential-free authorized market-source support. No account/session access. `npm run build:leumi` regenerates the bookmarklet. The collector runs only after transport connects, retains unconfirmed batches in RAM, stops on refusal, and uses a 1000 ms scheduling target, not guaranteed full-source frequency. Additional source acknowledgements require sourceKind. Tests are isolated, native acceptance pending user run.

The sections below describe historical Task 01 checkpoints; synthetic-only statements refer to that version.

The collector is synthetic-only. No banking requests, credentials, account access, are included. A loopback WebSocket transport is implemented for synthetic batches. A future authorized source adapter must supply only approved market data; never pass arbitrary account responses, headers, tokens, or cookies.

`collector.mjs` provides an injected async source and sink, a 1000 ms target interval, non-overlap, explicit missing IDs, and error events. A skipped tick is not a measurement. Stopping cancels future ticks, not an in-flight handoff. The sink event is only handoff, not persistence confirmation. Transport retry must reuse the original immutable batch identity; new measurements must use new batch IDs.

Envelope v1: sourceKind (synthetic), batchId, collectedAt (UTC), expectedCount, receivedCount, missingIds, complete, records. Each record has measurementId derived from [batchId, securityId], securityId, optional securityName, measuredAt (UTC acquisition time supplied by source), market (original JSON field values), sourceTimes (original timestamp representations). No coercion of zero, null, empty or missing. Partial snapshots are transmitted as partial; invalid or duplicate IDs fail the cycle. Metadata from another source must not be presented as a fresh measurement; future authorized adapter requires separate timestamp provenance.

`synthetic-source.mjs` generates a configurable universe with the 60 field names from the repository fixture, not real prices. Run short checks with Node.js 20+:

```sh
node tests/collector.test.mjs
```

QA: 18 assertions executed on the same function definitions in the JavaScript tool isolate before committing. Node module execution and native browser timing were not executed. No Actions. No live source or DuckDB verification. 561 synthetic rows were assembled once (not a throughput benchmark).



## C02 — loopback WebSocket sender

Fixed endpoint: `ws://127.0.0.1:8765/ingest`. Only synthetic v1 envelopes accepted. Wire is the batch envelope with `type: "batch"` added. A single FIFO batch is outstanding; all unconfirmed serialized batches stay in RAM, including during reconnect. The sender copies each batch to an immutable string and retries that same string. Default retry delay 1 second; connection and acknowledgement deadline 5 seconds. Limits: 30 pending batches, 32 MiB UTF-8 wire budget total (not JS heap limit), 4 MiB per message. Overflow throws and emits an explicit event; existing queue retained. Collector continues to attempt its configured interval; rejected/overflow batches are not persisted and their loss is reported, not hidden. Stop retains the pending queue in RAM, cancels timers and closes the socket; resume retransmits it. Closing/reloading the page or browser crash loses RAM-only unconfirmed data. No durable client spool in this phase.

Server contract: text JSON `{"version":1,"type":"persisted","batchId":"...","persistedCount":N}` only after verifying all N records exist durably (including identical retransmissions). Count equals receivedCount, not expectedCount. A `rejected` message with version and batchId pauses transport and retains the head for inspection; no automatic retry of explicit rejection. Wrong or malformed acknowledgements do not release a batch. Server must validate envelope, origin, loopback binding, input limits and payload identity; reject conflicting replay and acknowledge only after commit. The local ingress server and DuckDB adapter are implemented in C04; native execution remains unverified. The `sent` event means submitted to WebSocket, never durable; `persisted` means server acknowledgement, not independent DB verification.

`synthetic-client.mjs` exports `startSyntheticClient({count,onEvent})`, wiring the collector to the sender. Run from a local served module when the server exists. `stop()`, `resume()`, `state()` are available; no external site injection, bank session or browser security bypass.

QA: 25 deterministic assertions executed on the same sender function with simulated socket/timer behavior. To repeat in Node.js 20+ run `node tests/websocket-sender.test.mjs` and `node tests/collector.test.mjs`. Native WebSocket, browser timing, collector integration module execution and database not yet tested. No Actions. See ../server/README.md for C04 local ingress and DuckDB adapter.

## R01 review
Shared synthetic validation is in contract.mjs, used by collector and server. Stop invalidates an acquisition that has not yet reached handoff; it does not undo a send already started. Synthetic extension fields are scalar and explicitly prefixed; unknown real market fields require a separate authorized-source review. See ../docs/task-01-review.md.

## R02 review
Sender validates the shared synthetic envelope before enqueue; empty batches fail explicitly without pausing later acquisition. Invalid/overflow attempts are counted. Late timer callbacks are ignored. Rejection pauses collector and sender independently of UI; the rejected head stays in RAM. Manual resume retries the same head. Closing/reloading the page still loses pending data. See task-01-review.md.
