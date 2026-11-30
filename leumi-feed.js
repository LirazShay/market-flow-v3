(function(module){
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MarketFlowV3LeumiCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Independent P02 implementation: 004 is a reference, not a runtime dependency.
  const VERSION_ID = "mfv2-exp005-i10-source-core-v1";
  const MAX_UNIVERSE = 561, MAX_GROUP_SIZE = 187, MAX_GROUPS = 3;
  const MAP_PATH = "/lti/lti-app/api/MarketFast/MapHeat2";
  const SECURITIES_PATH = "/lti/lti-app/api/SecuritiesFast/GetSecuritiesData";
  const OWN = Object.prototype.hasOwnProperty;
  const FIELD_SPEC = Object.freeze([
    ["last", "LastKnownRate", "price"],
    ["bid1", "BuyLimit1", "price"],
    ["ask1", "SellLimit1", "price"],
    ["bidSize1", "BuyVolume1", "size"],
    ["askSize1", "SellVolume1", "size"],
    ["dealsDaily", "DailyDealsQuantity", "count"],
    ["turnoverDaily", "DailyTurnover", "nonnegative"],
    ["revenueDaily", "DailyNISRevenue", "nonnegative"],
    ["lastDealVolume", "LastDealVolume", "nonnegative"]
  ].map(spec => Object.freeze(spec)));
  const SOURCE_TIMES = Object.freeze([
    ["lastKnownRateDate", "LastKnownRateDate"],
    ["tradeTime", "trade_time"],
    ["lastDealTimeOnly", "LastDealTimeOnly"]
  ].map(spec => Object.freeze(spec)));

  function fail(code, message) {
    const err = new Error(message || code);
    err.code = code;
    return err;
  }
  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function canonicalId(value, label) {
    let str;
    if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) str = String(value);
    else if (typeof value === "string") str = value;
    else throw fail("BAD_KEY", (label || "ID") + " must be a canonical positive integer.");
    if (!/^[1-9][0-9]*$/.test(str) || str.length > 16 ||
        !Number.isSafeInteger(Number(str)) || String(Number(str)) !== str)
      throw fail("BAD_KEY", (label || "ID") + " must be canonical and safe.");
    return str;
  }
  function buildMapUrl(pageCount) {
    if (!Number.isSafeInteger(pageCount) || pageCount < 1 || pageCount > MAX_UNIVERSE)
      throw fail("UNSUPPORTED_UNIVERSE", "MapHeat2 count outside 1..561.");
    return MAP_PATH +
      "?indexIdArray=0&sectorIdAndTatSectorArray=0;0&showOnlyDual=0" +
      "&lowChngPrcDay=-999999999&highChngPrcDay=999999999" +
      "&lowChngPrcStartYear=-999999999&highChngPrcStartYear=999999999" +
      "&highLow52=0&lowDailyAverageVolume=-999999999" +
      "&highDailyAverageVolume=999999999&lowDivYield=-999999999" +
      "&highDivYield=999999999&lowMarketValue=-999999999999999" +
      "&highMarketValue=999999999999999&esdRatingModeSelected=0" +
      "&EsdRatingModeValueSelected=0&page=1&pageCount=" + pageCount +
      "&orderFieldName=DailyNumDeals&order=DESC&rt=true";
  }
  function buildSecuritiesUrl(ids) {
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_GROUP_SIZE)
      throw fail("INVALID_GROUP", "Group size outside 1..187.");
    const canonical = ids.map(id => canonicalId(id, "securityId"));
    if (new Set(canonical).size !== canonical.length)
      throw fail("DUPLICATE_ID", "Duplicate request ID.");
    return SECURITIES_PATH + "?securityIds=" + canonical.join(",") +
      "&responseType=1&is_gto=true&force=false";
  }
  function universeCount(payload) {
    const count = payload && payload.data && payload.data.MapHeat &&
      payload.data.MapHeat.recordCount;
    if (!Number.isSafeInteger(count) || count < 1) throw fail("INVALID_UNIVERSE", "Missing recordCount.");
    if (count > MAX_UNIVERSE) throw fail("UNSUPPORTED_UNIVERSE", "Above verified ceiling of 561.");
    return count;
  }
  function balancedGroups(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_UNIVERSE)
      throw fail("UNSUPPORTED_UNIVERSE", "Unsupported group universe.");
    const keys = ids.map(id => canonicalId(id, "PaperId"));
    if (new Set(keys).size !== keys.length) throw fail("DUPLICATE_ID", "Duplicate catalog ID.");
    const count = Math.min(MAX_GROUPS, keys.length), base = Math.floor(keys.length / count);
    const remainder = keys.length % count, groups = [];
    let offset = 0;
    for (let i = 0; i < count; i++) {
      const size = base + (i < remainder ? 1 : 0);
      if (size > MAX_GROUP_SIZE) throw fail("UNSUPPORTED_UNIVERSE", "Group exceeds 187.");
      groups.push(Object.freeze(keys.slice(offset, offset + size)));
      offset += size;
    }
    return Object.freeze(groups);
  }
  function parseUniverse(payload, expectedCount) {
    if (!Number.isSafeInteger(expectedCount) || expectedCount < 1 || expectedCount > MAX_UNIVERSE)
      throw fail("INVALID_UNIVERSE", "Invalid expected count.");
    const map = payload && payload.data && payload.data.MapHeat;
    if (!isRecord(map) || map.recordCount !== expectedCount ||
        !Array.isArray(map.records) || map.records.length !== expectedCount)
      throw fail("INCOMPLETE_UNIVERSE", "MapHeat2 count/rows disagree.");
    const seen = new Set(), ids = [], names = [];
    for (const row of map.records) {
      if (!isRecord(row)) throw fail("INVALID_UNIVERSE", "Catalog row malformed.");
      const id = canonicalId(row.PaperId, "MapHeat2.PaperId");
      if (seen.has(id)) throw fail("DUPLICATE_ID", "Duplicate PaperId.");
      if (typeof row.PaperName !== "string" || !row.PaperName.trim())
        throw fail("INVALID_UNIVERSE", "Missing PaperName.");
      seen.add(id); ids.push(id); names.push(row.PaperName.trim());
    }
    const groups = balancedGroups(ids), groupById = new Map();
    groups.forEach((g, i) => g.forEach(id => groupById.set(id, i + 1)));
    const catalog = Object.freeze(ids.map((id, i) => Object.freeze({
      securityId: id, sourcePaperId: id, name: names[i],
      securityIndex: i, groupId: groupById.get(id)
    })));
    return Object.freeze({count: ids.length, ids: Object.freeze(ids), groups, catalog});
  }

  function qualityOf(row, sourceName, kind) {
    if (!OWN.call(row, sourceName)) return Object.freeze({value: null, quality: "MISSING_FIELD"});
    const value = row[sourceName];
    if (value === null) return Object.freeze({value: null, quality: "EXPLICIT_NULL"});
    if (typeof value !== "number") return Object.freeze({value: null, quality: "INVALID_TYPE"});
    if (!Number.isFinite(value)) return Object.freeze({value: null, quality: "NONFINITE"});
    if (value < 0) return Object.freeze({value: null, quality: "NEGATIVE_INVALID"});
    if (kind === "count" && !Number.isSafeInteger(value))
      return Object.freeze({value: null, quality: "INVALID_NUMBER"});
    if (kind === "price" && value === 0)
      return Object.freeze({value: null, quality: "ZERO_INVALID_PRICE"});
    return Object.freeze({value, quality: value === 0 && kind === "size" ? "VALID_ZERO" : "VALID"});
  }
  function rawTime(row, sourceName) {
    if (!OWN.call(row, sourceName)) return Object.freeze({value: null, quality: "MISSING_FIELD"});
    const value = row[sourceName];
    if (value === null) return Object.freeze({value: null, quality: "EXPLICIT_NULL"});
    if (typeof value !== "string") return Object.freeze({value: null, quality: "INVALID_TYPE"});
    return Object.freeze({value, quality: value === "" ? "EMPTY_STRING" : "RAW_UNVERIFIED"});
  }
  function normalizeRow(row, securityId) {
    if (!isRecord(row)) throw fail("INVALID_RESPONSE", "Security row malformed.");
    const fields = {}, quality = {}, rawSourceTimes = {}, timeQuality = {};
    for (const [target, source, kind] of FIELD_SPEC) {
      const item = qualityOf(row, source, kind);
      fields[target] = item.value;
      quality[target] = item.quality;
    }
    for (const [target, source] of SOURCE_TIMES) {
      const item = rawTime(row, source);
      rawSourceTimes[target] = item.value;
      timeQuality[target] = item.quality;
    }
    const valid = field => quality[field] === "VALID";
    const lastOK = valid("last"), bidOK = valid("bid1"), askOK = valid("ask1");
    const bidSizeOK = valid("bidSize1") && fields.bidSize1 > 0;
    const askSizeOK = valid("askSize1") && fields.askSize1 > 0;
    let quoteQuality = "COMPLETE";
    if (!bidOK || !askOK) quoteQuality = "UNUSABLE_PRICE";
    else if (fields.bid1 > fields.ask1) quoteQuality = "CROSSED_QUOTE";
    else if (quality.bidSize1 === "VALID_ZERO" || quality.askSize1 === "VALID_ZERO")
      quoteQuality = "ZERO_SIZE";
    else if (!bidSizeOK || !askSizeOK) quoteQuality = "UNUSABLE_SIZE";
    const fieldStatus = !lastOK ? "DATA_UNUSABLE"
      : quoteQuality === "COMPLETE" ? "PRICE_QUOTE_READY" : "LAST_ONLY";
    return Object.freeze({
      securityId, fields: Object.freeze(fields), quality: Object.freeze(quality),
      rawSourceTimes: Object.freeze(rawSourceTimes),
      timeQuality: Object.freeze(timeQuality), fieldStatus, quoteQuality
    });
  }
  function validateGroup(payload, expectedIds, groupId, evidence) {
    if (!Number.isSafeInteger(groupId) || groupId < 1 || groupId > MAX_GROUPS)
      throw fail("INVALID_GROUP", "groupId must be 1-based.");
    const expected = Array.isArray(expectedIds) ? expectedIds.map(x => canonicalId(x, "expected ID")) : [];
    if (!expected.length || expected.length > MAX_GROUP_SIZE || new Set(expected).size !== expected.length)
      throw fail("INVALID_GROUP", "Invalid expected group.");
    const table = payload && payload.data && payload.data.SecuritiesData &&
      payload.data.SecuritiesData.Table;
    if (!isRecord(table) || !Array.isArray(table.Security))
      throw fail("INVALID_RESPONSE", "Missing Security[] table.");
    if (table.Security.length !== expected.length)
      throw fail("PARTIAL_GROUP", "Group response size mismatch.");
    const allowed = new Set(expected), byId = new Map();
    for (const row of table.Security) {
      if (!isRecord(row)) throw fail("INVALID_RESPONSE", "Invalid Security object.");
      const id = canonicalId(row.Key, "GetSecuritiesData.Key");
      if (byId.has(id)) throw fail("DUPLICATE_ID", "Repeated response Key.");
      if (!allowed.has(id)) throw fail("UNKNOWN_ID", "Foreign response Key.");
      byId.set(id, normalizeRow(row, id));
    }
    if (byId.size !== expected.length) throw fail("PARTIAL_GROUP", "Missing Key.");
    const sourceAsOfRaw = OWN.call(table, "AsOfDate") &&
      (table.AsOfDate === null ||
        ["string", "number", "boolean"].includes(typeof table.AsOfDate))
      ? table.AsOfDate : null;
    const e = evidence || {};
    return Object.freeze({
      groupId, rows: Object.freeze(expected.map(id => byId.get(id))),
      requestStartedMonoMs: e.requestStartedMonoMs,
      receivedMonoMs: e.receivedMonoMs, receivedAtWallMs: e.receivedAtWallMs,
      attemptId: e.attemptId, generation: e.generation, sequenceEpoch: e.sequenceEpoch,
      sourceAsOfRaw
    });
  }
  function validateComplete(universe, groups, context) {
    if (!universe || !Array.isArray(universe.groups) ||
        !Array.isArray(groups) || groups.length !== universe.groups.length ||
        !Array.isArray(universe.catalog) || universe.catalog.length !== universe.count)
      throw fail("INCOMPLETE_GROUPS", "Cycle lacks requested groups.");
    const c = context || {};
    if (typeof c.runId !== "string" || !c.runId ||
        !Number.isSafeInteger(c.attemptId) || c.attemptId < 1 ||
        !Number.isSafeInteger(c.cycleId) || c.cycleId < 1 ||
        !Number.isSafeInteger(c.generation) || c.generation < 0 ||
        !Number.isSafeInteger(c.sequenceEpoch) || c.sequenceEpoch < 1 ||
        !Number.isFinite(c.startedMonoMs) || c.startedMonoMs < 0 ||
        !Number.isFinite(c.completedMonoMs) || c.completedMonoMs < c.startedMonoMs)
      throw fail("INVALID_CYCLE_IDENTITY", "Cycle metadata invalid.");
    const evidence = new Map(), rows = new Map(), groupObservations = [];
    for (const group of groups) {
      if (!group || !Number.isSafeInteger(group.groupId) ||
          group.groupId < 1 || group.groupId > universe.groups.length ||
          evidence.has(group.groupId))
        throw fail("INCOMPLETE_GROUPS", "Duplicate/foreign groupId.");
      const expected = universe.groups[group.groupId - 1];
      if (!Array.isArray(group.rows) || group.rows.length !== expected.length ||
          group.attemptId !== c.attemptId ||
          group.generation !== c.generation || group.sequenceEpoch !== c.sequenceEpoch)
        throw fail("CYCLE_IDENTITY_MISMATCH", "Group identity/size mismatch.");
      const start = group.requestStartedMonoMs, received = group.receivedMonoMs;
      const wall = group.receivedAtWallMs;
      if (!Number.isFinite(start) || !Number.isFinite(received) ||
          !Number.isFinite(wall) || wall < 0 || start < c.startedMonoMs ||
          received < start || received > c.completedMonoMs)
        throw fail("BAD_GROUP_TIME", "Group clock malformed.");
      const idSet = new Set(expected);
      for (const row of group.rows) {
        if (!row || !idSet.has(row.securityId) || rows.has(row.securityId))
          throw fail("CYCLE_IDENTITY_MISMATCH", "Unexpected/duplicate row in cycle.");
        rows.set(row.securityId, row);
      }
      if (group.rows.length !== idSet.size)
        throw fail("CYCLE_IDENTITY_MISMATCH", "Group identity count mismatch.");
      evidence.set(group.groupId, group);
      groupObservations.push(Object.freeze({
        groupId: group.groupId, requestStartedMonoMs: start, receivedMonoMs: received,
        receivedAtWallMs: wall, sourceAsOfRaw: group.sourceAsOfRaw
      }));
    }
    if (evidence.size !== universe.groups.length || rows.size !== universe.count)
      throw fail("INCOMPLETE_GROUPS", "Cycle incomplete.");
    groupObservations.sort((a, b) => a.groupId - b.groupId);
    const samples = universe.catalog.map(item => {
      const row = rows.get(item.securityId), group = evidence.get(item.groupId);
      if (!row || !group) throw fail("CYCLE_IDENTITY_MISMATCH", "Catalog join failed.");
      return Object.freeze({
        sampleId: c.runId + "/" + c.cycleId + "/" + item.securityId,
        runId: c.runId, cycleId: c.cycleId, securityId: item.securityId,
        securityIndex: item.securityIndex, groupId: item.groupId,
        groupReceivedMonoMs: group.receivedMonoMs, groupReceivedAtWallMs: group.receivedAtWallMs,
        sourceAsOfRaw: group.sourceAsOfRaw, fields: row.fields, quality: row.quality,
        rawSourceTimes: row.rawSourceTimes, timeQuality: row.timeQuality,
        fieldStatus: row.fieldStatus, quoteQuality: row.quoteQuality
      });
    });
    const diagnostics = Object.freeze({
      securityCount: samples.length, groupCount: groups.length,
      invalidLast: samples.filter(r => r.fieldStatus === "DATA_UNUSABLE").length,
      missingQuote: samples.filter(r => r.fieldStatus !== "PRICE_QUOTE_READY").length
    });
    return Object.freeze({
      runId: c.runId, attemptId: c.attemptId, cycleId: c.cycleId,
      publishedCycleId: c.cycleId, generation: c.generation,
      sequenceEpoch: c.sequenceEpoch, startedMonoMs: c.startedMonoMs,
      completedMonoMs: c.completedMonoMs,
      groupObservations: Object.freeze(groupObservations),
      samples: Object.freeze(samples), diagnostics
    });
  }
  return Object.freeze({VERSION_ID, MAX_UNIVERSE, MAX_GROUP_SIZE, MAX_GROUPS,
    FIELD_SPEC, fail, canonicalId, buildMapUrl, buildSecuritiesUrl, universeCount,
    balancedGroups, parseUniverse, qualityOf, normalizeRow, validateGroup, validateComplete});
});

(function (root, factory) {
  "use strict";
  const core = typeof module !== "undefined" && module.exports
    ? require("./source-core.js") : root.MarketFlowV3LeumiCore;
  const api = factory(root, core);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MarketFlowV3LeumiAdapter = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root, core) {
  "use strict";

  const VERSION_ID = "mfv2-exp005-profile-drain-v2";
  const SINGLETON_KEY = "__marketFlow005SourceAdapter";
  const AUTH_BLOCKS = new Set(["AUTH_REQUIRED", "ACCESS_BLOCKED", "RATE_LIMITED"]);
  const SAFE_COMMIT_CODES = new Set(["RESOURCE_LIMIT", "COMMIT_REJECTED", "CYCLE_OUT_OF_ORDER"]);
  const MAX_DIAGNOSTICS = 100;
  const DEFAULT_DRAIN_TIMEOUT_MS = 15000;
  const MAX_DRAIN_TIMEOUT_MS = 60000;

  function createAdapter(options) {
    const opts = options || {}, engine = opts.core || core;
    if (!engine) throw Error("SourceCore is required.");
    const fetchImpl = opts.fetchImpl || (root.fetch && root.fetch.bind(root));
    const nowMonoMs = opts.nowMonoMs || (() => root.performance.now());
    const nowWallMs = opts.nowWallMs || (() => Date.now());
    const AbortCtor = opts.AbortControllerCtor || root.AbortController;
    const setTimeoutFn = opts.setTimeoutFn || root.setTimeout.bind(root);
    const clearTimeoutFn = opts.clearTimeoutFn || root.clearTimeout.bind(root);
    const timeoutMs = opts.timeoutMs === undefined ? 12000 : opts.timeoutMs;
    const intervalMs = opts.intervalMs === undefined ? 1000 : opts.intervalMs;
    if (typeof fetchImpl !== "function" || typeof AbortCtor !== "function" ||
        typeof nowMonoMs !== "function" || typeof nowWallMs !== "function" ||
        typeof setTimeoutFn !== "function" || typeof clearTimeoutFn !== "function" ||
        !Number.isFinite(timeoutMs) || timeoutMs <= 0 ||
        !Number.isFinite(intervalMs) || intervalMs <= 0)
      throw Error("Adapter requires fetch, clocks, abort and positive timers.");
    const originMonoMs = nowMonoMs();
    if (!Number.isFinite(originMonoMs) || originMonoMs < 0)
      throw engine.fail("INVALID_CLOCK", "Invalid monotonic origin.");
    const runId = opts.runId === undefined
      ? "exp005-" + String(nowWallMs()) + "-" + String(Math.floor(originMonoMs * 1000)) +
        "-" + Math.random().toString(36).slice(2)
      : opts.runId;
    if (typeof runId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(runId))
      throw engine.fail("INVALID_RUN_ID", "Invalid run identity.");

    let phase = "idle", generation = 0, sequenceEpoch = 1;
    let catalog = null, activeController = null, initPromise = null, loopPromise = null;
    let wakeSleep = null, cycleBusy = false, pauseRequested = false, halted = false;
    let attemptCount = 0, publishedCycleId = 0, lastCycle = null, pendingRequests = 0;
    let lastErrorCode = null, lastCycleDurationMs = null;
    const diagnostics = [];
    const drainWaiters = new Set();
    let drainPromise = null;
    function drained() {
      return phase === "stopped" && !cycleBusy && pendingRequests === 0 &&
        !activeController && !initPromise && !loopPromise;
    }
    function notifyDrain() {
      if (!drained()) return;
      for (const settle of [...drainWaiters]) settle();
    }

    function mono() {
      const value = nowMonoMs() - originMonoMs;
      if (!Number.isFinite(value) || value < 0)
        throw engine.fail("INVALID_CLOCK", "Monotonic clock regressed.");
      return value;
    }
    function wall() {
      const value = nowWallMs();
      if (!Number.isFinite(value) || value < 0)
        throw engine.fail("INVALID_CLOCK", "Invalid wall clock.");
      return value;
    }
    function state() {
      return Object.freeze({
        versionId: VERSION_ID, runId, phase, generation, sequenceEpoch,
        attemptCount, publishedCycleId, cycleBusy, pendingRequests, pauseRequested, halted,
        universeCount: catalog ? catalog.count : 0,
        groupSizes: Object.freeze(catalog ? catalog.groups.map(g => g.length) : []),
        lastErrorCode, lastCycleDurationMs
      });
    }
    function reportStatus() {
      if (typeof opts.onStatus === "function") try { opts.onStatus(state()); } catch (_) {}
    }
    function setPhase(value) { phase = value; reportStatus(); }
    function diagnostic(code, meta) {
      const details = {};
      for (const [key, value] of Object.entries(meta || {}))
        if (["attempt", "cycle", "group", "httpStatus", "elapsedMs"].includes(key) &&
            typeof value === "number" && Number.isFinite(value)) details[key] = value;
      const event = Object.freeze({code, atWallMs: wall(), details: Object.freeze(details)});
      diagnostics.push(event);
      if (diagnostics.length > MAX_DIAGNOSTICS) diagnostics.shift();
      if (typeof opts.onDiagnostic === "function") try { opts.onDiagnostic(event); } catch (_) {}
    }
    function ensureCurrent(token) {
      if (token !== generation || phase === "stopped" || phase === "paused" ||
          phase === "error")
        throw engine.fail("CANCELLED", "Source operation is no longer current.");
    }
    function wake() { if (wakeSleep) wakeSleep(); }
    function sleep(ms) {
      if (ms <= 0) return Promise.resolve();
      return new Promise(resolve => {
        let timer;
        const done = () => {
          if (timer !== undefined) clearTimeoutFn(timer);
          if (wakeSleep === done) wakeSleep = null;
          resolve();
        };
        wakeSleep = done;
        timer = setTimeoutFn(done, ms);
      });
    }
    // No recovery/retry after a deadline: even a mock fetch ignoring abort cannot
    // cause a new operation to start over unresolved requests on the same instance.
    async function withDeadline(task, token) {
      ensureCurrent(token);
      if (activeController) throw engine.fail("OVERLAP", "Network operation already active.");
      const controller = new AbortCtor();
      activeController = controller;
      let timedOut = false, timer;
      const cancelled = new Promise((_, reject) => {
        controller.signal.addEventListener("abort", () => {
          reject(engine.fail(timedOut ? "TIMEOUT" : "CANCELLED", "Source operation aborted."));
        }, {once: true});
      });
      timer = setTimeoutFn(() => { timedOut = true; controller.abort(); }, timeoutMs);
      const work = Promise.resolve().then(() => {
        if (controller.signal.aborted) throw engine.fail("CANCELLED", "Already aborted.");
        return task(controller.signal);
      });
      try {
        const value = await Promise.race([work, cancelled]);
        ensureCurrent(token);
        return value;
      } catch (error) {
        if (!controller.signal.aborted) controller.abort();
        throw error;
      } finally {
        clearTimeoutFn(timer);
        if (activeController === controller) activeController = null;
      }
    }
    async function requestJson(path, signal, token) {
      // Strict allowlist; callers never pass arbitrary endpoints or credentials.
      if (typeof path !== "string" ||
          !(path.startsWith("/lti/lti-app/api/MarketFast/MapHeat2?") ||
            path.startsWith("/lti/lti-app/api/SecuritiesFast/GetSecuritiesData?")))
        throw engine.fail("UNAPPROVED_ENDPOINT", "Not a documented source route.");
      ensureCurrent(token);
      const requestStartedMonoMs = mono();
      pendingRequests++;
      try {
      let response;
      try {
        response = await fetchImpl(path, {
          method: "GET", credentials: "same-origin", cache: "no-store", signal
        });
      } catch (_) {
        if (signal.aborted) throw engine.fail("CANCELLED", "Fetch aborted.");
        throw engine.fail("NETWORK_ERROR", "Source request failed.");
      }
      ensureCurrent(token);
      if (signal.aborted) throw engine.fail("CANCELLED", "Fetch aborted.");
      if (!response || typeof response.ok !== "boolean" || !Number.isInteger(response.status))
        throw engine.fail("INVALID_HTTP", "Malformed HTTP response.");
      if (!response.ok) {
        const code = response.status === 401 ? "AUTH_REQUIRED" :
          response.status === 403 ? "ACCESS_BLOCKED" :
          response.status === 429 ? "RATE_LIMITED" : "HTTP_ERROR";
        const error = engine.fail(code, "Source server refused request.");
        error.httpStatus = response.status;
        throw error;
      }
      let payload;
      try { payload = await response.json(); }
      catch (_) {
        if (signal.aborted) throw engine.fail("CANCELLED", "JSON aborted.");
        throw engine.fail("INVALID_JSON", "Malformed JSON.");
      }
      ensureCurrent(token);
      if (signal.aborted) throw engine.fail("CANCELLED", "JSON aborted.");
      return Object.freeze({
        payload, requestStartedMonoMs, receivedMonoMs: mono(), receivedAtWallMs: wall()
      });
      } finally { pendingRequests--; reportStatus(); notifyDrain(); }
    }
    function failState(error) {
      if (phase === "stopped" || phase === "paused") return;
      const code = error && typeof error.code === "string" ? error.code : "UNEXPECTED_ERROR";
      lastErrorCode = code;
      halted = true;
      diagnostic(code, {attempt: attemptCount, httpStatus: error && error.httpStatus});
      setPhase(AUTH_BLOCKS.has(code) ? "paused" : "error");
      wake();
    }
    async function initialize() {
      if (catalog) return catalog;
      if (initPromise) return initPromise;
      if (phase !== "idle" || halted)
        throw engine.fail("INVALID_PHASE", "Initialization only from idle.");
      const token = generation;
      setPhase("loading");
      const pending = (async () => {
        const countResult = await withDeadline(
          signal => requestJson(engine.buildMapUrl(1), signal, token), token);
        const count = engine.universeCount(countResult.payload);
        const fullResult = await withDeadline(
          signal => requestJson(engine.buildMapUrl(count), signal, token), token);
        const universe = engine.parseUniverse(fullResult.payload, count);
        ensureCurrent(token);
        if (typeof opts.onUniverse === "function") {
          let result;
          try { result = opts.onUniverse(universe, {runId}); }
          catch (_) { throw engine.fail("UNIVERSE_REJECTED", "Catalog callback rejected."); }
          if (result && typeof result.then === "function") {
            void Promise.resolve(result).catch(() => {});
            throw engine.fail("ASYNC_COMMIT_FORBIDDEN", "Catalog callback must be synchronous.");
          }
        }
        ensureCurrent(token);
        catalog = universe;
        diagnostic("UNIVERSE_READY");
        setPhase("ready");
        return catalog;
      })();
      initPromise = pending;
      try { return await pending; }
      catch (error) { failState(error); throw error; }
      finally { if (initPromise === pending) initPromise = null; notifyDrain(); }
    }
    async function fetchGroup(ids, groupId, signal, token, identity) {
      const response = await requestJson(engine.buildSecuritiesUrl(ids), signal, token);
      return engine.validateGroup(response.payload, ids, groupId, {
        requestStartedMonoMs: response.requestStartedMonoMs,
        receivedMonoMs: response.receivedMonoMs, receivedAtWallMs: response.receivedAtWallMs,
        attemptId: identity.attemptId, generation: identity.generation,
        sequenceEpoch: identity.sequenceEpoch
      });
    }
    async function executeCycle(token) {
      ensureCurrent(token);
      if (!catalog || phase === "loading") throw engine.fail("INVALID_PHASE", "Discover first.");
      if (cycleBusy) throw engine.fail("OVERLAP", "Cycle in progress.");
      cycleBusy = true;
      const attemptId = ++attemptCount, startedMonoMs = mono();
      reportStatus();
      try {
        const identity = {attemptId, generation: token, sequenceEpoch};
        const groups = await withDeadline(async signal => {
          const requests = catalog.groups.map((ids, i) => fetchGroup(ids, i + 1, signal, token, identity));
          return Promise.all(requests);
        }, token);
        ensureCurrent(token);
        const completedMonoMs = mono();
        const candidate = engine.validateComplete(catalog, groups, {
          runId, attemptId, cycleId: publishedCycleId + 1, generation: token,
          sequenceEpoch, startedMonoMs, completedMonoMs
        });
        ensureCurrent(token);
        if (typeof opts.onCycle === "function") {
          let result;
          try { result = opts.onCycle(candidate); }
          catch (error) {
            const code = error && SAFE_COMMIT_CODES.has(error.code) ? error.code : "COMMIT_REJECTED";
            throw engine.fail(code, "Synchronous source consumer rejected candidate.");
          }
          if (result && typeof result.then === "function") {
            void Promise.resolve(result).catch(() => {});
            throw engine.fail("ASYNC_COMMIT_FORBIDDEN", "Cycle callback must be synchronous.");
          }
        }
        // This is only the I10 source watermark, not I11/I13's future PublishRoot.
        publishedCycleId++;
        lastCycle = candidate;
        lastCycleDurationMs = completedMonoMs - startedMonoMs;
        diagnostic("CYCLE_ACCEPTED", {attempt: attemptId, cycle: publishedCycleId,
          elapsedMs: lastCycleDurationMs});
        reportStatus();
        return candidate;
      } finally { cycleBusy = false; reportStatus(); notifyDrain(); }
    }
    async function collectOnce() {
      if (phase !== "ready" || halted) throw engine.fail("INVALID_PHASE", "Requires ready phase.");
      if (cycleBusy) throw engine.fail("OVERLAP", "Cannot overlap cycles.");
      const token = generation;
      try { return await executeCycle(token); }
      catch (error) { failState(error); throw error; }
    }
    function start() {
      if (loopPromise) {
        if (phase === "paused" && !halted) return loopPromise.then(() => start());
        return loopPromise;
      }
      if (cycleBusy) throw engine.fail("OVERLAP", "Manual collection already active.");
      if (pendingRequests > 0)
        throw engine.fail("DRAINING_REQUESTS", "An aborted request has not settled.");
      if (halted || phase === "error" || phase === "stopped" || phase === "loading")
        throw engine.fail("INVALID_PHASE", "Collector cannot start in current phase.");
      if (phase === "paused") {
        generation++; sequenceEpoch++;
        pauseRequested = false;
        setPhase("ready");
      }
      if (phase !== "idle" && phase !== "ready")
        throw engine.fail("INVALID_PHASE", "Not startable.");
      const pump = (async () => {
        if (!catalog) await initialize();
        const token = generation;
        ensureCurrent(token);
        setPhase("running");
        while (phase === "running" && !pauseRequested) {
          const began = mono();
          try { await executeCycle(token); }
          catch (error) { failState(error); break; }
          if (phase !== "running" || pauseRequested) break;
          await sleep(Math.max(0, intervalMs - (mono() - began)));
        }
      })();
      loopPromise = pump;
      pump.then(() => {
        if (loopPromise === pump) loopPromise = null;
        notifyDrain();
      }, () => {
        if (loopPromise === pump) loopPromise = null;
        notifyDrain();
      }).catch(() => {});
      return pump;
    }
    function pause() {
      if (phase !== "running" && phase !== "ready") return false;
      pauseRequested = true;
      setPhase("paused");
      if (activeController) activeController.abort();
      wake();
      return true;
    }
    function stop() {
      if (phase === "stopped") return;
      generation++;
      pauseRequested = false;
      setPhase("stopped");
      if (activeController) activeController.abort();
      wake();
      notifyDrain();
    }
    // A terminated adapter may still have requests that ignored AbortSignal.
    // Do not reuse the old collector's run identity or discard its store until
    // both the pump and all outstanding fetch bodies have actually settled.
    // This never restarts the adapter; the caller owns creation of the next one.
    function stopAndDrain(options) {
      const ms=options?.timeoutMs??DEFAULT_DRAIN_TIMEOUT_MS;
      if (!Number.isSafeInteger(ms)||ms<1||ms>MAX_DRAIN_TIMEOUT_MS)
        throw engine.fail("INVALID_DRAIN_TIMEOUT", "Invalid source-drain deadline.");
      if(drainPromise)return drainPromise;
      stop();
      if(drained())return Promise.resolve(Object.freeze({
        status:"DRAINED",runId,pendingRequests:0,phase:"stopped"}));
      const pending=new Promise((resolve,reject)=>{
        let settled=false,timer;
        const settle=()=>{
          if(settled)return;
          settled=true;
          drainWaiters.delete(settle);
          if(timer!==undefined)clearTimeoutFn(timer);
          resolve(Object.freeze({status:"DRAINED",runId,
            pendingRequests:0,phase:"stopped"}));
        };
        drainWaiters.add(settle);
        timer=setTimeoutFn(()=>{
          if(settled)return;
          settled=true;
          drainWaiters.delete(settle);
          reject(engine.fail("DRAIN_TIMEOUT",
            "Old source requests did not drain; replacement is unsafe."));
        },ms);
        notifyDrain();
      });
      // A timed-out barrier is not a permanently cached failure. A later
      // explicit retry may succeed, but ONLY after the old requests actually
      // drain. Concurrent calls still share the same in-flight promise.
      const shared=pending.finally(()=>{
        if(drainPromise===shared)drainPromise=null;
      });
      drainPromise=shared;
      return shared;
    }
    reportStatus();
    return Object.freeze({
      versionId: VERSION_ID, initialize, collectOnce, start,
      resume() { if (phase !== "paused" || halted)
        throw engine.fail("INVALID_PHASE", "Only a manual pause may resume.");
        return start(); },
      pause, stop, stopAndDrain, getState: state, getUniverse: () => catalog,
      getLastCycle: () => lastCycle, getDiagnostics: () => diagnostics.slice()
    });
  }
  function installSingleton(options) {
    if (root[SINGLETON_KEY]) return root[SINGLETON_KEY];
    const instance = createAdapter(options);
    Object.defineProperty(root, SINGLETON_KEY, {
      value: instance, writable: false, enumerable: false, configurable: true
    });
    return instance;
  }
  return Object.freeze({VERSION_ID, SINGLETON_KEY, createAdapter, installSingleton});
});

// Collector only. The local dashboard supplies the pairing key when you copy the snippet.
(function (root) {
  "use strict";
  const simulated = root.location.hostname === "127.0.0.1" && root.location.pathname === "/simulator";
  if (!simulated && root.location.origin !== "https://hb2.bankleumi.co.il") throw Error("יש להריץ בטאב מסחר של לאומי");
  if (root.MarketFlowFeed?.running) { console.info("Market Flow כבר מחובר"); return; }
  if (root.MarketFlow005Bundle || root[root.MarketFlowV3LeumiAdapter.SINGLETON_KEY]) throw Error("פתח טאב לאומי נקי לניסוי");
  const key = "__MARKET_FLOW_PAIR_KEY__".startsWith("__") ? root.prompt("מפתח שידור מהשרת המקומי")?.trim() : "__MARKET_FLOW_PAIR_KEY__";
  if (!key) return;
  let socket, adapter, names, retries=0, running=true, retryTimer, lastAck=0, sent=0, paused=true;
  const log = message => console.info("Market Flow · "+message);
  function stop() {running=false;clearTimeout(retryTimer);adapter?.stop();socket?.close();}
  function control(pause) {
    paused=pause;
    if (pause) {adapter?.stop(); adapter=null;return;}
    if (adapter) return;
    names=null;
    const adapterStartedAt=Date.now();
    const instance=root.MarketFlowV3LeumiAdapter.createAdapter({intervalMs:1000,onCycle(cycle){
      if (adapter!==instance || paused || socket.readyState!==1) return;
      if (sent-lastAck>=4 || socket.bufferedAmount>1024*1024) {socket.close(4000,"feed delayed");return;}
      names??=new Map(instance.getUniverse().catalog.map(s=>[String(s.securityId),s.name]));
      socket.send(JSON.stringify({type:"quotes",seq:++sent,timeOrigin:adapterStartedAt,
        cycle:{runId:cycle.runId,sequenceEpoch:cycle.sequenceEpoch,completedMonoMs:cycle.completedMonoMs,
          samples:cycle.samples.map(s=>({securityId:String(s.securityId),name:names.get(String(s.securityId)),
            groupReceivedMonoMs:s.groupReceivedMonoMs,fields:{last:s.fields.last,bid1:s.fields.bid1,ask1:s.fields.ask1,
              bidSize1:s.fields.bidSize1,askSize1:s.fields.askSize1}}))}}));
    },onStatus(state){
      if(adapter===instance && state.phase==="error"){
        const error=state.lastErrorCode??"SOURCE_ERROR";
        if(socket.readyState===1)socket.send(JSON.stringify({type:"source-error",error}));
        log(error+" · הקליטה הופסקה");stop();
      }
    }});
    adapter=instance;
    instance.start().catch(e=>{if(adapter===instance){log(e.message);stop();}});
  }
  function connect(){
    try {socket=new root.WebSocket((simulated?"ws://"+root.location.host:"ws://127.0.0.1:18765")+"/feed");}
    catch(e){running=false;log("פתיחת WebSocket נכשלה · "+e.message);return;}
    socket.onopen=()=>{sent=lastAck=0;socket.send(JSON.stringify({type:"pair",key}));};
    socket.onmessage=({data})=>{
      const msg=JSON.parse(data);
      if(msg.type==="ready" || msg.type==="control"){control(msg.paused);if(msg.type==="ready")log("מחובר לשרת המקומי");}
      else if(msg.type==="ack"){lastAck=msg.seq;retries=0;}
      else if(msg.type==="error"){log(msg.message);stop();}
    };
    socket.onerror=()=>log("החיבור לשרת המקומי נכשל. בדוק שהשרת פועל ושהדפדפן מתיר חיבור מקומי.");
    socket.onclose=e=>{
      control(true);
      if(!running)return;
      if([1008,4003].includes(e.code) || retries>=5){running=false;log("השידור נעצר · "+(e.reason||e.code));return;}
      retryTimer=setTimeout(connect,Math.min(1000*2**retries++,8000));
    };
  }
  root.MarketFlowFeed=Object.freeze({stop,get running(){return running;},get acknowledged(){return lastAck;}});
  connect();
})(globalThis);

})();
