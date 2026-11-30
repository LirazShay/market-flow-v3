(function (root) {
  "use strict";

  const DEFAULTS = Object.freeze({
    budgetNis: 5000, feeRate: 0.0007, minFeeNis: 3, targetNis: 1, maxLossNis: 20,
    holdMs: 60000, latencyMs: 1000, buyTimeoutMs: 4000, maxQuoteAgeMs: 1500,
    maxGapMs: 3500, maxSpreadBps: 20, bidRises: 2, minRiseBps: 8
  });
  const validNumber = value => typeof value === "number" && Number.isFinite(value);

  function settingsFrom(options) {
    const result = {};
    for (const [key, fallback] of Object.entries(DEFAULTS)) {
      const value = options[key] ?? fallback;
      if (!validNumber(value) || value <= 0) throw new Error("ערך הגדרה לא תקין: " + key);
      result[key] = value;
    }
    if (result.feeRate >= 1 || !Number.isSafeInteger(result.bidRises) ||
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

  function exitNet(position, bid, settings) {
    const proceeds = bid * position.units;
    return proceeds - feeNis(proceeds, settings) - position.costNis;
  }

  function usableQuotes(batch, settings) {
    const quotes = new Map();
    const seen = new Set();
    for (const row of batch.quotes) {
      if (!row || typeof row.id !== "string" || !row.id || seen.has(row.id)) {
        throw new Error("מזהה מניה חסר או כפול בדגימה");
      }
      seen.add(row.id);
      const {bid, ask, bidSize, askSize} = row;
      const observedMs = Object.hasOwn(row, "observedMs") ? row.observedMs : batch.timeMs;
      if (validNumber(observedMs) && observedMs >= 0 && observedMs <= batch.timeMs &&
          batch.timeMs - observedMs <= settings.maxQuoteAgeMs &&
          validNumber(bid) && validNumber(ask) && bid > 0 && bid <= ask &&
          Number.isSafeInteger(bidSize) && Number.isSafeInteger(askSize) &&
          bidSize > 0 && askSize > 0) quotes.set(row.id, {...row, observedMs});
    }
    return quotes;
  }

  function momentumFor(quotes, previous) {
    const current = new Map();
    for (const [id, quote] of quotes) {
      const prior = previous.get(id);
      const rising = prior && quote.observedMs > prior.observedMs && quote.bid > prior.bid;
      current.set(id, {
        bid: quote.bid, observedMs: quote.observedMs,
        rises: rising ? prior.rises + 1 : 0,
        startBid: rising ? prior.startBid : quote.bid
      });
    }
    return current;
  }

  function bestEntry(quotes, momentum, cash, settings) {
    let best = null;
    for (const [id, quote] of quotes) {
      const trend = momentum.get(id);
      if (trend.rises < settings.bidRises) continue;
      const spreadBps = 10000 * (quote.ask - quote.bid) / quote.ask;
      const riseBps = 10000 * (quote.bid / trend.startBid - 1);
      if (spreadBps > settings.maxSpreadBps || riseBps < settings.minRiseBps) continue;
      const units = Math.min(quote.askSize, quote.bidSize, affordableUnits(quote.ask, cash, settings));
      if (units < 1) continue;
      const purchase = units * quote.ask;
      const score = riseBps - spreadBps - 20000 * feeNis(purchase, settings) / purchase;
      if (!best || score > best.score || (score === best.score && id < best.id)) {
        best = {id, name: quote.name ?? id, units, limitNis: quote.ask, riseBps, spreadBps, score};
      }
    }
    return best;
  }

  function createEngine(options = {}, onEvent = () => {}) {
    const settings = settingsFrom(options);
    let cashNis = settings.budgetNis;
    let realizedNis = 0, closed = 0, wins = 0, count = 0;
    let firstMs = null, lastMs = null, segment = null;
    let quotes = new Map(), momentum = new Map();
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
      const quote = quotes.get(pending.id);
      if (!quote || quote.observedMs < pending.readyMs) return;
      if (pending.side === "buy") {
        if (quote.ask > pending.limitNis || quote.askSize < pending.units) return;
        const gross = quote.ask * pending.units;
        const fee = feeNis(gross, settings);
        position = {
          id: pending.id, name: pending.name, units: pending.units, timeMs,
          priceNis: quote.ask, feeNis: fee, costNis: gross + fee
        };
        cashNis -= position.costNis;
        events.push({type: "buy-filled", ...position});
      } else {
        if (quote.bidSize < position.units) return;
        const gross = quote.bid * position.units;
        const fee = feeNis(gross, settings);
        const netNis = gross - fee - position.costNis;
        cashNis += gross - fee;
        realizedNis += netNis;
        closed++;
        if (netNis > 0) wins++;
        events.push({type: "sell-filled", timeMs, id: position.id, name: position.name,
          units: position.units, priceNis: quote.bid, feeNis: fee, netNis, reason: pending.reason,
          holdMs: timeMs - position.timeMs, buyFeeNis: position.feeNis});
        position = null;
      }
      pending = null;
    }

    function makeDecision(timeMs, events) {
      if (position) {
        const quote = quotes.get(position.id);
        const net = quote && quote.bidSize >= position.units ? exitNet(position, quote.bid, settings) : null;
        let reason = null;
        if (net !== null && net >= settings.targetNis) reason = "target";
        else if (net !== null && net <= -settings.maxLossNis) reason = "stop";
        else if (timeMs - position.timeMs >= settings.holdMs) reason = "timeout";
        if (reason) {
          pending = {side: "sell", id: position.id, name: position.name, units: position.units,
            indicativeBidNis: quote?.bid ?? null, readyMs: timeMs + settings.latencyMs, reason};
          events.push({type: "sell-signal", timeMs, ...pending});
        }
        return;
      }
      const candidate = bestEntry(quotes, momentum, Math.min(cashNis, settings.budgetNis), settings);
      if (candidate) {
        pending = {...candidate, side: "buy", readyMs: timeMs + settings.latencyMs,
          expiresMs: timeMs + settings.buyTimeoutMs};
        events.push({type: "buy-signal", timeMs, ...pending});
      }
    }

    function snapshot() {
      const durationMs = lastMs === null ? 0 : lastMs - firstMs;
      const quote = position && quotes.get(position.id);
      const openNetNis = quote && quote.bidSize >= position.units ? exitNet(position, quote.bid, settings) : null;
      return {count, durationMs, closed, wins, realizedNis, cashNis, openNetNis,
        quoteCount: quotes.size, netPerMinute: durationMs > 0 ? realizedNis * 60000 / durationMs : null,
        pending: pending && {...pending}, position: position && {...position},
        unresolved: unresolved && {...unresolved}};
    }

    function ingest(batch) {
      if (!batch || !validNumber(batch.timeMs) || batch.timeMs < 0 ||
          (lastMs !== null && batch.timeMs <= lastMs) || !Array.isArray(batch.quotes)) {
        throw new Error("זמני הדגימות צריכים לעלות ברצף");
      }
      const timeMs = batch.timeMs;
      const nextSegment = batch.segment ?? "recording";
      const events = [];
      const nextQuotes = usableQuotes(batch, settings);
      if (lastMs !== null && (timeMs - lastMs > settings.maxGapMs || segment !== nextSegment)) {
        momentum.clear();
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
      quotes = nextQuotes;
      momentum = momentumFor(quotes, momentum);
      if (!unresolved) {
        if (pending) settlePending(timeMs, events);
        else makeDecision(timeMs, events);
      }
      for (const event of events) onEvent(Object.freeze(event));
      return events;
    }

    return Object.freeze({ingest, snapshot, settings});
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
    return prices.map((bid, i) => ({timeMs: i * 1000, quotes: [
      {id: "1001", name: "מניית דמה", bid, ask: Number((bid + 0.01).toFixed(2)), bidSize: 1000, askSize: 1000},
      {id: "1002", name: "מניית דמה ב׳", bid: 20, ask: 20.01, bidSize: 1000, askSize: 1000}
    ]}));
  }

  const api = Object.freeze({DEFAULTS, createEngine, feeNis, affordableUnits, fromExperiment005Cycle, readRecording, demoBatches});
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MarketFlowV3Engine = api;
})(globalThis);
