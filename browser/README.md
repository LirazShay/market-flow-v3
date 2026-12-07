# Task 01 — browser collector, checkpoint C01

The collector is synthetic-only. No banking requests, credentials, account access, or WebSocket implementation are included. The next checkpoint adds a loopback WebSocket transport. A future authorized source adapter must supply only approved market data; never pass arbitrary account responses, headers, tokens, or cookies.

`collector.mjs` provides an injected async source and sink, a 1000 ms target interval, non-overlap, explicit missing IDs, and error events. A skipped tick is not a measurement. Stopping cancels future ticks, not an in-flight handoff. The sink event is only handoff, not persistence confirmation. Transport retry (next checkpoint) must reuse the original immutable batch identity; new measurements must use new batch IDs.

Envelope v1: sourceKind (synthetic), batchId, collectedAt (UTC), expectedCount, receivedCount, missingIds, complete, records. Each record has measurementId derived from [batchId, securityId], securityId, optional securityName, measuredAt (UTC acquisition time supplied by source), market (original JSON field values), sourceTimes (original timestamp representations). No coercion of zero, null, empty or missing. Partial snapshots are transmitted as partial; invalid or duplicate IDs fail the cycle. Metadata from another source must not be presented as a fresh measurement; future authorized adapter requires separate timestamp provenance.

`synthetic-source.mjs` generates a configurable universe with the 60 field names from the repository fixture, not real prices. Run short checks with Node.js 20+:

```sh
node tests/collector.test.mjs
```

QA: 18 assertions executed on the same function definitions in the JavaScript tool isolate before committing. Node module execution and native browser timing were not executed. No Actions. No live source or DuckDB verification. 561 synthetic rows were assembled once (not a throughput benchmark).

Next: implement local WebSocket sender with explicit delivery versus persistence state, bounded buffering and retry identity; keep synthetic mode. Then implement local server and DuckDB. TASK.md remains the scope authority.
