// Synthetic-only collector. No bank access, credentials or network calls.
function jsonCopy(value) {
  return JSON.parse(JSON.stringify(value, (_key, item) => {
    if (item === undefined || typeof item === "function" || typeof item === "symbol" ||
        typeof item === "bigint" || (typeof item === "number" && !Number.isFinite(item))) {
      throw new TypeError("Non-JSON value");
    }
    return item;
  }));
}

function requireObject(value, name) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(name + " must be an object");
}

function requireId(value) {
  if (typeof value !== "string" || !value.trim() || value !== value.trim()) throw new TypeError("Invalid identifier");
  return value;
}

function requireUtc(value) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) throw new TypeError("Expected ISO UTC timestamp with milliseconds");
  return value;
}

function buildBatch(snapshot, batchId, collectedAt) {
  requireObject(snapshot, "snapshot");
  requireId(batchId);
  requireUtc(collectedAt);
  if (!Array.isArray(snapshot.expectedIds) || !snapshot.expectedIds.length || !Array.isArray(snapshot.records)) throw new TypeError("Invalid snapshot arrays");
  const expectedIds = snapshot.expectedIds.map(requireId);
  const expected = new Set(expectedIds);
  if (expected.size !== expectedIds.length) throw new Error("Duplicate expected identifier");
  const seen = new Set();
  const records = snapshot.records.map((record) => {
    requireObject(record, "record");
    const securityId = requireId(record.securityId);
    if (!expected.has(securityId)) throw new Error("Unexpected identifier: " + securityId);
    if (seen.has(securityId)) throw new Error("Duplicate record: " + securityId);
    seen.add(securityId);
    requireObject(record.market, "market");
    requireObject(record.sourceTimes, "sourceTimes");
    if (Object.hasOwn(record.market, "Key") && String(record.market.Key) !== securityId) throw new Error("Mismatched market identifier");
    const measuredAt = requireUtc(record.measuredAt);
    if (measuredAt > collectedAt) throw new Error("Measurement is later than collection");
    const output = {
      measurementId: JSON.stringify([batchId, securityId]),
      securityId, measuredAt,
      market: jsonCopy(record.market),
      sourceTimes: jsonCopy(record.sourceTimes)
    };
    if (Object.hasOwn(record, "securityName")) {
      if (record.securityName !== null && typeof record.securityName !== "string") throw new TypeError("Invalid security name");
      output.securityName = record.securityName;
    }
    return output;
  });
  const missingIds = expectedIds.filter(id => !seen.has(id));
  return {version:1, sourceKind:"synthetic", batchId, collectedAt, expectedCount:expectedIds.length, receivedCount:records.length, missingIds, complete:missingIds.length === 0, records};
}

function createCollector({source, send, now=()=>new Date().toISOString(), newId=()=>crypto.randomUUID(), onEvent=()=>{}, intervalMs=1000, schedule=(fn,ms)=>setInterval(fn,ms), cancel=id=>clearInterval(id)}) {
  if (typeof source !== "function" || typeof send !== "function" || !Number.isFinite(intervalMs) || intervalMs < 1000) throw new TypeError("Invalid collector configuration");
  let busy=false, timer=null;
  async function collectOnce() {
    if (busy) { onEvent({type:"skipped", reason:"previous cycle active"}); return null; }
    busy=true;
    try {
      const batchId=requireId(newId());
      const snapshot=await source();
      const batch=buildBatch(snapshot,batchId,now());
      await send(batch);
      onEvent({type:"handed-off",batchId,receivedCount:batch.receivedCount,missingIds:batch.missingIds});
      return batch;
    } catch (error) {
      onEvent({type:"error",message:String(error.message || error)});
      throw error;
    } finally { busy=false; }
  }
  function tick() { void collectOnce().catch(()=>{}); }
  function start() {
    if (timer !== null) return;
    timer=schedule(tick,intervalMs);
    tick();
  }
  function stop() { if (timer !== null) { cancel(timer); timer=null; } }
  return {collectOnce,start,stop};
}

export { buildBatch, createCollector };
