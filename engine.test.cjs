const assert = require("node:assert/strict");
const test = require("node:test");
const {createEngine, feeNis, affordableUnits, fromExperiment005Cycle, readRecording, demoBatches} = require("./engine.js");

function quoteBatch(second, bid, ask, changes = {}) {
  return {timeMs: second * 1000, quotes: [{id: "1", bid, ask, bidSize: 1000, askSize: 1000, ...changes}]};
}

function entrySetup(engine) {
  engine.ingest(quoteBatch(0, 9.98, 9.99));
  engine.ingest(quoteBatch(1, 9.99, 10));
  return engine.ingest(quoteBatch(2, 10, 10.01));
}

test("fees use the higher of the percentage and the floor, and buy fees fit in cash", () => {
  assert.equal(feeNis(1000), 3);
  assert.equal(feeNis(5000), 3.5);
  assert.equal(affordableUnits(10, 5000), 499);
  assert.equal(affordableUnits(10, 13), 1);
  assert.equal(affordableUnits(10, 12.99), 0);
});

test("market pricing waits for configured latency and pays the next ASK, including slippage", () => {
  const engine = createEngine({latencyMs: 1000, holdMs: 1000}, undefined, "baseline");
  const [signal] = entrySetup(engine);
  assert.equal(signal.type, "buy-signal");
  assert.deepEqual(engine.ingest(quoteBatch(3, 10.01, 10.02, {observedMs: 2999})), []);
  const [buy] = engine.ingest(quoteBatch(4, 10.01, 10.02));
  assert.equal(buy.priceNis, 10.02);
  assert.ok(buy.costNis <= 5000);
  assert.equal(engine.ingest(quoteBatch(5, 10.05, 10.06))[0].reason, "timeout");
  const [sale] = engine.ingest(quoteBatch(6, 10.04, 10.05));
  assert.equal(sale.priceNis, 10.04);
  assert.ok(Math.abs(sale.netNis - (sale.units * 10.04 - feeNis(sale.units * 10.04) - buy.costNis)) < 1e-8);
});

test("partial fills respect displayed depth, do not reuse a bid and reconcile cash including minimum fees", () => {
  const e = createEngine({latencyMs: 1000, holdMs: 1000}, undefined, "baseline");
  entrySetup(e);
  assert.equal(e.ingest(quoteBatch(3, 10, 10.01, {askSize: 30}))[0].units, 30);
  e.ingest(quoteBatch(4, 10, 10.01));
  assert.equal(e.ingest(quoteBatch(5, 10.2, 10.21, {bidSize: 12}))[0].units, 12);
  assert.deepEqual(e.ingest(quoteBatch(6, 10.2, 10.21, {observedMs: 5000})), []);
  assert.equal(e.ingest(quoteBatch(7, 10.2, 10.21))[0].units, 18);
  assert.equal(e.snapshot().closed, 1);
  assert.ok(Math.abs(e.snapshot().cashNis - (5000 + 30 * 0.19 - 9)) < 1e-8);
});

test("a gap cannot release a position's capital or invent a sale", () => {
  const e = createEngine({}, undefined, "baseline");
  assert.equal(entrySetup(e)[1].type, "buy-filled");
  assert.equal(e.ingest(quoteBatch(8, 12, 12.01))[0].type, "unresolved");
  assert.equal(e.snapshot().unresolved.priceNis, 10.01);
  assert.equal(e.snapshot().closed, 0);
  assert.throws(() => e.ingest(quoteBatch(8, 12, 12.01)));
});

test("005 archive retains group timestamps, names and shekel conversion", () => {
  const rawCycle = {runId: "run", sequenceEpoch: 1, cycleId: 1, completedMonoMs: 1500,
    samples: [{securityId: "42", groupReceivedMonoMs: 1100,
      fields: {last: 999, bid1: 998, ask1: 1000, bidSize1: 500, askSize1: 600}}]};
  const batch = fromExperiment005Cycle(rawCycle);
  assert.equal(batch.segment, "run/1");
  assert.equal(batch.quotes[0].observedMs, 1100);
  assert.equal(batch.quotes[0].ask, 10);
  const archive = {manifest: {catalog: {catalog: [{securityId: "42", name: "דוגמה"}]}}, records: [
    {candidate: {...rawCycle, cycleId: 2, completedMonoMs: 1750}}, {candidate: rawCycle}
  ]};
  const batches = [...readRecording(archive)];
  assert.equal(batches[0].timeMs, 1500);
  assert.equal(batches[0].quotes[0].name, "דוגמה");
});

test("a rising BID with a falling ASK stays visible and cannot qualify", () => {
  const e = createEngine();
  e.ingest(quoteBatch(0, 9.90, 10.03)); e.ingest(quoteBatch(1, 9.95, 10.02));
  e.ingest(quoteBatch(2, 10, 10.01));
  assert.equal(e.marketRows()[0].eligible, false);
  assert.match(e.marketRows()[0].reason, /ירידה/);
  e.ingest(quoteBatch(3, null, 10));
  assert.equal(e.marketRows()[0].id, "1");
  assert.equal(e.snapshot().quoteCount, 0);
});

test("horizon measures ASK to later BID with both fees, differentiates gross crosses from actual net gains", () => {
  const t = require("./engine.js").createOpportunityTracker(2, {});
  t.ingest(quoteBatch(0, 9.99, 10)); t.ingest(quoteBatch(1, 9.99, 10));
  assert.equal(t.snapshot().measured, 0);
  t.ingest(quoteBatch(2, 10.01, 10.02));
  assert.equal(t.snapshot().crosses, 1); assert.equal(t.snapshot().profitable, 0);
  t.ingest(quoteBatch(3, 10.04, 10.05)); t.ingest(quoteBatch(4, 10.06, 10.07));
  assert.equal(t.snapshot().profitable, 2); assert.equal(t.snapshot().episodes, 1);
  const r = t.forStock("1");
  assert.ok(Math.abs(r.netNis - (r.units*(r.bid-r.ask)-feeNis(r.units*r.bid)-feeNis(r.units*r.ask))) < 1e-8);
  t.ingest(quoteBatch(5, 10.1, 10.11, {bidSize: 1}));
  assert.equal(t.snapshot().missing, 1);
});

test("repeated matching outcomes mature chronologically and overlapping observations count once for ranking", () => {
  const e = createEngine({horizonSec: 3, minWins: 3, maxSpreadBps: 50});
  for (let t=0; t<=12; t++) {
    const bid = 10 + 0.02*t;
    e.ingest(quoteBatch(t,bid,bid+0.005));
    const matches = e.tracker.matches("1");
    for (let i=0; i<matches.length; i++) {
      assert.ok(matches[i].to <= t*1000);
      if(i) assert.ok(matches[i].from >= matches[i-1].to);
    }
    if(t<4) assert.equal(matches.length,0);
  }
  assert.ok(e.tracker.matches("1").length >= 3);
  assert.ok(e.tracker.snapshot().profitable > e.tracker.matches("1").length);
});

test("all profiles rank the full latest universe and retain their own session results", () => {
  const {PROFILES} = require("./engine.js");
  for (const profile of Object.values(PROFILES)) {
    const e = createEngine(profile);
    for(const b of demoBatches()) e.ingest(b);
    assert.equal(e.marketRows().length, 2);
    assert.ok(e.tracker.snapshot().measured > 0);
    assert.ok(Number.isFinite(e.snapshot().realizedNis));
  }
});

test("the strongest actionable two-sided wave wins, independent of quote order", () => {
  function run(reverse) {
    const events = [];
    const e = createEngine({}, event => events.push(event));
    for (const t of [0, 1, 2]) {
      const quotes = [["weak",0.001],["fast",0.04],["flat",0]].map(([id,step]) => ({
        id, bid: 10+t*step, ask: 10+t*step+0.005, bidSize: 1000, askSize: 1000
      }));
      e.ingest({timeMs: t*1000, quotes: reverse ? quotes.reverse() : quotes});
    }
    assert.equal(e.marketRows()[0].id, "fast");
    assert.equal(events.find(event => event.type === "buy-filled").id, "fast");
    assert.ok(events.find(event => event.type === "buy-signal").score > 0);
    assert.equal(e.tracker.snapshot().measured, 0);
    return events;
  }
  assert.deepEqual(run(false), run(true));
});
