(function (root) {
  "use strict";

  const DEFAULTS = Object.freeze({
    budgetNis: 5000, feeRate: 0.0007, minFeeNis: 3, maxLossNis: 20,
    targetNis: 1, holdMs: 180000, latencyMs: 0, buyTimeoutMs: 4000, maxQuoteAgeMs: 1500,
    blockFallingAsk: 1, requireRisingBid: 1, requireFirmLast: 1, spreadPenalty: 0.25, wideningPenalty: 0.5, recentRiseMs: 3000, lastWeight: 0.4, bidWeight: 0.35, askWeight: 0.25,
    lookbackMs: 10000, maxGapMs: 3500, maxSpreadBps: 20, minUpSteps: 2, minRiseBps: 8
  });
  const PROFILES = Object.freeze({
    balanced: {label: "מאוזן", lookbackMs: 10000, maxSpreadBps: 20, minUpSteps: 2, minRiseBps: 8},
    patient: {label: "סלקטיבי", lookbackMs: 20000, maxSpreadBps: 12, minUpSteps: 3, minRiseBps: 15},
    active: {label: "רגיש", lookbackMs: 6000, maxSpreadBps: 30, minUpSteps: 1, minRiseBps: 4}
  });
  const validNumber = value => typeof value === "number" && Number.isFinite(value);

  function settingsFrom(options) {
    const result = {};
    for (const [key, fallback] of Object.entries(DEFAULTS)) {
      const value = options[key] ?? fallback;
      if (!validNumber(value) || value < 0 || (value === 0 && !["latencyMs","blockFallingAsk","requireRisingBid","requireFirmLast","spreadPenalty","wideningPenalty"].includes(key))) throw new Error("ערך הגדרה לא תקין: " + key);
      result[key] = value;
    }
    if (result.feeRate >= 1 || !Number.isSafeInteger(result.minUpSteps) ||
        result.buyTimeoutMs <= result.latencyMs) throw new Error("הגדרות ביצוע לא תקינות");
    return Object.freeze(result);
  }

  function feeNis(notional, settings = DEFAULTS) {
    return Math.max(settings.minFeeNis, notional * settings.feeRate);
  }

  function affordableUnits(price, cash, settings = DEFAULTS) {
    return Math.max(0, Math.min(
      Math.floor((cash - settings.minFeeNis) / price),
      Math.floor(cash / (price * (1 + settings.feeRate)))
    ));
  }

  function exitNet(position, price, settings) {
    const proceeds = price * position.units;
    return proceeds - feeNis(proceeds, settings) - position.costNis;
  }

  function validPrice(value) {
    return validNumber(value) && value > 0;
  }

  function assessMarket(batch, previous, settings, baseline) {
    const history = new Map(), prices = new Map(), seen = new Set();
    const rows = batch.quotes.map(raw => {
      if (!raw || typeof raw.id !== "string" || !raw.id || seen.has(raw.id))
        throw new Error("מזהה מניה חסר או כפול בדגימה");
      seen.add(raw.id);
      const row = {id: raw.id, name: raw.name ?? raw.id, last: raw.last, bid: raw.bid,
        ask: raw.ask, bidSize: raw.bidSize, askSize: raw.askSize, eligible: false};
      const t = Object.hasOwn(raw, "observedMs") ? raw.observedMs : batch.timeMs;
      if (!validNumber(t) || t < 0 || t > batch.timeMs || batch.timeMs - t > settings.maxQuoteAgeMs) {
        row.reason = "זמן קליטה חסר או ישן";
        return row;
      }
      const trail = (previous.get(row.id) ?? []).filter(point => point.t >= t - settings.lookbackMs);
      const prior = trail.at(-1);
      if (prior && t <= prior.t) {
        history.set(row.id, trail);
        row.reason = "ממתינה לדגימה חדשה";
        return row;
      }
      if (validPrice(row.last)) prices.set(row.id, {last: row.last, observedMs: t});
      const validBook = validPrice(row.bid) && validPrice(row.ask) && row.ask >= row.bid;
      if (!validPrice(row.last) || !validBook) {
        row.reason = !validPrice(row.last) ? "LAST חסר" : "ציטוט חסר או מוצלב";
        return row;
      }
      row.spreadBps = 10000 * (row.ask - row.bid) / row.ask;
      trail.push({last: row.last, bid: row.bid, ask: row.ask, t});
      history.set(row.id, trail);
      const first = trail[0];
      const change = key => 10000 * (row[key] / first[key] - 1);
      row.lastBps = change("last"); row.bidBps = change("bid"); row.askBps = change("ask");
      let lastTravel = 0, upSteps = 0, lastUpAt = -Infinity, askDirection = 0;
      let consecutiveBidRises = 0, bidRunStart = first.bid;
      for (let i = 1; i < trail.length; i++) {
        const before = trail[i-1], now = trail[i];
        lastTravel += Math.abs(now.last - before.last);
        if (now.bid > before.bid || now.last > before.last) { upSteps++; lastUpAt = now.t; }
        if (now.ask !== before.ask) askDirection = Math.sign(now.ask - before.ask);
        if (now.bid > before.bid) consecutiveBidRises++;
        else { consecutiveBidRises = 0; bidRunStart = now.bid; }
      }
      row.upSteps = upSteps;
      row.efficiency = lastTravel ? Math.abs(row.last - first.last) / lastTravel : 0;
      const firstSpread = 10000 * (first.ask - first.bid) / first.ask;
      row.spreadChangeBps = row.spreadBps - firstSpread;
      if (baseline) {
        row.score = 10000 * (row.bid / bidRunStart - 1);
        row.eligible = consecutiveBidRises >= 2 && row.score >= settings.minRiseBps && row.spreadBps <= settings.maxSpreadBps;
        row.reason = row.eligible ? "שתי עליות BID רצופות" : "ממתינה לעליות BID";
        return row;
      }
      const trend = settings.lastWeight * row.lastBps * row.efficiency + settings.bidWeight * row.bidBps + settings.askWeight * row.askBps;
      row.score = trend - settings.spreadPenalty * row.spreadBps - settings.wideningPenalty * Math.max(0, row.spreadChangeBps);
      if (!prior) row.reason = "איסוף היסטוריה";
      else if (settings.blockFallingAsk && askDirection < 0) {
        row.score = Math.min(row.score, 0);
        row.reason = "השינוי האחרון ב־ASK היה ירידה";
      } else if (row.spreadBps > settings.maxSpreadBps) row.reason = "מרווח רחב";
      else if ((settings.requireRisingBid && (row.bidBps <= 0 || row.bid < prior.bid)) || (settings.requireFirmLast && row.lastBps < 0))
        row.reason = "הביקוש ומחיר העסקה עדיין אינם תומכים בעלייה";
      else if (upSteps < settings.minUpSteps || t - lastUpAt > settings.recentRiseMs) row.reason = "ממתינה לעוד צעדי עלייה";
      else if (row.score < settings.minRiseBps) row.reason = "עוצמת הגל מתחת לסף הפרופיל";
      else { row.eligible = true; row.reason = "ציון הגל עבר את ספי הפרופיל"; }
      return row;
    });
    rows.sort((a,b) => Number(b.eligible) - Number(a.eligible) ||
      (b.score ?? -Infinity) - (a.score ?? -Infinity) || a.id.localeCompare(b.id));
    return {history, prices, rows};
  }

  function createEngine(options = {}, onEvent = () => {}, strategy = "wave") {
    if (!["wave", "book", "baseline"].includes(strategy)) throw new Error("Unknown strategy");
    const settings = settingsFrom(options);
    let history = new Map(), rows = [];
    let cashNis = settings.budgetNis;
    let realizedNis = 0, closed = 0, wins = 0, count = 0;
    let firstMs = null, lastMs = null, segment = null;
    let prices = new Map();
    let pending = null, position = null, unresolved = null;

    function cancelEntry(timeMs, reason, events) {
      events.push({type: "buy-cancelled", timeMs, ...pending, reason});
      pending = null;
    }

    function settlePending(timeMs, events) {
      if (pending.side === "buy" && timeMs >= pending.expiresMs) {
        cancelEntry(timeMs, "expired", events);
        return;
      }
      const quote = prices.get(pending.id);
      if (!quote || (pending.latencyMs > 0 && quote.observedMs < pending.readyMs)) return;
      if (pending.side === "buy") {
        const units = Math.min(pending.units,
          affordableUnits(quote.last, Math.min(settings.budgetNis, cashNis), settings));
        if (!units) { cancelEntry(timeMs, "cash", events); return; }
        const gross = quote.last * units;
        const fee = feeNis(gross, settings);
        position = {
          terms: pending.terms, id: pending.id, name: pending.name, units, timeMs, requestedUnits: pending.units,
          priceNis: quote.last, feeNis: fee, costNis: gross + fee,
          targetLastNis: Math.max((gross+fee+pending.terms.targetNis+settings.minFeeNis)/units,
            (gross+fee+pending.terms.targetNis)/(units*(1-settings.feeRate)))
        };
        cashNis -= position.costNis;
        events.push({type: "buy-filled", ...position});
      } else {
        const gross = quote.last * position.units;
        const fee = feeNis(gross, settings), netNis = gross - fee - position.costNis;
        cashNis += gross - fee;
        realizedNis += netNis;
        events.push({type: "sell-filled", timeMs, id: position.id, name: position.name,
          units: position.units, priceNis: quote.last, feeNis: fee, netNis, reason: pending.reason,
          holdMs: timeMs - position.timeMs, buyFeeNis: position.feeNis});
        closed++;
        if (netNis > 0) wins++;
        position = null;
      }
      pending = null;
    }

    function makeDecision(timeMs, events, entrySettings) {
      if (position) {
        const quote = prices.get(position.id);
        const net = quote ? exitNet(position, quote.last, settings) : null;
        const terms = position.terms;
        let reason = null;
        if (net !== null && net >= terms.targetNis) reason = "target";
        else if (net !== null && net <= -terms.maxLossNis) reason = "stop";
        else if (timeMs - position.timeMs >= terms.holdMs) reason = "timeout";
        if (reason) {
          pending = {side: "sell", id: position.id, name: position.name, units: position.units,
            referenceLastNis: quote?.last ?? null, readyMs: timeMs + terms.latencyMs, latencyMs: terms.latencyMs, reason};
          events.push({type: "sell-signal", timeMs, ...pending});
        }
        return;
      }
      const candidate = rows.find(row => row.eligible);
      if (candidate) {
        const units = affordableUnits(candidate.last, Math.min(cashNis, settings.budgetNis), settings);
        if (!units) return;
        const terms = {targetNis: entrySettings.targetNis, maxLossNis: entrySettings.maxLossNis,
          holdMs: entrySettings.holdMs, latencyMs: entrySettings.latencyMs};
        pending = {...candidate, units, terms, latencyMs: terms.latencyMs, referenceLastNis: candidate.last, side: "buy", readyMs: timeMs + terms.latencyMs,
          expiresMs: timeMs + Math.max(settings.buyTimeoutMs, terms.latencyMs + 1000)};
        events.push({type: "buy-signal", timeMs, ...pending});
      }
    }

    function snapshot() {
      const durationMs = lastMs === null ? 0 : lastMs - firstMs;
      const quote = position && prices.get(position.id);
      const openNetNis = quote ? exitNet(position, quote.last, settings) : null;
      return {count, durationMs, closed, wins, realizedNis, cashNis, openNetNis,
        quoteCount: prices.size, netPerMinute: durationMs > 0 ? realizedNis * 60000 / durationMs : null,
        pending: pending && {...pending}, position: position && {...position},
        unresolved: unresolved && {...unresolved}};
    }

    function ingest(batch, entryRanking, entrySettings = settings) {
      if (!batch || !validNumber(batch.timeMs) || batch.timeMs < 0 ||
          (lastMs !== null && batch.timeMs <= lastMs) || !Array.isArray(batch.quotes)) {
        throw new Error("זמני הדגימות צריכים לעלות ברצף");
      }
      const timeMs = batch.timeMs;
      const nextSegment = batch.segment ?? "recording";
      const events = [];
      const gap = lastMs !== null && (timeMs - lastMs > settings.maxGapMs || segment !== nextSegment);
      const market = assessMarket(batch, gap ? new Map() : history, settings, strategy === "baseline");
      if (gap) {
        if (pending?.side === "buy") cancelEntry(timeMs, "gap", events);
        if (position) {
          unresolved = position;
          position = null;
          pending = null;
          events.push({type: "unresolved", ...unresolved, timeMs, reason: "gap"});
        }
      }
      if (firstMs === null) firstMs = timeMs;
      lastMs = timeMs;
      segment = nextSegment;
      count++;
      prices = market.prices;
      history = market.history;
      rows = entryRanking ?? market.rows;
      if (unresolved && !gap && prices.has(unresolved.id)) {
        position = unresolved; unresolved = null;
        pending = {side:"sell",id:position.id,name:position.name,units:position.units,reason:"gap",
          readyMs:timeMs,latencyMs:0,referenceLastNis:prices.get(position.id).last};
      }
      if (!unresolved) {
        if (pending) settlePending(timeMs, events);
        else {
          makeDecision(timeMs, events, entrySettings);
          if (pending && pending.latencyMs === 0) settlePending(timeMs, events);
        }
      }
      for (const event of events) onEvent(Object.freeze(event));
      return events;
    }

    return Object.freeze({ingest, snapshot, settings, marketRows: () => rows.map(row => ({...row}))});
  }

  function fromExperiment005Cycle(cycle, names = new Map(), priceScale = 0.01) {
    if (!validNumber(priceScale) || priceScale <= 0 || !validNumber(cycle?.completedMonoMs) ||
        !Array.isArray(cycle.samples)) throw new Error("סבב או יחידת שער לא תקינים");
    return {
      timeMs: cycle.completedMonoMs,
      segment: String(cycle.runId) + "/" + String(cycle.sequenceEpoch),
      quotes: cycle.samples.map(sample => {
        const {bid1, ask1, bidSize1, askSize1, last} = sample.fields;
        const id = String(sample.securityId);
        return {id, name: names.get(id) ?? id, observedMs: sample.groupReceivedMonoMs ?? null,
          bid: bid1 === null ? null : bid1 * priceScale, ask: ask1 === null ? null : ask1 * priceScale,
          last: last === null ? null : last * priceScale, bidSize: bidSize1, askSize: askSize1};
      })
    };
  }

  function* readRecording(data) {
    if (Array.isArray(data?.records) && Array.isArray(data?.manifest?.catalog?.catalog)) {
      const names = new Map(data.manifest.catalog.catalog.map(item => [String(item.securityId), item.name]));
      const records = data.records.slice().sort((a, b) => a.candidate.cycleId - b.candidate.cycleId);
      for (const {candidate} of records) yield fromExperiment005Cycle(candidate, names);
    } else if (Array.isArray(data?.cycles)) {
      for (const cycle of data.cycles) yield fromExperiment005Cycle(cycle);
    } else if (Array.isArray(data?.batches)) {
      yield* data.batches;
    } else if (Array.isArray(data)) {
      const v2 = Array.isArray(data[0]?.samples);
      for (const row of data) yield v2 ? fromExperiment005Cycle(row) : row;
    } else {
      throw new Error("פורמט הקלטה לא מוכר");
    }
  }

  function demoBatches() {
    const prices = [9.98, 9.99, 10, 10, 10.01, 10.04, 10.05, 10.05, 10.05,
      10.06, 10.07, 10.07, 10.05, 10.02, 10.01, 10.01];
    // A repeated rise followed by a reversal exercises rising and declining quotes.
    for (let i = 0; i < 110; i++) {
      const phase = i % 28;
      const steps = phase < 17 ? phase : 16 - 2 * (phase - 16);
      prices.push(Number((10 + steps * 0.012).toFixed(3)));
    }
    return prices.map((bid, i) => ({timeMs: i * 1000, quotes: [
      {id: "1001", name: "מניית דמה", last: bid, bid, ask: Number((bid + 0.008).toFixed(3)), bidSize: 1000, askSize: 1000},
      {id: "1002", name: "מניית דמה ב׳", last: 20, bid: 20, ask: 20.01, bidSize: 1000, askSize: 1000}
    ]}));
  }

  const api = Object.freeze({DEFAULTS, PROFILES, createEngine, feeNis, affordableUnits, fromExperiment005Cycle, readRecording, demoBatches});
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MarketFlowV3Engine = api;
})(globalThis);
