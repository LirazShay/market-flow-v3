const assert = require("node:assert/strict");
const test = require("node:test");
const {createEngine, feeNis, affordableUnits, fromExperiment005Cycle, readRecording, demoBatches} = require("./engine.js");

function quoteBatch(second, bid, ask, changes = {}) {
  return {timeMs: second * 1000, quotes: [{id: "1", last: bid, bid, ask, bidSize: 1000, askSize: 1000, ...changes}]};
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

test("simulated execution waits for latency and prices both sides at observed LAST", () => {
  const engine = createEngine({latencyMs: 1000, holdMs: 1000}, undefined, "baseline");
  const [signal] = entrySetup(engine);
  assert.equal(signal.type, "buy-signal");
  assert.deepEqual(engine.ingest(quoteBatch(3, 10.01, 10.02, {observedMs: 2999})), []);
  const [buy] = engine.ingest(quoteBatch(4, 10.01, 10.02, {last:10.015}));
  assert.equal(buy.priceNis, 10.015);
  assert.ok(buy.costNis <= 5000);
  assert.equal(engine.ingest(quoteBatch(5, 10.05, 10.06))[0].reason, "target");
  const [sale] = engine.ingest(quoteBatch(6, 10.04, 10.05, {last:10.045}));
  assert.equal(sale.priceNis, 10.045);
  assert.ok(Math.abs(sale.netNis - (sale.units * 10.045 - feeNis(sale.units * 10.045) - buy.costNis)) < 1e-8);
});

test("LAST model sizes by cash and values both fees even with one-share displayed depth", () => {
  const e = createEngine({latencyMs: 1000, holdMs: 1000}, undefined, "baseline");
  entrySetup(e);
  const [buy] = e.ingest(quoteBatch(3, 9.99, 10.01, {last:10,askSize:1}));
  assert.equal(buy.units,499);
  assert.ok(Math.abs(e.snapshot().openNetNis + 2*feeNis(4990)) < 1e-8);
  e.ingest(quoteBatch(4,10,10.01,{last:null}));
  assert.equal(e.snapshot().openNetNis,null);
  assert.deepEqual(e.ingest(quoteBatch(5,10,10.01,{last:null})),[]);
  const [sell] = e.ingest(quoteBatch(6,null,null,{last:10.2,bidSize:1}));
  assert.equal(sell.units,499);assert.equal(sell.priceNis,10.2);
  assert.ok(Math.abs(e.snapshot().cashNis - 5000 - sell.netNis) < 1e-8);
});

test("a gap cannot release a position's capital or invent a sale", () => {
  const e = createEngine({}, undefined, "baseline");
  assert.equal(entrySetup(e)[1].type, "buy-filled");
  assert.equal(e.ingest(quoteBatch(8, 12, 12.01))[0].type, "unresolved");
  assert.equal(e.snapshot().unresolved.priceNis, 10);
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

test("equal LAST paths are distinguished by the book; cash and fees cannot change ranks", () => {
  function ranked(options) {
    const e=createEngine(options);
    for(let t=0;t<4;t++) {
      const last=10+t*0.01;
      e.ingest({timeMs:t*1000,quotes:[
        {id:"supported",last,bid:last-0.002,ask:last+0.003},
        {id:"widening",last,bid:9.99+t*0.005,ask:last+0.003},
        {id:"falling",last,bid:9.995+t*0.005,ask:10.045-t*0.003}
      ]});
    }
    return e.marketRows().map(r=>[r.id,r.score,r.eligible]);
  }
  const rows=ranked({});
  assert.equal(rows[0][0],"supported");assert.equal(rows[0][2],true);
  assert.ok(rows[1][1]<rows[0][1]);assert.equal(rows.find(r=>r[0]==="falling")[2],false);
  assert.deepEqual(ranked({budgetNis:1000,minFeeNis:10}),rows);
});

test("all profiles rank the full latest universe and retain their own session results", () => {
  const {PROFILES} = require("./engine.js");
  for (const profile of Object.values(PROFILES)) {
    const e = createEngine(profile);
    for(const b of demoBatches()) e.ingest(b);
    assert.equal(e.marketRows().length, 2);
    assert.ok(e.snapshot().closed > 0);
    assert.ok(Number.isFinite(e.snapshot().realizedNis));
  }
});

test("the strongest actionable two-sided wave wins, independent of quote order", () => {
  function run(reverse) {
    const events = [];
    const e = createEngine({}, event => events.push(event));
    for (const t of [0, 1, 2]) {
      const quotes = [["weak",0.001],["fast",0.04],["flat",0]].map(([id,step]) => ({
        id, last: 10+t*step, bid: 10+t*step, ask: 10+t*step+0.005, bidSize: 1000, askSize: 1000
      }));
      e.ingest({timeMs: t*1000, quotes: reverse ? quotes.reverse() : quotes});
    }
    assert.equal(e.marketRows()[0].id, "fast");
    assert.equal(events.find(event => event.type === "buy-filled").id, "fast");
    assert.ok(events.find(event => event.type === "buy-signal").score > 0);
    return events;
  }
  assert.deepEqual(run(false), run(true));
});

test("take-profit uses observed LAST net of two fees and losses at deadline remain in results",()=>{
  const e=createEngine({holdMs:3000});
  const [,buy]=entrySetup(e);
  assert.ok(buy.targetLastNis>10.015 && buy.targetLastNis<10.017);
  const q=(t,last)=>quoteBatch(t,9.99,10.02,{last});
  assert.equal(e.ingest(q(3,10.015)).length,0);
  assert.equal(e.ingest(q(4,10.015)).length,0);
  const sale=e.ingest(q(5,10.001)).at(-1);
  assert.equal(sale.reason,"timeout");assert.ok(sale.netNis<0);
  const other=createEngine();
  entrySetup(other);
  const profitable=other.ingest(q(3,10.017)).at(-1);
  assert.equal(profitable.reason,"target");assert.equal(profitable.priceNis,10.017);assert.ok(profitable.netNis>=1);
});

test("a gap remains unpriced until a subsequent valid sample closes at actual observed LAST",()=>{
  const e=createEngine();entrySetup(e);
  e.ingest(quoteBatch(9,20,20.1));
  assert.equal(e.snapshot().closed,0);e.ingest(quoteBatch(10,19,19.2,{last:null}));
  const result=e.ingest(quoteBatch(11,9,9.1,{last:9.05})).at(-1);
  assert.equal(result.reason,"gap");assert.equal(result.priceNis,9.05);assert.equal(e.snapshot().closed,1);
});
