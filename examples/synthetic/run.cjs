"use strict";

const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const {createEngine, PROFILES, DEFAULTS} = require("../../engine.js");

const scenarios = [
  {id: "rotating", name: "גל עולה שעובר בין מניות", seed: 57011},
  {id: "range", name: "דשדוש", seed: 57012},
  {id: "reversal", name: "עלייה והיפוך", seed: 57013}
];
const duration = 300;
const startingPrices = [10, 18, 32, 48, 72];
const names = ["דמה א", "דמה ב", "דמה ג", "דמה ד", "דמה ה"];
const round = value => Math.round(value * 100) / 100;

function seededRandom(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function drift(scenario, second, index, mid) {
  const anchor = startingPrices[index];
  if (scenario === "range") return 0.12 * (anchor / mid - 1);
  if (scenario === "rotating") {
    const leader = Math.floor(second / 75) % startingPrices.length;
    return index === leader ? 0.00032 : -0.000015;
  }
  const phase = (second + index * 13) % 100;
  if (phase < 30) return 0.00042;
  if (phase < 43) return -0.00105;
  return 0.000005;
}

function generate(scenario) {
  const random = seededRandom(scenario.seed);
  const mids = startingPrices.slice();
  const batches = [];
  for (let second = 0; second < duration; second++) {
    const quotes = mids.map((mid, index) => {
      const noise = (random() - 0.5) * (index === 4 ? 0.001 : 0.00065);
      const updated = mid * (1 + drift(scenario.id, second, index, mid) + noise);
      mids[index] = updated;
      const spread = Math.max(0.01, updated * (index === 4 ? 0.0024 : 0.0005 + 0.0003 * random()));
      const bid = round(updated - spread / 2);
      const ask = Math.max(round(bid + 0.01), round(updated + spread / 2));
      const depth = index === 4 ? 70 : 950;
      return {id: String(101 + index), name: names[index], bid, ask,
        last: random() < 0.5 ? bid : ask,
        bidSize: Math.floor(depth * (0.4 + random())), askSize: Math.floor(depth * (0.4 + random()))};
    });
    batches.push({timeMs: second * 1000, quotes});
  }
  return {format: "market-flow-v3-quotes", synthetic: true, scenario: scenario.id, seed: scenario.seed, batches};
}

function run(recording, profile, latencyMs) {
  const mode = profile === "baseline" ? "baseline" : "book";
  const overrides = mode === "baseline" ? {} : PROFILES[profile];
  let fees = 0, buys = 0;
  const engine = createEngine({...overrides, latencyMs}, event => {
    if (event.type === "buy-filled" || event.type === "sell-filled") fees += event.feeNis;
    if (event.type === "buy-filled") buys++;
  }, mode);

  // Freeze the current leader before its outcome is known. Compare it with the
  // median stock at the same entry and exit times, using identical fees and size rules.
  let pending = null;
  const pairs = [];
  for (const batch of recording.batches) {
    engine.ingest(batch);
    if (mode === "baseline") continue;
    if (pending && batch.timeMs >= pending.from + DEFAULTS.horizonSec * 1000) {
      const results = batch.quotes.map(q => engine.tracker.forStock(q.id))
        .filter(r => r?.from === pending.from && r.to === batch.timeMs);
      const leader = results.find(r => r.id === pending.id);
      if (leader && results.length >= 2) {
        const sorted = results.map(r => r.netNis).sort((a, b) => a - b);
        const median = (sorted[Math.floor((sorted.length-1)/2)] + sorted[Math.floor(sorted.length/2)]) / 2;
        pairs.push(leader.netNis - median);
      }
      pending = null;
    }
    if (!pending && batch.timeMs + DEFAULTS.horizonSec * 1000 <= recording.batches.at(-1).timeMs) {
      const top = engine.marketRows()[0];
      if (top?.eligible) pending = {from: batch.timeMs, id: top.id};
    }
  }
  const s = engine.snapshot();
  const valued = !s.unresolved && (!s.position || s.openNetNis !== null);
  assert.ok(Math.abs(s.cashNis + (s.position?.costNis ?? 0) - DEFAULTS.budgetNis - s.realizedNis) < 1e-6);
  return {buys, closed: s.closed, wins: s.wins, feesNis: round(fees), realizedNis: round(s.realizedNis),
    openUnits: s.position?.units ?? 0, openNetNis: s.openNetNis === null ? null : round(s.openNetNis),
    netIncludingOpenNis: valued ? round(s.realizedNis + (s.openNetNis ?? 0)) : null,
    comparedWindows: pairs.length, aboveMedian: pairs.filter(x => x > 0).length,
    profitableEpisodes: engine.tracker?.snapshot().episodes ?? null};
}

function output(file, data) {
  const destination = path.join(__dirname, file);
  const content = JSON.stringify(data) + "\n";
  if (process.argv.includes("--check")) assert.equal(fs.readFileSync(destination, "utf8"), content, file);
  else fs.writeFileSync(destination, content);
}

const summary = [];
for (const scenario of scenarios) {
  const recording = generate(scenario);
  output(scenario.id + ".json", recording);
  for (const latencyMs of [0, 1000]) {
    for (const profile of [...Object.keys(PROFILES), "baseline"]) {
      summary.push({scenario: scenario.id, profile, latencyMs, ...run(recording, profile, latencyMs)});
    }
  }
}
output("results.json", summary);
console.table(summary.map(({scenario, profile, latencyMs, closed, wins, netIncludingOpenNis, openUnits, comparedWindows, aboveMedian}) =>
  ({scenario, profile, latencyMs, closed, wins, netIncludingOpenNis, openUnits, comparedWindows, aboveMedian})));
