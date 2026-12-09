# Browser sender

See [installation guide](LEUMI-BOOKMARKLET.md). The generated bookmarklet uses a credential-free market-data adapter for an authorized HTTPS market-only page. The collector targets a 1000 ms interval, never overlaps acquisition cycles, and marks missing records explicitly. It begins after local transport connects and stops acquisition on refusal. No account access.

## Single wire contract
Text JSON over `ws://127.0.0.1:8765/ingest`, WebSocket subprotocol `marketflow-v2`.

A batch has exactly the fields `type: "batch"`, `version: 2`, `batchId`, `collectedAt`, `expectedCount`, `receivedCount`, `missingIds`, `complete`, `records`. Each record contains `measurementId` (JSON string of [batchId, securityId]), numeric security ID as a string, `measuredAt` (UTC), `market` (approved original market fields), `sourceTimes` (original timestamps), and optional `securityName`. See [contract](contract.mjs). Missing, null, zero and empty values remain distinct.

Successful acknowledgement: `{"version":2,"type":"persisted","batchId":"...","persistedCount":1}`. It follows storage commit, including an identical replay. Rejection: `{"version":2,"type":"rejected","batchId":"...","code":"INVALID_BATCH"}`. A rejected head remains in memory and transport pauses. Only one batch outstanding; retry reuses exact bytes. Queue limits: 30 batches, 32 MiB total wire bytes and 4 MiB per message. Retry after 1 second; connection/ACK deadline 5 seconds. Closing/reloading loses unconfirmed RAM data.

Regenerate with `npm run build:leumi`. Run `npm test` for logic checks; `npm run test:all` includes native tests.
