"use strict";

const {createEngine, PROFILES, DEFAULTS} = require("./engine.js");

const ranges = {
  targetNis: [0.01, 1000], maxLossNis: [0.01, 5000], holdMs: [1000, 3600000], latencyMs: [0, 3000],
  blockFallingAsk:[0,1],requireRisingBid:[0,1],requireFirmLast:[0,1],
  recentRiseMs:[100,120000], spreadPenalty:[0,5], wideningPenalty:[0,5],
  lookbackMs: [1000, 120000], minUpSteps: [1, 30], minRiseBps: [0.1, 200],
  maxSpreadBps: [1, 250], lastWeight: [0.01, 0.98], bidWeight: [0.01, 0.98], askWeight: [0.01, 0.98]
};
function rankingSettings(base, patch) {
  if (!patch || Array.isArray(patch) || typeof patch !== "object") throw Error("parameters must be an object");
  for (const [key, val] of Object.entries(patch)) {
    const range = Object.hasOwn(ranges, key) && ranges[key];
    if (!range || !Number.isFinite(val) || val < range[0] || val > range[1]) throw Error("Invalid ranking parameter: " + key);
    if ((key.endsWith("Ms") || key==="minUpSteps" || range[1]===1) && !Number.isInteger(val)) throw Error("An integer is required: " + key);
  }
  const settings = Object.fromEntries(Object.keys(ranges).map(k => [k, patch[k] ?? base[k] ?? DEFAULTS[k]]));
  if (Math.abs(settings.lastWeight + settings.bidWeight + settings.askWeight - 1) > 1e-7) throw Error("Weights must sum to one");
  return Object.freeze(settings);
}

function account(settings, listener) {
  const exits = {target:0, stop:0, timeout:0,gap:0}, journal=[];
  let holdTotalMs=0, feesNis = 0, peak = 0, drawdownNis = 0, signalBatches = 0;
  const engine = createEngine(settings, e => {
    if (e.type === "buy-filled" || e.type === "sell-filled") feesNis += e.feeNis;
    if (e.type === "sell-filled") { exits[e.reason]++; holdTotalMs += e.holdMs; }
    journal.push({type:e.type,timeMs:e.timeMs,id:e.id,name:e.name,priceNis:e.priceNis??e.referenceLastNis,
      units:e.units,feeNis:e.feeNis,netNis:e.netNis,reason:e.reason,holdMs:e.holdMs});
    if(journal.length>300)journal.shift();
    listener?.(e);
  });
  function metrics() {
    const s = engine.snapshot();
    const netNis = s.unresolved || (s.position && s.openNetNis === null) ? null : s.realizedNis + (s.openNetNis ?? 0);
    return {...s, netNis, feesNis, drawdownNis, signalBatches, exits:{...exits}, meanHoldMs:s.closed?holdTotalMs/s.closed:null};
  }
  function ingest(batch, ranked, entrySettings) {
    engine.ingest(batch, ranked, entrySettings);
    const rows = ranked ?? engine.marketRows();
    if (rows[0]?.eligible) signalBatches++;
    const {netNis} = metrics();
    if (netNis !== null) {
      peak = Math.max(peak, netNis);
      drawdownNis = Math.max(drawdownNis, peak - netNis);
    }
    return rows;
  }
  return {ingest, metrics, rows: engine.marketRows, journal:()=>journal.slice()};
}

function createLab(common = {}) {
  const profiles = new Map(), usedIds=new Set(), history = [], trades = [], recentQuotes=[];
  let selected = "balanced", lastTimeMs = null, count = 0, activeEntryProfile = null;
  const compact = (list, entry) => { list.push(entry); if (list.length > 100) list.shift(); };
  const live = account(common, e => {
    if (e.type === "buy-signal") activeEntryProfile = selected;
    compact(trades, {type: e.type, timeMs: e.timeMs, id: e.id, profile: activeEntryProfile,
      units: e.units, priceNis: e.priceNis ?? e.referenceLastNis, feeNis: e.feeNis, netNis: e.netNis, reason: e.reason});
    if (e.type === "sell-filled" || e.type === "buy-cancelled") activeEntryProfile = null;
  });

  function get(id) {
    if (!profiles.has(id)) throw Error("Unknown profile: " + id);
    return profiles.get(id);
  }
  function explain(reason) {
    if (typeof reason !== "string" || !reason.trim() || reason.length > 240) throw Error("A reason of 1–240 characters is required");
    return reason.trim();
  }
  function add(id, config, referenceId, reason) {
    usedIds.add(id);
    profiles.set(id, {id, config, referenceId, reason, startMs: null, simulation: account({...common,...config}),
      reference: referenceId ? account({...common,...get(referenceId).config}) : null});
  }
  for (const [id,p] of Object.entries(PROFILES)) add(id, rankingSettings(p, {}), null, p.label);

  function propose({id, base, parameters, reason}) {
    if (typeof id !== "string" || !/^[a-z][a-z0-9_-]{0,39}$/.test(id) || usedIds.has(id)) throw Error("Choose a new profile id");
    if (profiles.size >= 15) throw Error("This session already has 15 profiles");
    if (!parameters || !Object.keys(parameters).length) throw Error("At least one ranking parameter is required");
    reason = explain(reason);
    const config = rankingSettings(get(base).config, parameters);
    add(id, config, selected, reason);
    compact(history, {type: "proposed", id, base, compareWith: selected, reason, afterBatch: count, timeMs: lastTimeMs});
    return history.at(-1);
  }
  function activate({id, reason}) {
    get(id); reason = explain(reason);
    if (selected === id) return {id, alreadyActive: true};
    compact(history, {type: "activated", id, previous: selected, reason, afterBatch: count, timeMs: lastTimeMs});
    selected = id;
    return history.at(-1);
  }
  function ingest(batch) {
    // Validate the common input before changing any account.
    if (!Number.isFinite(batch?.timeMs) || batch.timeMs < 0 || (count && batch.timeMs <= lastTimeMs) ||
        !Array.isArray(batch.quotes) || batch.quotes.length > 1000) throw Error("Invalid or out-of-order quote batch");
    const ids = new Set();
    for (const q of batch.quotes) {
      if (!q || typeof q.id !== "string" || !q.id || ids.has(q.id)) throw Error("Invalid or duplicate security id");
      ids.add(q.id);
    }
    let selectedRows;
    for (const p of profiles.values()) {
      p.startMs ??= batch.timeMs;
      const rows = p.simulation.ingest(batch);
      p.reference?.ingest(batch);
      if (p.id === selected) selectedRows = rows;
    }
    live.ingest(batch, selectedRows, get(selected).config);
    recentQuotes.push(batch); if(recentQuotes.length>180) recentQuotes.shift();
    lastTimeMs = batch.timeMs; count++;
  }
  function comparison() {
    return [...profiles.values()].map(p => {
      const result = p.simulation.metrics(), baseline = p.reference?.metrics() ?? null;
      const ref = baseline ?? get("balanced").simulation.metrics();
      return {id: p.id, parameters: p.config, reason: p.reason, startMs: p.startMs,
        result, referenceId: p.referenceId ?? "balanced", reference: ref,
        forwardDeltaNis: result.netNis === null || ref.netNis === null ? null : result.netNis - ref.netNis};
    });
  }
  function leaders(id = selected, limit = 10, offset = 0, query = "") {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0 || typeof query !== "string")
      throw Error("Invalid page or search");
    const rows = get(id).simulation.rows().filter(r => (r.id+" "+r.name).toLowerCase().includes(query.toLowerCase()));
    return rows.slice(offset,offset+limit);
  }
  function archive({id,reason}) {
    get(id); reason=explain(reason);
    if (id===selected || Object.hasOwn(PROFILES,id)) throw Error("Select another profile; built-in profiles are permanent");
    const result=comparison().find(p=>p.id===id);
    profiles.delete(id);
    compact(history,{type:"archived",id,reason,afterBatch:count,timeMs:lastTimeMs});
    return {archived:id,result};
  }
  function samples(id) {
    return recentQuotes.flatMap(b=>{const q=b.quotes.find(x=>x.id===id);return q?[{timeMs:b.timeMs,...q}]:[];});
  }
  function status() { return {selected, count, lastTimeMs, activeEntryProfile, account: live.metrics(),
    leaders: leaders(selected, 3), changes: history.slice(), trades: trades.slice()}; }
  function definitions(){return {selected,profiles:[...profiles.values()].filter(p=>!Object.hasOwn(PROFILES,p.id))
    .map(p=>({id:p.id,base:"balanced",parameters:p.config,reason:p.reason}))};}
  return {ingest, comparison, status, leaders, samples, propose, activate, archive, definitions, journal:id=>id?get(id).simulation.journal():trades.slice()};
}
module.exports = {createLab, ranges, account};
