(function (root) {
  "use strict";

  const DEFAULTS = Object.freeze({
    budgetNis: 5000, feeRate: 0.0007, minFeeNis: 3, targetNis: 1, maxLossNis: 20,
    holdMs: 60000, latencyMs: 0, buyTimeoutMs: 4000, maxQuoteAgeMs: 1500,
    horizonSec: 60, minWins: 2, lookbackMs: 10000, maxGapMs: 3500, maxSpreadBps: 20, bidRises: 2, minRiseBps: 8
  });
  const PROFILES = Object.freeze({
    balanced: {label: "מאוזן", minWins: 2, lookbackMs: 10000, maxSpreadBps: 20, bidRises: 2, minRiseBps: 8},
    patient: {label: "סלקטיבי", minWins: 3, lookbackMs: 20000, maxSpreadBps: 12, bidRises: 3, minRiseBps: 15},
    active: {label: "רגיש", minWins: 1, lookbackMs: 6000, maxSpreadBps: 30, bidRises: 1, minRiseBps: 4}
  });
  const validNumber = value => typeof value === "number" && Number.isFinite(value);

  function settingsFrom(options) {
    const result = {};
    for (const [key, fallback] of Object.entries(DEFAULTS)) {
      const value = options[key] ?? fallback;
      if (!validNumber(value) || value < 0 || (value === 0 && key !== "latencyMs")) throw new Error("ערך הגדרה לא תקין: " + key);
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

  // Compare both sides of the displayed book on the same trailing window.
  function assessBook(batch, quotes, history, cash, settings, tracker) {
    const nextHistory = new Map();
    const rows = batch.quotes.map(raw => {
      const q = quotes.get(raw.id);
      const row = {id: raw.id, name: raw.name ?? raw.id, bid: raw.bid, ask: raw.ask,
        last: raw.last, bidSize: raw.bidSize, askSize: raw.askSize, eligible: false};
      if (!q) {
        const observed = Object.hasOwn(raw, "observedMs") ? raw.observedMs : batch.timeMs;
        if (!validNumber(observed) || observed < 0 || observed > batch.timeMs ||
            batch.timeMs - observed > settings.maxQuoteAgeMs) row.reason = "זמן קליטה חסר או ישן";
        else if (!(raw.bid > 0 && raw.ask >= raw.bid)) row.reason = "מחיר חסר או ספר מוצלב";
        else row.reason = "כמות או ציטוט לא תקינים";
        return row;
      }
      const trail = (history.get(q.id) ?? []).filter(point => point.t >= q.observedMs - settings.lookbackMs);
      const last = trail.at(-1);
      const fresh = !last || q.observedMs > last.t;
      if (fresh) trail.push({t: q.observedMs, bid: q.bid, ask: q.ask});
      nextHistory.set(q.id, trail);
      const first = trail[0];
      let rises = 0, askDirection = 0, travel = 0, lastBidRise = -Infinity;
      for (let i = 1; i < trail.length; i++) {
        travel += Math.abs(trail[i].bid - trail[i-1].bid);
        if (trail[i].bid > trail[i-1].bid) { rises++; lastBidRise = trail[i].t; }
        const change = trail[i].ask - trail[i-1].ask;
        if (change) askDirection = Math.sign(change);
      }
      row.efficiency = travel > 0 ? Math.max(0, q.bid - first.bid) / travel : 0;
      row.bidDelta = fresh && last ? q.bid - last.bid : null;
      row.askDelta = fresh && last ? q.ask - last.ask : null;
      row.updates = trail.length;
      row.bidSteps = rises;
      row.riseBps = 10000 * (q.bid / first.bid - 1);
      row.askBps = 10000 * (q.ask / first.ask - 1);
      row.spreadBps = 10000 * (q.ask - q.bid) / q.ask;
      row.units = Math.min(q.bidSize, q.askSize, affordableUnits(q.ask, cash, settings));
      row.limitNis = q.ask;
      const matches = tracker.matches(q.id);
      row.cases = matches.length;
      row.wins = matches.filter(item => item.netNis > 0).length;
      row.meanNet = row.cases ? matches.reduce((sum, item) => sum + item.netNis, 0) / row.cases : null;
      row.pattern = tracker.pattern(q.id);
      const recentResult = tracker.forStock(q.id);
      row.windowNet = recentResult && batch.timeMs - recentResult.to <= settings.maxGapMs ? recentResult.netNis : null;
      if (row.units > 0) {
        const cost = row.units * q.ask;
        const required = cost + feeNis(cost, settings) + settings.targetNis;
        row.targetBid = Math.max(required + settings.minFeeNis, required / (1 - settings.feeRate)) / row.units;
        // Reprice each comparable historical return at today's entry size and fees.
        if (row.cases) {
          row.historyNet = matches.reduce((sum, item) => {
            const projectedSale = cost * item.bid / item.ask;
            return sum + projectedSale - feeNis(projectedSale, settings) - cost - feeNis(cost, settings);
          }, 0) / row.cases;
        }
        const movement = Math.min(q.bid - first.bid, q.ask - first.ask);
        const sale = row.units * Math.max(0, q.bid + movement * row.efficiency);
        row.waveNet = sale - feeNis(sale, settings) - cost - feeNis(cost, settings);
        const weight = Math.min(0.7, row.cases / (row.cases + 4));
        row.score = (1 - weight) * row.waveNet + weight * (row.historyNet ?? 0);
      }
      if (!row.units) row.reason = "תקציב זמין אינו מספיק";
      else if (!last) row.reason = "איסוף היסטוריה";
      else if (askDirection < 0) row.reason = "השינוי האחרון ב־ASK היה ירידה";
      else if (row.spreadBps > settings.maxSpreadBps) row.reason = "מרווח רחב";

      else if (!fresh || q.observedMs - lastBidRise > 3000 || q.bid < last.bid || row.askBps <= 0 || rises < settings.bidRises || row.riseBps < settings.minRiseBps)
        row.reason = "ממתינה להתחזקות נוספת ב־BID";
      else if (row.score < settings.targetNis) row.reason = "הציון בשקלים לאחר עמלות מתחת ליעד";
      else if (row.wins < settings.minWins && !(settings.minWins < 3 && row.efficiency >= 0.75 &&
          (row.windowNet > 0 || row.waveNet >= 2 * settings.targetNis)))
        row.reason = "הגל עדיין חלש לפתיחת עסקה ללא היסטוריה מספקת";
      else {
        row.eligible = true;
        row.reason = row.wins >= settings.minWins && row.meanNet > 0 ? "גל עולה עם חזרות רווחיות" : "גל עולה בשני צדי הספר";
      }
      return row;
    });
    rows.sort((a, b) => Number(b.eligible) - Number(a.eligible) ||
      (b.score ?? -Infinity) - (a.score ?? -Infinity) || a.id.localeCompare(b.id));
    return {history: nextHistory, rows};
  }

  function createEngine(options = {}, onEvent = () => {}, strategy = "book") {
    if (!["book", "baseline"].includes(strategy)) throw new Error("Unknown strategy");
    const settings = settingsFrom(options);
    let history = new Map(), rows = [];
    const tracker = strategy === "book" ? createOpportunityTracker(settings.horizonSec, settings) : null;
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
      if (!quote || quote.observedMs <= (pending.afterObservedMs ?? -Infinity) || (settings.latencyMs > 0 && quote.observedMs < pending.readyMs)) return;
      if (pending.side === "buy") {
        const units = Math.min(pending.units, quote.askSize,
          affordableUnits(quote.ask, Math.min(settings.budgetNis, cashNis), settings));
        if (!units) { cancelEntry(timeMs, "cash", events); return; }
        const gross = quote.ask * units;
        const fee = feeNis(gross, settings);
        position = {
          id: pending.id, name: pending.name, units, timeMs, requestedUnits: pending.units,
          priceNis: quote.ask, feeNis: fee, costNis: gross + fee, partialNetNis: 0
        };
        cashNis -= position.costNis;
        events.push({type: "buy-filled", ...position});
      } else {
        const units = Math.min(quote.bidSize, position.units);
        const fraction = units / position.units;
        const gross = quote.bid * units;
        const fee = feeNis(gross, settings);
        const cost = position.costNis * fraction;
        const netNis = gross - fee - cost;
        cashNis += gross - fee;
        realizedNis += netNis;
        position.partialNetNis += netNis;
        events.push({type: "sell-filled", timeMs, id: position.id, name: position.name,
          units, priceNis: quote.bid, feeNis: fee, netNis, reason: pending.reason,
          holdMs: timeMs - position.timeMs, buyFeeNis: position.feeNis * fraction});
        if (units < position.units) {
          position.units -= units;
          position.costNis -= cost;
          position.feeNis *= 1 - fraction;
          pending.units = position.units;
          pending.afterObservedMs = quote.observedMs;
          pending.readyMs = timeMs + settings.latencyMs;
          return;
        }
        closed++;
        if (position.partialNetNis > 0) wins++;
        position = null;
      }
      pending = null;
    }

    function makeDecision(timeMs, events) {
      if (position) {
        const quote = quotes.get(position.id);
        const net = quote ? position.partialNetNis + exitNet(position, quote.bid, settings) : null;
        let reason = null;
        if (net !== null && net <= -settings.maxLossNis) reason = "stop";
        else if (timeMs - position.timeMs >= Math.min(settings.holdMs, settings.horizonSec * 1000)) reason = "timeout";
        if (reason) {
          pending = {side: "sell", id: position.id, name: position.name, units: position.units,
            indicativeBidNis: quote?.bid ?? null, readyMs: timeMs + settings.latencyMs, reason};
          events.push({type: "sell-signal", timeMs, ...pending});
        }
        return;
      }
      const candidate = strategy === "baseline" ? bestEntry(quotes, momentum, Math.min(cashNis, settings.budgetNis), settings) : rows.find(row => row.eligible);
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
        history.clear();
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
      if (strategy === "baseline") momentum = momentumFor(quotes, momentum);
      else {
        const capacity = position || unresolved ? settings.budgetNis : Math.min(cashNis, settings.budgetNis);
        tracker.ingest(batch, quotes);
        const book = assessBook(batch, quotes, history, capacity, settings, tracker);
        rows = book.rows;
        history = book.history;
      }
      if (!unresolved) {
        if (pending) settlePending(timeMs, events);
        else {
          makeDecision(timeMs, events);
          if (pending && settings.latencyMs === 0) settlePending(timeMs, events);
        }
      }
      for (const event of events) onEvent(Object.freeze(event));
      return events;
    }

    return Object.freeze({ingest, snapshot, settings, tracker, marketRows: () => rows.map(row => ({...row}))});
  }

  function createOpportunityTracker(seconds, options) {
    if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 300) throw new Error("חלון המעקב הוא 1–300 שניות");
    const settings = settingsFrom(options);
    let waiting = new Map(), latest = new Map(), recent = [];
    let lastMs = null, segment, measured = 0, profitable = 0, missing = 0;
    let previous = new Map(), patterns = new Map(), positive = [], crosses = 0, episodes = 0;
    const inProfit = new Set();
    const evidence = new Map();
    const key = (id, pattern) => JSON.stringify([id, pattern]);
    function ingest(batch, quotes = usableQuotes(batch, settings)) {
      if (lastMs !== null && (batch.timeMs - lastMs > settings.maxGapMs || batch.segment !== segment)) {
        for (const queue of waiting.values()) missing += queue.length;
        waiting.clear();
        latest.clear();
        previous.clear();
        evidence.clear();
        inProfit.clear();
      }
      lastMs = batch.timeMs;
      segment = batch.segment;
      const completed = [];
      for (const [id, queue] of waiting) {
        const q = quotes.get(id);
        let used = 0;
        for (const entry of queue) {
          if (q && q.observedMs >= entry.due && q.observedMs <= entry.due + settings.maxQuoteAgeMs) {
            if (q.bidSize >= entry.units) {
              const netNis = exitNet(entry, q.bid, settings);
              const result = {id, name: q.name ?? id, from: entry.from, to: q.observedMs,
                units: entry.units, ask: entry.ask, bid: q.bid, netNis, pattern: entry.pattern};
              const bucketKey = key(id, entry.pattern);
              const bucket = evidence.get(bucketKey) ?? [];
              if (!bucket.length || entry.from >= bucket.at(-1).to) {
                bucket.push(result);
                if (bucket.length > 20) bucket.shift();
                evidence.set(bucketKey, bucket);
              }
              if (q.bid > entry.ask) crosses++;
              if (netNis > 0 && !inProfit.has(id)) { result.startOfWave = true; episodes++; }
              if (netNis > 0) inProfit.add(id);
              else inProfit.delete(id);
              completed.push(result);
              latest.set(id, result);
              measured++;
              if (netNis > 0) profitable++;
            } else { missing++; inProfit.delete(id); }
          } else if (batch.timeMs > entry.due + settings.maxQuoteAgeMs * 2) { missing++; inProfit.delete(id); }
          else break;
          used++;
        }
        if (used) queue.splice(0, used);
        if (!queue.length) waiting.delete(id);
      }
      patterns = new Map();
      for (const [id, q] of quotes) {
        const prior = previous.get(id);
        const direction = delta => delta > 0 ? "עולה" : delta < 0 ? "יורד" : "יציב";
        const spreadBps = (q.ask / q.bid - 1) * 10000;
        const pattern = prior ? "BID " + direction(q.bid - prior.bid) + " · ASK " +
          direction(q.ask - prior.ask) + " · מרווח " + (spreadBps <= 10 ? "עד 0.1%" : spreadBps <= 20 ? "עד 0.2%" : "מעל 0.2%") : "תחילת רצף";
        patterns.set(id, pattern);
        const units = Math.min(q.askSize, affordableUnits(q.ask, settings.budgetNis, settings));
        if (!units) continue;
        if (!waiting.has(id)) waiting.set(id, []);
        const queue = waiting.get(id);
        if (queue.length && queue.at(-1).from >= q.observedMs) continue;
        const cost = units * q.ask;
        queue.push({from: q.observedMs, due: q.observedMs + seconds * 1000, units,
          ask: q.ask, pattern, costNis: cost + feeNis(cost, settings)});
      }
      previous = quotes;
      if (completed.length) {
        recent = completed.concat(recent).slice(0, 120);
        positive = completed.filter(item => item.startOfWave).concat(positive).slice(0, 120);
      }
    }
    return {ingest, snapshot: () => ({seconds, measured, profitable, crosses, episodes, missing, recent: recent.slice(), positive: positive.slice()}),
      forStock: id => latest.get(id), pattern: id => patterns.get(id),
      matches: id => (evidence.get(key(id, patterns.get(id))) ?? []).filter(item => item.to >= lastMs - 600000)};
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
    // A repeated rise followed by a reversal exercises both sides of the tracker.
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

  const api = Object.freeze({DEFAULTS, PROFILES, createEngine, createOpportunityTracker, feeNis, affordableUnits, fromExperiment005Cycle, readRecording, demoBatches});
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MarketFlowV3Engine = api;
})(globalThis);
