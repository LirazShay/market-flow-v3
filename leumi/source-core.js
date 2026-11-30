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
