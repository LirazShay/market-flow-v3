// Market Flow v3 · standalone local Node server. Run: node market-flow-v3.js
(function(){
if(typeof require!=='function'||typeof module!=='object'){throw Error('Run with Node. Copy the Leumi collector from the local dashboard.');}
const files={"./engine.js":function(module,require){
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

},
"./vendor/ws.cjs":function(module,require){
/* websockets/ws v8.23.1, https://github.com/websockets/ws/tree/8.23.1
Copyright (c) 2011 Einar Otto Stangvik <einaros@gmail.com>
Copyright (c) 2013 Arnout Kazemier and contributors
Copyright (c) 2016 Luigi Pinca and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

*/
const factories = {
"./websocket-server": function (module, exports, require) {
/* eslint no-unused-vars: ["error", { "varsIgnorePattern": "^Duplex$", "caughtErrors": "none" }] */

'use strict';

const EventEmitter = require('events');
const http = require('http');
const { Duplex } = require('stream');
const { createHash } = require('crypto');

const extension = require('./extension');
const PerMessageDeflate = require('./permessage-deflate');
const subprotocol = require('./subprotocol');
const WebSocket = require('./websocket');
const { CLOSE_TIMEOUT, GUID, kWebSocket } = require('./constants');

const keyRegex = /^[+/0-9A-Za-z]{22}==$/;

const RUNNING = 0;
const CLOSING = 1;
const CLOSED = 2;

/**
 * Class representing a WebSocket server.
 *
 * @extends EventEmitter
 */
class WebSocketServer extends EventEmitter {
  /**
   * Create a `WebSocketServer` instance.
   *
   * @param {Object} options Configuration options
   * @param {Boolean} [options.allowSynchronousEvents=true] Specifies whether
   *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
   *     multiple times in the same tick
   * @param {Boolean} [options.autoPong=true] Specifies whether or not to
   *     automatically send a pong in response to a ping
   * @param {Number} [options.backlog=511] The maximum length of the queue of
   *     pending connections
   * @param {Boolean} [options.clientTracking=true] Specifies whether or not to
   *     track clients
   * @param {Number} [options.closeTimeout=30000] Duration in milliseconds to
   *     wait for the closing handshake to finish after `websocket.close()` is
   *     called
   * @param {Function} [options.handleProtocols] A hook to handle protocols
   * @param {String} [options.host] The hostname where to bind the server
   * @param {Number} [options.maxBufferedChunks=262144] The maximum number of
   *     buffered data chunks
   * @param {Number} [options.maxFragments=16384] The maximum number of message
   *     fragments
   * @param {Number} [options.maxPayload=104857600] The maximum allowed message
   *     size
   * @param {Number} [options.maxPendingAutoPongs=60] The maximum number of
   *     pending automatic pongs
   * @param {Boolean} [options.noServer=false] Enable no server mode
   * @param {String} [options.path] Accept only connections matching this path
   * @param {(Boolean|Object)} [options.perMessageDeflate=false] Enable/disable
   *     permessage-deflate
   * @param {Number} [options.port] The port where to bind the server
   * @param {(http.Server|https.Server)} [options.server] A pre-created HTTP/S
   *     server to use
   * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
   *     not to skip UTF-8 validation for text and close messages
   * @param {Function} [options.verifyClient] A hook to reject connections
   * @param {Function} [options.WebSocket=WebSocket] Specifies the `WebSocket`
   *     class to use. It must be the `WebSocket` class or class that extends it
   * @param {Function} [callback] A listener for the `listening` event
   */
  constructor(options, callback) {
    super();

    options = {
      allowSynchronousEvents: true,
      autoPong: true,
      maxBufferedChunks: 256 * 1024,
      maxFragments: 16 * 1024,
      maxPayload: 100 * 1024 * 1024,
      maxPendingAutoPongs: 60,
      skipUTF8Validation: false,
      perMessageDeflate: false,
      handleProtocols: null,
      clientTracking: true,
      closeTimeout: CLOSE_TIMEOUT,
      verifyClient: null,
      noServer: false,
      backlog: null, // use default (511 as implemented in net.js)
      server: null,
      host: null,
      path: null,
      port: null,
      WebSocket,
      ...options
    };

    if (
      (options.port == null && !options.server && !options.noServer) ||
      (options.port != null && (options.server || options.noServer)) ||
      (options.server && options.noServer)
    ) {
      throw new TypeError(
        'One and only one of the "port", "server", or "noServer" options ' +
          'must be specified'
      );
    }

    if (options.port != null) {
      this._server = http.createServer((req, res) => {
        const body = http.STATUS_CODES[426];

        res.writeHead(426, {
          'Content-Length': body.length,
          'Content-Type': 'text/plain'
        });
        res.end(body);
      });
      this._server.listen(
        options.port,
        options.host,
        options.backlog,
        callback
      );
    } else if (options.server) {
      this._server = options.server;
    }

    if (this._server) {
      const emitConnection = this.emit.bind(this, 'connection');

      this._removeListeners = addListeners(this._server, {
        listening: this.emit.bind(this, 'listening'),
        error: this.emit.bind(this, 'error'),
        upgrade: (req, socket, head) => {
          this.handleUpgrade(req, socket, head, emitConnection);
        }
      });
    }

    if (options.perMessageDeflate === true) options.perMessageDeflate = {};
    if (options.clientTracking) {
      this.clients = new Set();
      this._shouldEmitClose = false;
    }

    this.options = options;
    this._state = RUNNING;
  }

  /**
   * Returns the bound address, the address family name, and port of the server
   * as reported by the operating system if listening on an IP socket.
   * If the server is listening on a pipe or UNIX domain socket, the name is
   * returned as a string.
   *
   * @return {(Object|String|null)} The address of the server
   * @public
   */
  address() {
    if (this.options.noServer) {
      throw new Error('The server is operating in "noServer" mode');
    }

    if (!this._server) return null;
    return this._server.address();
  }

  /**
   * Stop the server from accepting new connections and emit the `'close'` event
   * when all existing connections are closed.
   *
   * @param {Function} [cb] A one-time listener for the `'close'` event
   * @public
   */
  close(cb) {
    if (this._state === CLOSED) {
      if (cb) {
        this.once('close', () => {
          cb(new Error('The server is not running'));
        });
      }

      process.nextTick(emitClose, this);
      return;
    }

    if (cb) this.once('close', cb);

    if (this._state === CLOSING) return;
    this._state = CLOSING;

    if (this.options.noServer || this.options.server) {
      if (this._server) {
        this._removeListeners();
        this._removeListeners = this._server = null;
      }

      if (this.clients) {
        if (!this.clients.size) {
          process.nextTick(emitClose, this);
        } else {
          this._shouldEmitClose = true;
        }
      } else {
        process.nextTick(emitClose, this);
      }
    } else {
      const server = this._server;

      this._removeListeners();
      this._removeListeners = this._server = null;

      //
      // The HTTP/S server was created internally. Close it, and rely on its
      // `'close'` event.
      //
      server.close(() => {
        emitClose(this);
      });
    }
  }

  /**
   * See if a given request should be handled by this server instance.
   *
   * @param {http.IncomingMessage} req Request object to inspect
   * @return {Boolean} `true` if the request is valid, else `false`
   * @public
   */
  shouldHandle(req) {
    if (this.options.path) {
      const index = req.url.indexOf('?');
      const pathname = index !== -1 ? req.url.slice(0, index) : req.url;

      if (pathname !== this.options.path) return false;
    }

    return true;
  }

  /**
   * Handle a HTTP Upgrade request.
   *
   * @param {http.IncomingMessage} req The request object
   * @param {Duplex} socket The network socket between the server and client
   * @param {Buffer} head The first packet of the upgraded stream
   * @param {Function} cb Callback
   * @public
   */
  handleUpgrade(req, socket, head, cb) {
    socket.on('error', socketOnError);

    const key = req.headers['sec-websocket-key'];
    const upgrade = req.headers.upgrade;
    const version = req.headers['sec-websocket-version'];

    if (req.method !== 'GET') {
      const message = 'Invalid HTTP method';
      abortHandshakeOrEmitwsClientError(this, req, socket, 405, message);
      return;
    }

    if (upgrade === undefined || upgrade.toLowerCase() !== 'websocket') {
      const message = 'Invalid Upgrade header';
      abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
      return;
    }

    if (key === undefined || !keyRegex.test(key)) {
      const message = 'Missing or invalid Sec-WebSocket-Key header';
      abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
      return;
    }

    if (version !== '13' && version !== '8') {
      const message = 'Missing or invalid Sec-WebSocket-Version header';
      abortHandshakeOrEmitwsClientError(this, req, socket, 400, message, {
        'Sec-WebSocket-Version': '13, 8'
      });
      return;
    }

    if (!this.shouldHandle(req)) {
      abortHandshake(socket, 400);
      return;
    }

    const secWebSocketProtocol = req.headers['sec-websocket-protocol'];
    let protocols = new Set();

    if (secWebSocketProtocol !== undefined) {
      try {
        protocols = subprotocol.parse(secWebSocketProtocol);
      } catch (err) {
        const message = 'Invalid Sec-WebSocket-Protocol header';
        abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
        return;
      }
    }

    const secWebSocketExtensions = req.headers['sec-websocket-extensions'];
    const extensions = {};

    if (
      this.options.perMessageDeflate &&
      secWebSocketExtensions !== undefined
    ) {
      const perMessageDeflate = new PerMessageDeflate({
        ...this.options.perMessageDeflate,
        isServer: true,
        maxPayload: this.options.maxPayload
      });

      try {
        const offers = extension.parse(secWebSocketExtensions);

        if (offers[PerMessageDeflate.extensionName]) {
          perMessageDeflate.accept(offers[PerMessageDeflate.extensionName]);
          extensions[PerMessageDeflate.extensionName] = perMessageDeflate;
        }
      } catch (err) {
        const message =
          'Invalid or unacceptable Sec-WebSocket-Extensions header';
        abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
        return;
      }
    }

    //
    // Optionally call external client verification handler.
    //
    if (this.options.verifyClient) {
      const info = {
        origin:
          req.headers[`${version === '8' ? 'sec-websocket-origin' : 'origin'}`],
        secure: !!(req.socket.authorized || req.socket.encrypted),
        req
      };

      if (this.options.verifyClient.length === 2) {
        this.options.verifyClient(info, (verified, code, message, headers) => {
          if (!verified) {
            return abortHandshake(socket, code || 401, message, headers);
          }

          this.completeUpgrade(
            extensions,
            key,
            protocols,
            req,
            socket,
            head,
            cb
          );
        });
        return;
      }

      if (!this.options.verifyClient(info)) return abortHandshake(socket, 401);
    }

    this.completeUpgrade(extensions, key, protocols, req, socket, head, cb);
  }

  /**
   * Upgrade the connection to WebSocket.
   *
   * @param {Object} extensions The accepted extensions
   * @param {String} key The value of the `Sec-WebSocket-Key` header
   * @param {Set} protocols The subprotocols
   * @param {http.IncomingMessage} req The request object
   * @param {Duplex} socket The network socket between the server and client
   * @param {Buffer} head The first packet of the upgraded stream
   * @param {Function} cb Callback
   * @throws {Error} If called more than once with the same socket
   * @private
   */
  completeUpgrade(extensions, key, protocols, req, socket, head, cb) {
    //
    // Destroy the socket if the client has already sent a FIN packet.
    //
    if (!socket.readable || !socket.writable) return socket.destroy();

    if (socket[kWebSocket]) {
      throw new Error(
        'server.handleUpgrade() was called more than once with the same ' +
          'socket, possibly due to a misconfiguration'
      );
    }

    if (this._state > RUNNING) return abortHandshake(socket, 503);

    const digest = createHash('sha1')
      .update(key + GUID)
      .digest('base64');

    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${digest}`
    ];

    const ws = new this.options.WebSocket(null, undefined, this.options);

    if (protocols.size) {
      //
      // Optionally call external protocol selection handler.
      //
      const protocol = this.options.handleProtocols
        ? this.options.handleProtocols(protocols, req)
        : protocols.values().next().value;

      if (protocol) {
        headers.push(`Sec-WebSocket-Protocol: ${protocol}`);
        ws._protocol = protocol;
      }
    }

    if (extensions[PerMessageDeflate.extensionName]) {
      const params = extensions[PerMessageDeflate.extensionName].params;
      const value = extension.format({
        [PerMessageDeflate.extensionName]: [params]
      });
      headers.push(`Sec-WebSocket-Extensions: ${value}`);
      ws._extensions = extensions;
    }

    //
    // Allow external modification/inspection of handshake headers.
    //
    this.emit('headers', headers, req);

    socket.write(headers.concat('\r\n').join('\r\n'));
    socket.removeListener('error', socketOnError);

    ws.setSocket(socket, head, {
      allowSynchronousEvents: this.options.allowSynchronousEvents,
      maxBufferedChunks: this.options.maxBufferedChunks,
      maxFragments: this.options.maxFragments,
      maxPayload: this.options.maxPayload,
      skipUTF8Validation: this.options.skipUTF8Validation
    });

    if (this.clients) {
      this.clients.add(ws);
      ws.on('close', () => {
        this.clients.delete(ws);

        if (this._shouldEmitClose && !this.clients.size) {
          process.nextTick(emitClose, this);
        }
      });
    }

    cb(ws, req);
  }
}

module.exports = WebSocketServer;

/**
 * Add event listeners on an `EventEmitter` using a map of <event, listener>
 * pairs.
 *
 * @param {EventEmitter} server The event emitter
 * @param {Object.<String, Function>} map The listeners to add
 * @return {Function} A function that will remove the added listeners when
 *     called
 * @private
 */
function addListeners(server, map) {
  for (const event of Object.keys(map)) server.on(event, map[event]);

  return function removeListeners() {
    for (const event of Object.keys(map)) {
      server.removeListener(event, map[event]);
    }
  };
}

/**
 * Emit a `'close'` event on an `EventEmitter`.
 *
 * @param {EventEmitter} server The event emitter
 * @private
 */
function emitClose(server) {
  server._state = CLOSED;
  server.emit('close');
}

/**
 * Handle socket errors.
 *
 * @private
 */
function socketOnError() {
  this.destroy();
}

/**
 * Close the connection when preconditions are not fulfilled.
 *
 * @param {Duplex} socket The socket of the upgrade request
 * @param {Number} code The HTTP response status code
 * @param {String} [message] The HTTP response body
 * @param {Object} [headers] Additional HTTP response headers
 * @private
 */
function abortHandshake(socket, code, message, headers) {
  //
  // The socket is writable unless the user destroyed or ended it before calling
  // `server.handleUpgrade()` or in the `verifyClient` function, which is a user
  // error. Handling this does not make much sense as the worst that can happen
  // is that some of the data written by the user might be discarded due to the
  // call to `socket.end()` below, which triggers an `'error'` event that in
  // turn causes the socket to be destroyed.
  //
  message = message || http.STATUS_CODES[code];
  headers = {
    Connection: 'close',
    'Content-Type': 'text/html',
    'Content-Length': Buffer.byteLength(message),
    ...headers
  };

  socket.once('finish', socket.destroy);

  socket.end(
    `HTTP/1.1 ${code} ${http.STATUS_CODES[code]}\r\n` +
      Object.keys(headers)
        .map((h) => `${h}: ${headers[h]}`)
        .join('\r\n') +
      '\r\n\r\n' +
      message
  );
}

/**
 * Emit a `'wsClientError'` event on a `WebSocketServer` if there is at least
 * one listener for it, otherwise call `abortHandshake()`.
 *
 * @param {WebSocketServer} server The WebSocket server
 * @param {http.IncomingMessage} req The request object
 * @param {Duplex} socket The socket of the upgrade request
 * @param {Number} code The HTTP response status code
 * @param {String} message The HTTP response body
 * @param {Object} [headers] The HTTP response headers
 * @private
 */
function abortHandshakeOrEmitwsClientError(
  server,
  req,
  socket,
  code,
  message,
  headers
) {
  if (server.listenerCount('wsClientError')) {
    const err = new Error(message);
    Error.captureStackTrace(err, abortHandshakeOrEmitwsClientError);

    server.emit('wsClientError', err, socket, req);
  } else {
    abortHandshake(socket, code, message, headers);
  }
}

},
"./extension": function (module, exports, require) {
'use strict';

const { tokenChars } = require('./validation');

/**
 * Adds an offer to the map of extension offers or a parameter to the map of
 * parameters.
 *
 * @param {Object} dest The map of extension offers or parameters
 * @param {String} name The extension or parameter name
 * @param {(Object|Boolean|String)} elem The extension parameters or the
 *     parameter value
 * @private
 */
function push(dest, name, elem) {
  if (dest[name] === undefined) dest[name] = [elem];
  else dest[name].push(elem);
}

/**
 * Parses the `Sec-WebSocket-Extensions` header into an object.
 *
 * @param {String} header The field value of the header
 * @return {Object} The parsed object
 * @public
 */
function parse(header) {
  const offers = Object.create(null);
  let params = Object.create(null);
  let mustUnescape = false;
  let isEscaping = false;
  let inQuotes = false;
  let extensionName;
  let paramName;
  let start = -1;
  let code = -1;
  let end = -1;
  let i = 0;

  for (; i < header.length; i++) {
    code = header.charCodeAt(i);

    if (extensionName === undefined) {
      if (end === -1 && tokenChars[code] === 1) {
        if (start === -1) start = i;
      } else if (
        i !== 0 &&
        (code === 0x20 /* ' ' */ || code === 0x09) /* '\t' */
      ) {
        if (end === -1 && start !== -1) end = i;
      } else if (code === 0x3b /* ';' */ || code === 0x2c /* ',' */) {
        if (start === -1) {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }

        if (end === -1) end = i;
        const name = header.slice(start, end);
        if (code === 0x2c) {
          push(offers, name, params);
          params = Object.create(null);
        } else {
          extensionName = name;
        }

        start = end = -1;
      } else {
        throw new SyntaxError(`Unexpected character at index ${i}`);
      }
    } else if (paramName === undefined) {
      if (end === -1 && tokenChars[code] === 1) {
        if (start === -1) start = i;
      } else if (code === 0x20 || code === 0x09) {
        if (end === -1 && start !== -1) end = i;
      } else if (code === 0x3b || code === 0x2c) {
        if (start === -1) {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }

        if (end === -1) end = i;
        push(params, header.slice(start, end), true);
        if (code === 0x2c) {
          push(offers, extensionName, params);
          params = Object.create(null);
          extensionName = undefined;
        }

        start = end = -1;
      } else if (code === 0x3d /* '=' */ && start !== -1 && end === -1) {
        paramName = header.slice(start, i);
        start = end = -1;
      } else {
        throw new SyntaxError(`Unexpected character at index ${i}`);
      }
    } else {
      //
      // The value of a quoted-string after unescaping must conform to the
      // token ABNF, so only token characters are valid.
      // Ref: https://tools.ietf.org/html/rfc6455#section-9.1
      //
      if (isEscaping) {
        if (tokenChars[code] !== 1) {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }
        if (start === -1) start = i;
        else if (!mustUnescape) mustUnescape = true;
        isEscaping = false;
      } else if (inQuotes) {
        if (tokenChars[code] === 1) {
          if (start === -1) start = i;
        } else if (code === 0x22 /* '"' */ && start !== -1) {
          inQuotes = false;
          end = i;
        } else if (code === 0x5c /* '\' */) {
          isEscaping = true;
        } else {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }
      } else if (code === 0x22 && header.charCodeAt(i - 1) === 0x3d) {
        inQuotes = true;
      } else if (end === -1 && tokenChars[code] === 1) {
        if (start === -1) start = i;
      } else if (start !== -1 && (code === 0x20 || code === 0x09)) {
        if (end === -1) end = i;
      } else if (code === 0x3b || code === 0x2c) {
        if (start === -1) {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }

        if (end === -1) end = i;
        let value = header.slice(start, end);
        if (mustUnescape) {
          value = value.replace(/\\/g, '');
          mustUnescape = false;
        }
        push(params, paramName, value);
        if (code === 0x2c) {
          push(offers, extensionName, params);
          params = Object.create(null);
          extensionName = undefined;
        }

        paramName = undefined;
        start = end = -1;
      } else {
        throw new SyntaxError(`Unexpected character at index ${i}`);
      }
    }
  }

  if (start === -1 || inQuotes || code === 0x20 || code === 0x09) {
    throw new SyntaxError('Unexpected end of input');
  }

  if (end === -1) end = i;
  const token = header.slice(start, end);
  if (extensionName === undefined) {
    push(offers, token, params);
  } else {
    if (paramName === undefined) {
      push(params, token, true);
    } else if (mustUnescape) {
      push(params, paramName, token.replace(/\\/g, ''));
    } else {
      push(params, paramName, token);
    }
    push(offers, extensionName, params);
  }

  return offers;
}

/**
 * Builds the `Sec-WebSocket-Extensions` header field value.
 *
 * @param {Object} extensions The map of extensions and parameters to format
 * @return {String} A string representing the given object
 * @public
 */
function format(extensions) {
  return Object.keys(extensions)
    .map((extension) => {
      let configurations = extensions[extension];
      if (!Array.isArray(configurations)) configurations = [configurations];
      return configurations
        .map((params) => {
          return [extension]
            .concat(
              Object.keys(params).map((k) => {
                let values = params[k];
                if (!Array.isArray(values)) values = [values];
                return values
                  .map((v) => (v === true ? k : `${k}=${v}`))
                  .join('; ');
              })
            )
            .join('; ');
        })
        .join(', ');
    })
    .join(', ');
}

module.exports = { format, parse };

},
"./permessage-deflate": function (module, exports, require) {
'use strict';

const zlib = require('zlib');

const bufferUtil = require('./buffer-util');
const Limiter = require('./limiter');
const { kStatusCode } = require('./constants');

const FastBuffer = Buffer[Symbol.species];
const TRAILER = Buffer.from([0x00, 0x00, 0xff, 0xff]);
const kPerMessageDeflate = Symbol('permessage-deflate');
const kTotalLength = Symbol('total-length');
const kCallback = Symbol('callback');
const kBuffers = Symbol('buffers');
const kError = Symbol('error');
const windowBitsRegex = /^(?:[89]|1[0-5])$/;

//
// We limit zlib concurrency, which prevents severe memory fragmentation
// as documented in https://github.com/nodejs/node/issues/8871#issuecomment-250915913
// and https://github.com/websockets/ws/issues/1202
//
// Intentionally global; it's the global thread pool that's an issue.
//
let zlibLimiter;

/**
 * permessage-deflate implementation.
 */
class PerMessageDeflate {
  /**
   * Creates a PerMessageDeflate instance.
   *
   * @param {Object} [options] Configuration options
   * @param {(Boolean|Number)} [options.clientMaxWindowBits] Advertise support
   *     for, or request, a custom client window size
   * @param {Boolean} [options.clientNoContextTakeover=false] Advertise/
   *     acknowledge disabling of client context takeover
   * @param {Number} [options.concurrencyLimit=10] The number of concurrent
   *     calls to zlib
   * @param {Boolean} [options.isServer=false] Create the instance in either
   *     server or client mode
   * @param {Number} [options.maxPayload=0] The maximum allowed message length
   * @param {(Boolean|Number)} [options.serverMaxWindowBits] Request/confirm the
   *     use of a custom server window size
   * @param {Boolean} [options.serverNoContextTakeover=false] Request/accept
   *     disabling of server context takeover
   * @param {Number} [options.threshold=1024] Size (in bytes) below which
   *     messages should not be compressed if context takeover is disabled
   * @param {Object} [options.zlibDeflateOptions] Options to pass to zlib on
   *     deflate
   * @param {Object} [options.zlibInflateOptions] Options to pass to zlib on
   *     inflate
   */
  constructor(options) {
    this._options = options || {};
    this._threshold =
      this._options.threshold !== undefined ? this._options.threshold : 1024;
    this._maxPayload = this._options.maxPayload | 0;
    this._isServer = !!this._options.isServer;
    this._deflate = null;
    this._inflate = null;

    this.params = null;

    if (!zlibLimiter) {
      const concurrency =
        this._options.concurrencyLimit !== undefined
          ? this._options.concurrencyLimit
          : 10;
      zlibLimiter = new Limiter(concurrency);
    }
  }

  /**
   * @type {String}
   */
  static get extensionName() {
    return 'permessage-deflate';
  }

  /**
   * Create an extension negotiation offer.
   *
   * @return {Object} Extension parameters
   * @public
   */
  offer() {
    const params = {};

    if (this._options.serverNoContextTakeover) {
      params.server_no_context_takeover = true;
    }
    if (this._options.clientNoContextTakeover) {
      params.client_no_context_takeover = true;
    }
    if (this._options.serverMaxWindowBits) {
      params.server_max_window_bits = this._options.serverMaxWindowBits;
    }
    if (this._options.clientMaxWindowBits) {
      params.client_max_window_bits = this._options.clientMaxWindowBits;
    } else if (this._options.clientMaxWindowBits == null) {
      params.client_max_window_bits = true;
    }

    return params;
  }

  /**
   * Accept an extension negotiation offer/response.
   *
   * @param {Array} configurations The extension negotiation offers/response
   * @return {Object} Accepted configuration
   * @public
   */
  accept(configurations) {
    configurations = this.normalizeParams(configurations);

    this.params = this._isServer
      ? this.acceptAsServer(configurations)
      : this.acceptAsClient(configurations);

    return this.params;
  }

  /**
   * Releases all resources used by the extension.
   *
   * @public
   */
  cleanup() {
    if (this._inflate) {
      this._inflate.close();
      this._inflate = null;
    }

    if (this._deflate) {
      const callback = this._deflate[kCallback];

      this._deflate.close();
      this._deflate = null;

      if (callback) {
        callback(
          new Error(
            'The deflate stream was closed while data was being processed'
          )
        );
      }
    }
  }

  /**
   *  Accept an extension negotiation offer.
   *
   * @param {Array} offers The extension negotiation offers
   * @return {Object} Accepted configuration
   * @private
   */
  acceptAsServer(offers) {
    const opts = this._options;
    const accepted = offers.find((params) => {
      if (
        (opts.serverNoContextTakeover === false &&
          params.server_no_context_takeover) ||
        (params.server_max_window_bits &&
          (opts.serverMaxWindowBits === false ||
            (typeof opts.serverMaxWindowBits === 'number' &&
              opts.serverMaxWindowBits > params.server_max_window_bits))) ||
        (typeof opts.clientMaxWindowBits === 'number' &&
          (typeof params.client_max_window_bits === 'number'
            ? opts.clientMaxWindowBits > params.client_max_window_bits
            : !params.client_max_window_bits))
      ) {
        return false;
      }

      return true;
    });

    if (!accepted) {
      throw new Error('None of the extension offers can be accepted');
    }

    if (opts.serverNoContextTakeover) {
      accepted.server_no_context_takeover = true;
    }
    if (opts.clientNoContextTakeover) {
      accepted.client_no_context_takeover = true;
    }
    if (typeof opts.serverMaxWindowBits === 'number') {
      accepted.server_max_window_bits = opts.serverMaxWindowBits;
    }
    if (typeof opts.clientMaxWindowBits === 'number') {
      accepted.client_max_window_bits = opts.clientMaxWindowBits;
    } else if (
      accepted.client_max_window_bits === true ||
      opts.clientMaxWindowBits === false
    ) {
      delete accepted.client_max_window_bits;
    }

    return accepted;
  }

  /**
   * Accept the extension negotiation response.
   *
   * @param {Array} response The extension negotiation response
   * @return {Object} Accepted configuration
   * @private
   */
  acceptAsClient(response) {
    const params = response[0];

    if (
      this._options.clientNoContextTakeover === false &&
      params.client_no_context_takeover
    ) {
      throw new Error('Unexpected parameter "client_no_context_takeover"');
    }

    if (!params.client_max_window_bits) {
      if (typeof this._options.clientMaxWindowBits === 'number') {
        params.client_max_window_bits = this._options.clientMaxWindowBits;
      }
    } else if (
      this._options.clientMaxWindowBits === false ||
      (typeof this._options.clientMaxWindowBits === 'number' &&
        params.client_max_window_bits > this._options.clientMaxWindowBits)
    ) {
      throw new Error(
        'Unexpected or invalid parameter "client_max_window_bits"'
      );
    }

    return params;
  }

  /**
   * Normalize parameters.
   *
   * @param {Array} configurations The extension negotiation offers/response
   * @return {Array} The offers/response with normalized parameters
   * @private
   */
  normalizeParams(configurations) {
    configurations.forEach((params) => {
      Object.keys(params).forEach((key) => {
        let value = params[key];

        if (value.length > 1) {
          throw new Error(`Parameter "${key}" must have only a single value`);
        }

        value = value[0];

        if (key === 'client_max_window_bits') {
          if (value !== true) {
            if (!windowBitsRegex.test(value)) {
              throw new TypeError(
                `Invalid value for parameter "${key}": ${value}`
              );
            }
            value = +value;
          } else if (!this._isServer) {
            throw new TypeError(
              `Invalid value for parameter "${key}": ${value}`
            );
          }
        } else if (key === 'server_max_window_bits') {
          if (!windowBitsRegex.test(value)) {
            throw new TypeError(
              `Invalid value for parameter "${key}": ${value}`
            );
          }
          value = +value;
        } else if (
          key === 'client_no_context_takeover' ||
          key === 'server_no_context_takeover'
        ) {
          if (value !== true) {
            throw new TypeError(
              `Invalid value for parameter "${key}": ${value}`
            );
          }
        } else {
          throw new Error(`Unknown parameter "${key}"`);
        }

        params[key] = value;
      });
    });

    return configurations;
  }

  /**
   * Decompress data. Concurrency limited.
   *
   * @param {Buffer} data Compressed data
   * @param {Boolean} fin Specifies whether or not this is the last fragment
   * @param {Function} callback Callback
   * @public
   */
  decompress(data, fin, callback) {
    zlibLimiter.add((done) => {
      this._decompress(data, fin, (err, result) => {
        done();
        callback(err, result);
      });
    });
  }

  /**
   * Compress data. Concurrency limited.
   *
   * @param {(Buffer|String)} data Data to compress
   * @param {Boolean} fin Specifies whether or not this is the last fragment
   * @param {Function} callback Callback
   * @public
   */
  compress(data, fin, callback) {
    zlibLimiter.add((done) => {
      this._compress(data, fin, (err, result) => {
        done();
        callback(err, result);
      });
    });
  }

  /**
   * Decompress data.
   *
   * @param {Buffer} data Compressed data
   * @param {Boolean} fin Specifies whether or not this is the last fragment
   * @param {Function} callback Callback
   * @private
   */
  _decompress(data, fin, callback) {
    const endpoint = this._isServer ? 'client' : 'server';

    if (!this._inflate) {
      const key = `${endpoint}_max_window_bits`;
      const windowBits =
        typeof this.params[key] !== 'number'
          ? zlib.Z_DEFAULT_WINDOWBITS
          : this.params[key];

      this._inflate = zlib.createInflateRaw({
        ...this._options.zlibInflateOptions,
        windowBits
      });
      this._inflate[kPerMessageDeflate] = this;
      this._inflate[kTotalLength] = 0;
      this._inflate[kBuffers] = [];
      this._inflate.on('error', inflateOnError);
      this._inflate.on('data', inflateOnData);
    }

    this._inflate[kCallback] = callback;

    this._inflate.write(data);
    if (fin) this._inflate.write(TRAILER);

    this._inflate.flush(() => {
      const err = this._inflate[kError];

      if (err) {
        this._inflate.close();
        this._inflate = null;
        callback(err);
        return;
      }

      const data = bufferUtil.concat(
        this._inflate[kBuffers],
        this._inflate[kTotalLength]
      );

      if (this._inflate._readableState.endEmitted) {
        this._inflate.close();
        this._inflate = null;
      } else {
        this._inflate[kTotalLength] = 0;
        this._inflate[kBuffers] = [];

        if (fin && this.params[`${endpoint}_no_context_takeover`]) {
          this._inflate.reset();
        }
      }

      callback(null, data);
    });
  }

  /**
   * Compress data.
   *
   * @param {(Buffer|String)} data Data to compress
   * @param {Boolean} fin Specifies whether or not this is the last fragment
   * @param {Function} callback Callback
   * @private
   */
  _compress(data, fin, callback) {
    const endpoint = this._isServer ? 'server' : 'client';

    if (!this._deflate) {
      const key = `${endpoint}_max_window_bits`;
      const windowBits =
        typeof this.params[key] !== 'number'
          ? zlib.Z_DEFAULT_WINDOWBITS
          : this.params[key];

      this._deflate = zlib.createDeflateRaw({
        ...this._options.zlibDeflateOptions,
        windowBits
      });

      this._deflate[kTotalLength] = 0;
      this._deflate[kBuffers] = [];

      this._deflate.on('data', deflateOnData);
    }

    this._deflate[kCallback] = callback;

    this._deflate.write(data);
    this._deflate.flush(zlib.Z_SYNC_FLUSH, () => {
      if (!this._deflate) {
        //
        // The deflate stream was closed while data was being processed.
        //
        return;
      }

      let data = bufferUtil.concat(
        this._deflate[kBuffers],
        this._deflate[kTotalLength]
      );

      if (fin) {
        data = new FastBuffer(data.buffer, data.byteOffset, data.length - 4);
      }

      //
      // Ensure that the callback will not be called again in
      // `PerMessageDeflate#cleanup()`.
      //
      this._deflate[kCallback] = null;

      this._deflate[kTotalLength] = 0;
      this._deflate[kBuffers] = [];

      if (fin && this.params[`${endpoint}_no_context_takeover`]) {
        this._deflate.reset();
      }

      callback(null, data);
    });
  }
}

module.exports = PerMessageDeflate;

/**
 * The listener of the `zlib.DeflateRaw` stream `'data'` event.
 *
 * @param {Buffer} chunk A chunk of data
 * @private
 */
function deflateOnData(chunk) {
  this[kBuffers].push(chunk);
  this[kTotalLength] += chunk.length;
}

/**
 * The listener of the `zlib.InflateRaw` stream `'data'` event.
 *
 * @param {Buffer} chunk A chunk of data
 * @private
 */
function inflateOnData(chunk) {
  this[kTotalLength] += chunk.length;

  if (
    this[kPerMessageDeflate]._maxPayload < 1 ||
    this[kTotalLength] <= this[kPerMessageDeflate]._maxPayload
  ) {
    this[kBuffers].push(chunk);
    return;
  }

  this[kError] = new RangeError('Max payload size exceeded');
  this[kError].code = 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH';
  this[kError][kStatusCode] = 1009;
  this.removeListener('data', inflateOnData);

  //
  // The choice to employ `zlib.reset()` over `zlib.close()` is dictated by the
  // fact that in Node.js versions prior to 13.10.0, the callback for
  // `zlib.flush()` is not called if `zlib.close()` is used. Utilizing
  // `zlib.reset()` ensures that either the callback is invoked or an error is
  // emitted.
  //
  this.reset();
}

/**
 * The listener of the `zlib.InflateRaw` stream `'error'` event.
 *
 * @param {Error} err The emitted error
 * @private
 */
function inflateOnError(err) {
  //
  // There is no need to call `Zlib#close()` as the handle is automatically
  // closed when an error is emitted.
  //
  this[kPerMessageDeflate]._inflate = null;

  if (this[kError]) {
    this[kCallback](this[kError]);
    return;
  }

  err[kStatusCode] = 1007;
  this[kCallback](err);
}

},
"./subprotocol": function (module, exports, require) {
'use strict';

const { tokenChars } = require('./validation');

/**
 * Parses the `Sec-WebSocket-Protocol` header into a set of subprotocol names.
 *
 * @param {String} header The field value of the header
 * @return {Set} The subprotocol names
 * @public
 */
function parse(header) {
  const protocols = new Set();
  let start = -1;
  let end = -1;
  let i = 0;

  for (i; i < header.length; i++) {
    const code = header.charCodeAt(i);

    if (end === -1 && tokenChars[code] === 1) {
      if (start === -1) start = i;
    } else if (
      i !== 0 &&
      (code === 0x20 /* ' ' */ || code === 0x09) /* '\t' */
    ) {
      if (end === -1 && start !== -1) end = i;
    } else if (code === 0x2c /* ',' */) {
      if (start === -1) {
        throw new SyntaxError(`Unexpected character at index ${i}`);
      }

      if (end === -1) end = i;

      const protocol = header.slice(start, end);

      if (protocols.has(protocol)) {
        throw new SyntaxError(`The "${protocol}" subprotocol is duplicated`);
      }

      protocols.add(protocol);
      start = end = -1;
    } else {
      throw new SyntaxError(`Unexpected character at index ${i}`);
    }
  }

  if (start === -1 || end !== -1) {
    throw new SyntaxError('Unexpected end of input');
  }

  const protocol = header.slice(start, i);

  if (protocols.has(protocol)) {
    throw new SyntaxError(`The "${protocol}" subprotocol is duplicated`);
  }

  protocols.add(protocol);
  return protocols;
}

module.exports = { parse };

},
"./websocket": function (module, exports, require) {
/* eslint no-unused-vars: ["error", { "varsIgnorePattern": "^Duplex|Readable$", "caughtErrors": "none" }] */

'use strict';

const EventEmitter = require('events');
const https = require('https');
const http = require('http');
const net = require('net');
const querystring = require('querystring');
const tls = require('tls');
const { randomBytes, createHash } = require('crypto');
const { Duplex, Readable } = require('stream');
const { URL } = require('url');

const PerMessageDeflate = require('./permessage-deflate');
const Receiver = require('./receiver');
const Sender = require('./sender');
const { isBlob } = require('./validation');

const {
  BINARY_TYPES,
  CLOSE_TIMEOUT,
  EMPTY_BUFFER,
  GUID,
  kForOnEventAttribute,
  kListener,
  kStatusCode,
  kWebSocket,
  NOOP
} = require('./constants');
const {
  EventTarget: { addEventListener, removeEventListener }
} = require('./event-target');
const { format, parse } = require('./extension');
const { toBuffer } = require('./buffer-util');

const kAborted = Symbol('kAborted');
const protocolVersions = [8, 13];
const readyStates = ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'];
const subprotocolRegex = /^[!#$%&'*+\-.0-9A-Z^_`|a-z~]+$/;

/**
 * Class representing a WebSocket.
 *
 * @extends EventEmitter
 */
class WebSocket extends EventEmitter {
  /**
   * Create a new `WebSocket`.
   *
   * @param {(String|URL)} address The URL to which to connect
   * @param {(String|String[])} [protocols] The subprotocols
   * @param {Object} [options] Connection options
   */
  constructor(address, protocols, options) {
    super();

    this._binaryType = BINARY_TYPES[0];
    this._closeCode = 1006;
    this._closeFrameReceived = false;
    this._closeFrameSent = false;
    this._closeMessage = EMPTY_BUFFER;
    this._closeTimer = null;
    this._errorEmitted = false;
    this._extensions = {};
    this._paused = false;
    this._protocol = '';
    this._readyState = WebSocket.CONNECTING;
    this._receiver = null;
    this._sender = null;
    this._socket = null;

    if (address !== null) {
      this._bufferedAmount = 0;
      this._isServer = false;
      this._redirects = 0;

      if (protocols === undefined) {
        if (!options || options.protocols === undefined) {
          protocols = [];
        } else if (Array.isArray(options.protocols)) {
          protocols = options.protocols;
        } else {
          protocols = [options.protocols];
        }
      } else if (!Array.isArray(protocols)) {
        if (typeof protocols === 'object' && protocols !== null) {
          options = protocols;

          if (options.protocols === undefined) {
            protocols = [];
          } else if (Array.isArray(options.protocols)) {
            protocols = options.protocols;
          } else {
            protocols = [options.protocols];
          }
        } else {
          protocols = [protocols];
        }
      }

      options = initAsClient(this, address, protocols, options);
    } else {
      this._isServer = true;
    }

    if (options.autoPong) {
      this._autoPong = true;
      this._autoPongComplete = () => autoPongComplete(this);
      this._pendingAutoPongs = 0;
      this._maxPendingAutoPongs = options.maxPendingAutoPongs | 0;
    }

    this._closeTimeout = options.closeTimeout;
  }

  /**
   * For historical reasons, the custom "nodebuffer" type is used by the default
   * instead of "blob".
   *
   * @type {String}
   */
  get binaryType() {
    return this._binaryType;
  }

  set binaryType(type) {
    if (!BINARY_TYPES.includes(type)) return;

    this._binaryType = type;

    //
    // Allow to change `binaryType` on the fly.
    //
    if (this._receiver) this._receiver._binaryType = type;
  }

  /**
   * @type {Number}
   */
  get bufferedAmount() {
    if (!this._socket) return this._bufferedAmount;

    return this._socket._writableState.length + this._sender._bufferedBytes;
  }

  /**
   * @type {String}
   */
  get extensions() {
    return Object.keys(this._extensions).join();
  }

  /**
   * @type {Boolean}
   */
  get isPaused() {
    return this._paused;
  }

  /**
   * @type {Function}
   */
  /* istanbul ignore next */
  get onclose() {
    return null;
  }

  /**
   * @type {Function}
   */
  /* istanbul ignore next */
  get onerror() {
    return null;
  }

  /**
   * @type {Function}
   */
  /* istanbul ignore next */
  get onopen() {
    return null;
  }

  /**
   * @type {Function}
   */
  /* istanbul ignore next */
  get onmessage() {
    return null;
  }

  /**
   * @type {String}
   */
  get protocol() {
    return this._protocol;
  }

  /**
   * @type {Number}
   */
  get readyState() {
    return this._readyState;
  }

  /**
   * @type {String}
   */
  get url() {
    return this._url;
  }

  /**
   * Set up the socket and the internal resources.
   *
   * @param {Duplex} socket The network socket between the server and client
   * @param {Buffer} head The first packet of the upgraded stream
   * @param {Object} options Options object
   * @param {Boolean} [options.allowSynchronousEvents=false] Specifies whether
   *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
   *     multiple times in the same tick
   * @param {Function} [options.generateMask] The function used to generate the
   *     masking key
   * @param {Number} [options.maxBufferedChunks=0] The maximum number of
   *     buffered data chunks
   * @param {Number} [options.maxFragments=0] The maximum number of message
   *     fragments
   * @param {Number} [options.maxPayload=0] The maximum allowed message size
   * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
   *     not to skip UTF-8 validation for text and close messages
   * @private
   */
  setSocket(socket, head, options) {
    const receiver = new Receiver({
      allowSynchronousEvents: options.allowSynchronousEvents,
      binaryType: this.binaryType,
      extensions: this._extensions,
      isServer: this._isServer,
      maxBufferedChunks: options.maxBufferedChunks,
      maxFragments: options.maxFragments,
      maxPayload: options.maxPayload,
      skipUTF8Validation: options.skipUTF8Validation
    });

    const sender = new Sender(socket, this._extensions, options.generateMask);

    this._receiver = receiver;
    this._sender = sender;
    this._socket = socket;

    receiver[kWebSocket] = this;
    sender[kWebSocket] = this;
    socket[kWebSocket] = this;

    receiver.on('conclude', receiverOnConclude);
    receiver.on('drain', receiverOnDrain);
    receiver.on('error', receiverOnError);
    receiver.on('message', receiverOnMessage);
    receiver.on('ping', receiverOnPing);
    receiver.on('pong', receiverOnPong);

    sender.onerror = senderOnError;

    //
    // These methods may not be available if `socket` is just a `Duplex`.
    //
    if (socket.setTimeout) socket.setTimeout(0);
    if (socket.setNoDelay) socket.setNoDelay();

    if (head.length > 0) socket.unshift(head);

    socket.on('close', socketOnClose);
    socket.on('data', socketOnData);
    socket.on('end', socketOnEnd);
    socket.on('error', socketOnError);

    this._readyState = WebSocket.OPEN;
    this.emit('open');
  }

  /**
   * Emit the `'close'` event.
   *
   * @private
   */
  emitClose() {
    if (!this._socket) {
      this._readyState = WebSocket.CLOSED;
      this.emit('close', this._closeCode, this._closeMessage);
      return;
    }

    if (this._extensions[PerMessageDeflate.extensionName]) {
      this._extensions[PerMessageDeflate.extensionName].cleanup();
    }

    this._receiver.removeAllListeners();
    this._readyState = WebSocket.CLOSED;
    this.emit('close', this._closeCode, this._closeMessage);
  }

  /**
   * Start a closing handshake.
   *
   *          +----------+   +-----------+   +----------+
   *     - - -|ws.close()|-->|close frame|-->|ws.close()|- - -
   *    |     +----------+   +-----------+   +----------+     |
   *          +----------+   +-----------+         |
   * CLOSING  |ws.close()|<--|close frame|<--+-----+       CLOSING
   *          +----------+   +-----------+   |
   *    |           |                        |   +---+        |
   *                +------------------------+-->|fin| - - - -
   *    |         +---+                      |   +---+
   *     - - - - -|fin|<---------------------+
   *              +---+
   *
   * @param {Number} [code] Status code explaining why the connection is closing
   * @param {(String|Buffer)} [data] The reason why the connection is
   *     closing
   * @public
   */
  close(code, data) {
    if (this.readyState === WebSocket.CLOSED) return;
    if (this.readyState === WebSocket.CONNECTING) {
      const msg = 'WebSocket was closed before the connection was established';
      abortHandshake(this, this._req, msg);
      return;
    }

    if (this.readyState === WebSocket.CLOSING) {
      if (
        this._closeFrameSent &&
        (this._closeFrameReceived || this._receiver._writableState.errorEmitted)
      ) {
        this._socket.end();
      }

      return;
    }

    this._sender.close(code, data, !this._isServer, (err) => {
      //
      // This error is handled by the `'error'` listener on the socket. We only
      // want to know if the close frame has been sent here.
      //
      if (err) return;

      this._closeFrameSent = true;

      if (
        this._closeFrameReceived ||
        this._receiver._writableState.errorEmitted
      ) {
        this._socket.end();
      }
    });

    this._readyState = WebSocket.CLOSING;
    setCloseTimer(this);
  }

  /**
   * Pause the socket.
   *
   * @public
   */
  pause() {
    if (
      this.readyState === WebSocket.CONNECTING ||
      this.readyState === WebSocket.CLOSED
    ) {
      return;
    }

    this._paused = true;
    this._socket.pause();
  }

  /**
   * Send a ping.
   *
   * @param {*} [data] The data to send
   * @param {Boolean} [mask] Indicates whether or not to mask `data`
   * @param {Function} [cb] Callback which is executed when the ping is sent
   * @public
   */
  ping(data, mask, cb) {
    if (this.readyState === WebSocket.CONNECTING) {
      throw new Error('WebSocket is not open: readyState 0 (CONNECTING)');
    }

    if (typeof data === 'function') {
      cb = data;
      data = mask = undefined;
    } else if (typeof mask === 'function') {
      cb = mask;
      mask = undefined;
    }

    if (typeof data === 'number') data = data.toString();

    if (this.readyState !== WebSocket.OPEN) {
      sendAfterClose(this, data, cb);
      return;
    }

    if (mask === undefined) mask = !this._isServer;
    this._sender.ping(data || EMPTY_BUFFER, mask, cb);
  }

  /**
   * Send a pong.
   *
   * @param {*} [data] The data to send
   * @param {Boolean} [mask] Indicates whether or not to mask `data`
   * @param {Function} [cb] Callback which is executed when the pong is sent
   * @public
   */
  pong(data, mask, cb) {
    if (this.readyState === WebSocket.CONNECTING) {
      throw new Error('WebSocket is not open: readyState 0 (CONNECTING)');
    }

    if (typeof data === 'function') {
      cb = data;
      data = mask = undefined;
    } else if (typeof mask === 'function') {
      cb = mask;
      mask = undefined;
    }

    if (typeof data === 'number') data = data.toString();

    if (this.readyState !== WebSocket.OPEN) {
      sendAfterClose(this, data, cb);
      return;
    }

    if (mask === undefined) mask = !this._isServer;
    this._sender.pong(data || EMPTY_BUFFER, mask, cb);
  }

  /**
   * Resume the socket.
   *
   * @public
   */
  resume() {
    if (
      this.readyState === WebSocket.CONNECTING ||
      this.readyState === WebSocket.CLOSED
    ) {
      return;
    }

    this._paused = false;
    if (!this._receiver._writableState.needDrain) this._socket.resume();
  }

  /**
   * Send a data message.
   *
   * @param {*} data The message to send
   * @param {Object} [options] Options object
   * @param {Boolean} [options.binary] Specifies whether `data` is binary or
   *     text
   * @param {Boolean} [options.compress] Specifies whether or not to compress
   *     `data`
   * @param {Boolean} [options.fin=true] Specifies whether the fragment is the
   *     last one
   * @param {Boolean} [options.mask] Specifies whether or not to mask `data`
   * @param {Function} [cb] Callback which is executed when data is written out
   * @public
   */
  send(data, options, cb) {
    if (this.readyState === WebSocket.CONNECTING) {
      throw new Error('WebSocket is not open: readyState 0 (CONNECTING)');
    }

    if (typeof options === 'function') {
      cb = options;
      options = {};
    }

    if (typeof data === 'number') data = data.toString();

    if (this.readyState !== WebSocket.OPEN) {
      sendAfterClose(this, data, cb);
      return;
    }

    const opts = {
      binary: typeof data !== 'string',
      mask: !this._isServer,
      compress: true,
      fin: true,
      ...options
    };

    if (!this._extensions[PerMessageDeflate.extensionName]) {
      opts.compress = false;
    }

    this._sender.send(data || EMPTY_BUFFER, opts, cb);
  }

  /**
   * Forcibly close the connection.
   *
   * @public
   */
  terminate() {
    if (this.readyState === WebSocket.CLOSED) return;
    if (this.readyState === WebSocket.CONNECTING) {
      const msg = 'WebSocket was closed before the connection was established';
      abortHandshake(this, this._req, msg);
      return;
    }

    if (this._socket) {
      this._readyState = WebSocket.CLOSING;
      this._socket.destroy();
    }
  }
}

/**
 * @constant {Number} CONNECTING
 * @memberof WebSocket
 */
Object.defineProperty(WebSocket, 'CONNECTING', {
  enumerable: true,
  value: readyStates.indexOf('CONNECTING')
});

/**
 * @constant {Number} CONNECTING
 * @memberof WebSocket.prototype
 */
Object.defineProperty(WebSocket.prototype, 'CONNECTING', {
  enumerable: true,
  value: readyStates.indexOf('CONNECTING')
});

/**
 * @constant {Number} OPEN
 * @memberof WebSocket
 */
Object.defineProperty(WebSocket, 'OPEN', {
  enumerable: true,
  value: readyStates.indexOf('OPEN')
});

/**
 * @constant {Number} OPEN
 * @memberof WebSocket.prototype
 */
Object.defineProperty(WebSocket.prototype, 'OPEN', {
  enumerable: true,
  value: readyStates.indexOf('OPEN')
});

/**
 * @constant {Number} CLOSING
 * @memberof WebSocket
 */
Object.defineProperty(WebSocket, 'CLOSING', {
  enumerable: true,
  value: readyStates.indexOf('CLOSING')
});

/**
 * @constant {Number} CLOSING
 * @memberof WebSocket.prototype
 */
Object.defineProperty(WebSocket.prototype, 'CLOSING', {
  enumerable: true,
  value: readyStates.indexOf('CLOSING')
});

/**
 * @constant {Number} CLOSED
 * @memberof WebSocket
 */
Object.defineProperty(WebSocket, 'CLOSED', {
  enumerable: true,
  value: readyStates.indexOf('CLOSED')
});

/**
 * @constant {Number} CLOSED
 * @memberof WebSocket.prototype
 */
Object.defineProperty(WebSocket.prototype, 'CLOSED', {
  enumerable: true,
  value: readyStates.indexOf('CLOSED')
});

[
  'binaryType',
  'bufferedAmount',
  'extensions',
  'isPaused',
  'protocol',
  'readyState',
  'url'
].forEach((property) => {
  Object.defineProperty(WebSocket.prototype, property, { enumerable: true });
});

//
// Add the `onopen`, `onerror`, `onclose`, and `onmessage` attributes.
// See https://html.spec.whatwg.org/multipage/comms.html#the-websocket-interface
//
['open', 'error', 'close', 'message'].forEach((method) => {
  Object.defineProperty(WebSocket.prototype, `on${method}`, {
    enumerable: true,
    get() {
      for (const listener of this.listeners(method)) {
        if (listener[kForOnEventAttribute]) return listener[kListener];
      }

      return null;
    },
    set(handler) {
      for (const listener of this.listeners(method)) {
        if (listener[kForOnEventAttribute]) {
          this.removeListener(method, listener);
          break;
        }
      }

      if (typeof handler !== 'function') return;

      this.addEventListener(method, handler, {
        [kForOnEventAttribute]: true
      });
    }
  });
});

WebSocket.prototype.addEventListener = addEventListener;
WebSocket.prototype.removeEventListener = removeEventListener;

module.exports = WebSocket;

/**
 * Initialize a WebSocket client.
 *
 * @param {WebSocket} websocket The client to initialize
 * @param {(String|URL)} address The URL to which to connect
 * @param {Array} protocols The subprotocols
 * @param {Object} [options] Connection options
 * @param {Boolean} [options.allowSynchronousEvents=true] Specifies whether any
 *     of the `'message'`, `'ping'`, and `'pong'` events can be emitted multiple
 *     times in the same tick
 * @param {Boolean} [options.autoPong=true] Specifies whether or not to
 *     automatically send a pong in response to a ping
 * @param {Number} [options.closeTimeout=30000] Duration in milliseconds to wait
 *     for the closing handshake to finish after `websocket.close()` is called
 * @param {Function} [options.finishRequest] A function which can be used to
 *     customize the headers of each http request before it is sent
 * @param {Boolean} [options.followRedirects=false] Whether or not to follow
 *     redirects
 * @param {Function} [options.generateMask] The function used to generate the
 *     masking key
 * @param {Number} [options.handshakeTimeout] Timeout in milliseconds for the
 *     handshake request
 * @param {Number} [options.maxBufferedChunks=262144] The maximum number of
 *     buffered data chunks
 * @param {Number} [options.maxFragments=16384] The maximum number of message
 *     fragments
 * @param {Number} [options.maxPayload=104857600] The maximum allowed message
 *     size
 * @param {Number} [options.maxPendingAutoPongs=60] The maximum number of
 *     pending automatic pongs
 * @param {Number} [options.maxRedirects=10] The maximum number of redirects
 *     allowed
 * @param {String} [options.origin] Value of the `Origin` or
 *     `Sec-WebSocket-Origin` header
 * @param {(Boolean|Object)} [options.perMessageDeflate=true] Enable/disable
 *     permessage-deflate
 * @param {Number} [options.protocolVersion=13] Value of the
 *     `Sec-WebSocket-Version` header
 * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
 *     not to skip UTF-8 validation for text and close messages
 * @return {Object} The resolved options object used for initialization
 * @private
 */
function initAsClient(websocket, address, protocols, options) {
  const opts = {
    allowSynchronousEvents: true,
    autoPong: true,
    closeTimeout: CLOSE_TIMEOUT,
    protocolVersion: protocolVersions[1],
    maxBufferedChunks: 256 * 1024,
    maxFragments: 16 * 1024,
    maxPayload: 100 * 1024 * 1024,
    maxPendingAutoPongs: 60,
    skipUTF8Validation: false,
    perMessageDeflate: true,
    followRedirects: false,
    maxRedirects: 10,
    ...options,
    socketPath: undefined,
    hostname: undefined,
    protocol: undefined,
    protocols: undefined,
    timeout: undefined,
    method: 'GET',
    host: undefined,
    path: undefined,
    port: undefined
  };

  if (!protocolVersions.includes(opts.protocolVersion)) {
    throw new RangeError(
      `Unsupported protocol version: ${opts.protocolVersion} ` +
        `(supported versions: ${protocolVersions.join(', ')})`
    );
  }

  let parsedUrl;

  if (address instanceof URL) {
    parsedUrl = address;
  } else {
    try {
      parsedUrl = new URL(address);
    } catch {
      throw new SyntaxError(`Invalid URL: ${address}`);
    }
  }

  if (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') {
    parsedUrl = new URL(parsedUrl);
    parsedUrl.protocol = parsedUrl.protocol === 'http:' ? 'ws:' : 'wss:';
  }

  websocket._url = parsedUrl.href;

  const isSecure = parsedUrl.protocol === 'wss:';
  const isIpcUrl = parsedUrl.protocol === 'ws+unix:';
  let invalidUrlMessage;

  if (parsedUrl.protocol !== 'ws:' && !isSecure && !isIpcUrl) {
    invalidUrlMessage =
      'The URL\'s protocol must be one of "ws:", "wss:", ' +
      '"http:", "https:", or "ws+unix:"';
  } else if (isIpcUrl && !parsedUrl.pathname) {
    invalidUrlMessage = "The URL's pathname is empty";
  } else if (parsedUrl.hash) {
    invalidUrlMessage = 'The URL contains a fragment identifier';
  }

  if (invalidUrlMessage) {
    const err = new SyntaxError(invalidUrlMessage);

    if (websocket._redirects === 0) {
      throw err;
    } else {
      emitErrorAndClose(websocket, err);
      return;
    }
  }

  const defaultPort = isSecure ? 443 : 80;
  const key = randomBytes(16).toString('base64');
  const request = isSecure ? https.request : http.request;
  const protocolSet = new Set();
  let perMessageDeflate;

  opts.createConnection =
    opts.createConnection || (isSecure ? tlsConnect : netConnect);
  opts.defaultPort = opts.defaultPort || defaultPort;
  opts.port = parsedUrl.port || defaultPort;
  opts.host = parsedUrl.hostname.startsWith('[')
    ? parsedUrl.hostname.slice(1, -1)
    : parsedUrl.hostname;
  opts.headers = {
    ...opts.headers,
    'Sec-WebSocket-Version': opts.protocolVersion,
    'Sec-WebSocket-Key': key,
    Connection: 'Upgrade',
    Upgrade: 'websocket'
  };
  opts.path = parsedUrl.pathname + parsedUrl.search;
  opts.timeout = opts.handshakeTimeout;

  if (opts.perMessageDeflate) {
    perMessageDeflate = new PerMessageDeflate({
      ...opts.perMessageDeflate,
      isServer: false,
      maxPayload: opts.maxPayload
    });
    opts.headers['Sec-WebSocket-Extensions'] = format({
      [PerMessageDeflate.extensionName]: perMessageDeflate.offer()
    });
  }
  if (protocols.length) {
    for (const protocol of protocols) {
      if (
        typeof protocol !== 'string' ||
        !subprotocolRegex.test(protocol) ||
        protocolSet.has(protocol)
      ) {
        throw new SyntaxError(
          'An invalid or duplicated subprotocol was specified'
        );
      }

      protocolSet.add(protocol);
    }

    opts.headers['Sec-WebSocket-Protocol'] = protocols.join(',');
  }
  if (opts.origin) {
    if (opts.protocolVersion < 13) {
      opts.headers['Sec-WebSocket-Origin'] = opts.origin;
    } else {
      opts.headers.Origin = opts.origin;
    }
  }
  if (parsedUrl.username || parsedUrl.password) {
    const username = querystring.unescape(parsedUrl.username);
    const password = querystring.unescape(parsedUrl.password);

    opts.auth = `${username}:${password}`;
  }

  if (isIpcUrl) {
    const i = opts.path.indexOf(':');

    if (i === -1) {
      opts.socketPath = opts.path;
      opts.path = '';
    } else {
      opts.socketPath = opts.path.slice(0, i);
      opts.path = opts.path.slice(i + 1);
    }
  }

  let req;

  if (opts.followRedirects) {
    if (websocket._redirects === 0) {
      websocket._originalIpc = isIpcUrl;
      websocket._originalSecure = isSecure;
      websocket._originalHostOrSocketPath = isIpcUrl
        ? opts.socketPath
        : parsedUrl.host;

      const headers = options && options.headers;

      //
      // Shallow copy the user provided options so that headers can be changed
      // without mutating the original object.
      //
      options = { ...options, headers: {} };

      if (headers) {
        for (const [key, value] of Object.entries(headers)) {
          options.headers[key.toLowerCase()] = value;
        }
      }
    } else if (websocket.listenerCount('redirect') === 0) {
      const isSameHost = isIpcUrl
        ? websocket._originalIpc
          ? opts.socketPath === websocket._originalHostOrSocketPath
          : false
        : websocket._originalIpc
          ? false
          : parsedUrl.host === websocket._originalHostOrSocketPath;

      if (!isSameHost || (websocket._originalSecure && !isSecure)) {
        //
        // Match curl 7.77.0 behavior and drop the following headers. These
        // headers are also dropped when following a redirect to a subdomain.
        //
        delete opts.headers.authorization;
        delete opts.headers.cookie;

        if (!isSameHost) delete opts.headers.host;

        opts.auth = undefined;
      }
    }

    //
    // Match curl 7.77.0 behavior and make the first `Authorization` header win.
    // If the `Authorization` header is set, then there is nothing to do as it
    // will take precedence.
    //
    if (opts.auth && !options.headers.authorization) {
      options.headers.authorization =
        'Basic ' + Buffer.from(opts.auth).toString('base64');
    }

    try {
      req = websocket._req = request(opts);
    } catch (err) {
      if (websocket._redirects === 0) throw err;

      //
      // The request is created in a listener of the `'response'` event when
      // following a redirect. Emit the error instead of throwing it as it could
      // not be caught otherwise.
      //
      emitErrorAndClose(websocket, err);
      return;
    }

    if (websocket._redirects) {
      //
      // Unlike what is done for the `'upgrade'` event, no early exit is
      // triggered here if the user calls `websocket.close()` or
      // `websocket.terminate()` from a listener of the `'redirect'` event. This
      // is because the user can also call `request.destroy()` with an error
      // before calling `websocket.close()` or `websocket.terminate()` and this
      // would result in an error being emitted on the `request` object with no
      // `'error'` event listeners attached.
      //
      websocket.emit('redirect', websocket.url, req);
    }
  } else {
    req = websocket._req = request(opts);
  }

  if (opts.timeout) {
    req.on('timeout', () => {
      abortHandshake(websocket, req, 'Opening handshake has timed out');
    });
  }

  req.on('error', (err) => {
    if (req === null || req[kAborted]) return;

    req = websocket._req = null;
    emitErrorAndClose(websocket, err);
  });

  req.on('response', (res) => {
    const location = res.headers.location;
    const statusCode = res.statusCode;

    if (
      location &&
      opts.followRedirects &&
      statusCode >= 300 &&
      statusCode < 400
    ) {
      if (++websocket._redirects > opts.maxRedirects) {
        abortHandshake(websocket, req, 'Maximum redirects exceeded');
        return;
      }

      req.abort();

      let addr;

      try {
        addr = new URL(location, address);
      } catch (e) {
        const err = new SyntaxError(`Invalid URL: ${location}`);
        emitErrorAndClose(websocket, err);
        return;
      }

      initAsClient(websocket, addr, protocols, options);
    } else if (!websocket.emit('unexpected-response', req, res)) {
      abortHandshake(
        websocket,
        req,
        `Unexpected server response: ${res.statusCode}`
      );
    }
  });

  req.on('upgrade', (res, socket, head) => {
    websocket.emit('upgrade', res);

    //
    // The user may have closed the connection from a listener of the
    // `'upgrade'` event.
    //
    if (websocket.readyState !== WebSocket.CONNECTING) return;

    req = websocket._req = null;

    const upgrade = res.headers.upgrade;

    if (upgrade === undefined || upgrade.toLowerCase() !== 'websocket') {
      abortHandshake(websocket, socket, 'Invalid Upgrade header');
      return;
    }

    const digest = createHash('sha1')
      .update(key + GUID)
      .digest('base64');

    if (res.headers['sec-websocket-accept'] !== digest) {
      abortHandshake(websocket, socket, 'Invalid Sec-WebSocket-Accept header');
      return;
    }

    const serverProt = res.headers['sec-websocket-protocol'];
    let protError;

    if (serverProt !== undefined) {
      if (!protocolSet.size) {
        protError = 'Server sent a subprotocol but none was requested';
      } else if (!protocolSet.has(serverProt)) {
        protError = 'Server sent an invalid subprotocol';
      }
    } else if (protocolSet.size) {
      protError = 'Server sent no subprotocol';
    }

    if (protError) {
      abortHandshake(websocket, socket, protError);
      return;
    }

    if (serverProt) websocket._protocol = serverProt;

    const secWebSocketExtensions = res.headers['sec-websocket-extensions'];

    if (secWebSocketExtensions !== undefined) {
      if (!perMessageDeflate) {
        const message =
          'Server sent a Sec-WebSocket-Extensions header but no extension ' +
          'was requested';
        abortHandshake(websocket, socket, message);
        return;
      }

      let extensions;

      try {
        extensions = parse(secWebSocketExtensions);
      } catch (err) {
        const message = 'Invalid Sec-WebSocket-Extensions header';
        abortHandshake(websocket, socket, message);
        return;
      }

      const extensionNames = Object.keys(extensions);

      if (
        extensionNames.length !== 1 ||
        extensionNames[0] !== PerMessageDeflate.extensionName
      ) {
        const message = 'Server indicated an extension that was not requested';
        abortHandshake(websocket, socket, message);
        return;
      }

      try {
        perMessageDeflate.accept(extensions[PerMessageDeflate.extensionName]);
      } catch (err) {
        const message = 'Invalid Sec-WebSocket-Extensions header';
        abortHandshake(websocket, socket, message);
        return;
      }

      websocket._extensions[PerMessageDeflate.extensionName] =
        perMessageDeflate;
    }

    websocket.setSocket(socket, head, {
      allowSynchronousEvents: opts.allowSynchronousEvents,
      generateMask: opts.generateMask,
      maxBufferedChunks: opts.maxBufferedChunks,
      maxFragments: opts.maxFragments,
      maxPayload: opts.maxPayload,
      skipUTF8Validation: opts.skipUTF8Validation
    });
  });

  if (opts.finishRequest) {
    opts.finishRequest(req, websocket);
  } else {
    req.end();
  }

  return opts;
}

/**
 * Emit the `'error'` and `'close'` events.
 *
 * @param {WebSocket} websocket The WebSocket instance
 * @param {Error} err The error to emit
 * @private
 */
function emitErrorAndClose(websocket, err) {
  websocket._readyState = WebSocket.CLOSING;
  //
  // The following assignment is practically useless and is done only for
  // consistency.
  //
  websocket._errorEmitted = true;
  websocket.emit('error', err);
  websocket.emitClose();
}

/**
 * Create a `net.Socket` and initiate a connection.
 *
 * @param {Object} options Connection options
 * @return {net.Socket} The newly created socket used to start the connection
 * @private
 */
function netConnect(options) {
  options.path = options.socketPath;
  return net.connect(options);
}

/**
 * Create a `tls.TLSSocket` and initiate a connection.
 *
 * @param {Object} options Connection options
 * @return {tls.TLSSocket} The newly created socket used to start the connection
 * @private
 */
function tlsConnect(options) {
  options.path = undefined;

  if (!options.servername && options.servername !== '') {
    options.servername = net.isIP(options.host) ? '' : options.host;
  }

  return tls.connect(options);
}

/**
 * Abort the handshake and emit an error.
 *
 * @param {WebSocket} websocket The WebSocket instance
 * @param {(http.ClientRequest|net.Socket|tls.Socket)} stream The request to
 *     abort or the socket to destroy
 * @param {String} message The error message
 * @private
 */
function abortHandshake(websocket, stream, message) {
  websocket._readyState = WebSocket.CLOSING;

  const err = new Error(message);
  Error.captureStackTrace(err, abortHandshake);

  if (stream.setHeader) {
    stream[kAborted] = true;
    stream.abort();

    if (stream.socket && !stream.socket.destroyed) {
      //
      // On Node.js >= 14.3.0 `request.abort()` does not destroy the socket if
      // called after the request completed. See
      // https://github.com/websockets/ws/issues/1869.
      //
      stream.socket.destroy();
    }

    process.nextTick(emitErrorAndClose, websocket, err);
  } else {
    stream.destroy(err);
    stream.once('error', websocket.emit.bind(websocket, 'error'));
    stream.once('close', websocket.emitClose.bind(websocket));
  }
}

/**
 * Handle cases where the `ping()`, `pong()`, or `send()` methods are called
 * when the `readyState` attribute is `CLOSING` or `CLOSED`.
 *
 * @param {WebSocket} websocket The WebSocket instance
 * @param {*} [data] The data to send
 * @param {Function} [cb] Callback
 * @private
 */
function sendAfterClose(websocket, data, cb) {
  if (data) {
    const length = isBlob(data) ? data.size : toBuffer(data).length;

    //
    // The `_bufferedAmount` property is used only when the peer is a client and
    // the opening handshake fails. Under these circumstances, in fact, the
    // `setSocket()` method is not called, so the `_socket` and `_sender`
    // properties are set to `null`.
    //
    if (websocket._socket) websocket._sender._bufferedBytes += length;
    else websocket._bufferedAmount += length;
  }

  if (cb) {
    const err = new Error(
      `WebSocket is not open: readyState ${websocket.readyState} ` +
        `(${readyStates[websocket.readyState]})`
    );
    process.nextTick(cb, err);
  }
}

/**
 * The listener of the `Receiver` `'conclude'` event.
 *
 * @param {Number} code The status code
 * @param {Buffer} reason The reason for closing
 * @private
 */
function receiverOnConclude(code, reason) {
  const websocket = this[kWebSocket];

  websocket._closeFrameReceived = true;
  websocket._closeCode = code;

  //
  // The reason is a view into the buffer the socket delivered. Copy it so that
  // the `WebSocket` does not keep that buffer alive. The copy is not pooled
  // because a pooled one would keep the pool alive in the same way.
  //
  if (reason.length === 0) {
    websocket._closeMessage = EMPTY_BUFFER;
  } else {
    websocket._closeMessage = Buffer.allocUnsafeSlow(reason.length);
    websocket._closeMessage.set(reason);
  }

  if (websocket._socket[kWebSocket] === undefined) return;

  websocket._socket.removeListener('data', socketOnData);
  process.nextTick(resume, websocket._socket);

  if (code === 1005) websocket.close();
  else websocket.close(code, reason);
}

/**
 * The listener of the `Receiver` `'drain'` event.
 *
 * @private
 */
function receiverOnDrain() {
  const websocket = this[kWebSocket];

  if (!websocket.isPaused) websocket._socket.resume();
}

/**
 * The listener of the `Receiver` `'error'` event.
 *
 * @param {(RangeError|Error)} err The emitted error
 * @private
 */
function receiverOnError(err) {
  const websocket = this[kWebSocket];

  if (websocket._socket[kWebSocket] !== undefined) {
    websocket._socket.removeListener('data', socketOnData);

    //
    // On Node.js < 14.0.0 the `'error'` event is emitted synchronously. See
    // https://github.com/websockets/ws/issues/1940.
    //
    process.nextTick(resume, websocket._socket);

    websocket.close(err[kStatusCode]);
  }

  if (!websocket._errorEmitted) {
    websocket._errorEmitted = true;
    websocket.emit('error', err);
  }
}

/**
 * The listener of the `Receiver` `'finish'` event.
 *
 * @private
 */
function receiverOnFinish() {
  this[kWebSocket].emitClose();
}

/**
 * The listener of the `Receiver` `'message'` event.
 *
 * @param {Buffer|ArrayBuffer|Buffer[])} data The message
 * @param {Boolean} isBinary Specifies whether the message is binary or not
 * @private
 */
function receiverOnMessage(data, isBinary) {
  this[kWebSocket].emit('message', data, isBinary);
}

/**
 * The listener of the `Receiver` `'ping'` event.
 *
 * @param {Buffer} data The data included in the ping frame
 * @private
 */
function receiverOnPing(data) {
  const websocket = this[kWebSocket];

  if (websocket._autoPong && websocket.readyState === WebSocket.OPEN) {
    if (
      websocket._maxPendingAutoPongs > 0 &&
      websocket._pendingAutoPongs >= websocket._maxPendingAutoPongs
    ) {
      websocket.terminate();
    } else {
      websocket._pendingAutoPongs++;
      websocket.pong(data, !this._isServer, websocket._autoPongComplete);
    }
  }

  websocket.emit('ping', data);
}

/**
 * The callback for automatic pong responses.
 *
 * @param {WebSocket} websocket The WebSocket instance
 * @private
 */
function autoPongComplete(websocket) {
  websocket._pendingAutoPongs--;
}

/**
 * The listener of the `Receiver` `'pong'` event.
 *
 * @param {Buffer} data The data included in the pong frame
 * @private
 */
function receiverOnPong(data) {
  this[kWebSocket].emit('pong', data);
}

/**
 * Resume a readable stream
 *
 * @param {Readable} stream The readable stream
 * @private
 */
function resume(stream) {
  stream.resume();
}

/**
 * The `Sender` error event handler.
 *
 * @param {Error} err The error
 * @private
 */
function senderOnError(err) {
  const websocket = this[kWebSocket];

  if (websocket.readyState === WebSocket.CLOSED) return;
  if (websocket.readyState === WebSocket.OPEN) {
    websocket._readyState = WebSocket.CLOSING;
    setCloseTimer(websocket);
  }

  //
  // `socket.end()` is used instead of `socket.destroy()` to allow the other
  // peer to finish sending queued data. There is no need to set a timer here
  // because `CLOSING` means that it is already set or not needed.
  //
  this._socket.end();

  if (!websocket._errorEmitted) {
    websocket._errorEmitted = true;
    websocket.emit('error', err);
  }
}

/**
 * Set a timer to destroy the underlying raw socket of a WebSocket.
 *
 * @param {WebSocket} websocket The WebSocket instance
 * @private
 */
function setCloseTimer(websocket) {
  websocket._closeTimer = setTimeout(
    websocket._socket.destroy.bind(websocket._socket),
    websocket._closeTimeout
  );
}

/**
 * The listener of the socket `'close'` event.
 *
 * @private
 */
function socketOnClose() {
  const websocket = this[kWebSocket];

  this.removeListener('close', socketOnClose);
  this.removeListener('data', socketOnData);
  this.removeListener('end', socketOnEnd);

  websocket._readyState = WebSocket.CLOSING;

  //
  // The close frame might not have been received or the `'end'` event emitted,
  // for example, if the socket was destroyed due to an error. Ensure that the
  // `receiver` stream is closed after writing any remaining buffered data to
  // it. If the readable side of the socket is in flowing mode then there is no
  // buffered data as everything has been already written. If instead, the
  // socket is paused, any possible buffered data will be read as a single
  // chunk.
  //
  if (
    !this._readableState.endEmitted &&
    !websocket._closeFrameReceived &&
    !websocket._receiver._writableState.errorEmitted &&
    this._readableState.length !== 0
  ) {
    const chunk = this.read(this._readableState.length);

    websocket._receiver.write(chunk);
  }

  websocket._receiver.end();

  this[kWebSocket] = undefined;

  clearTimeout(websocket._closeTimer);

  if (
    websocket._receiver._writableState.finished ||
    websocket._receiver._writableState.errorEmitted
  ) {
    websocket.emitClose();
  } else {
    websocket._receiver.on('error', receiverOnFinish);
    websocket._receiver.on('finish', receiverOnFinish);
  }
}

/**
 * The listener of the socket `'data'` event.
 *
 * @param {Buffer} chunk A chunk of data
 * @private
 */
function socketOnData(chunk) {
  if (!this[kWebSocket]._receiver.write(chunk)) {
    this.pause();
  }
}

/**
 * The listener of the socket `'end'` event.
 *
 * @private
 */
function socketOnEnd() {
  const websocket = this[kWebSocket];

  websocket._readyState = WebSocket.CLOSING;
  websocket._receiver.end();
  this.end();
}

/**
 * The listener of the socket `'error'` event.
 *
 * @private
 */
function socketOnError() {
  const websocket = this[kWebSocket];

  this.removeListener('error', socketOnError);
  this.on('error', NOOP);

  if (websocket) {
    websocket._readyState = WebSocket.CLOSING;
    this.destroy();
  }
}

},
"./constants": function (module, exports, require) {
'use strict';

const BINARY_TYPES = ['nodebuffer', 'arraybuffer', 'fragments'];
const hasBlob = typeof Blob !== 'undefined';

if (hasBlob) BINARY_TYPES.push('blob');

module.exports = {
  BINARY_TYPES,
  CLOSE_TIMEOUT: 30000,
  EMPTY_BUFFER: Buffer.alloc(0),
  GUID: '258EAFA5-E914-47DA-95CA-C5AB0DC85B11',
  hasBlob,
  kForOnEventAttribute: Symbol('kIsForOnEventAttribute'),
  kListener: Symbol('kListener'),
  kStatusCode: Symbol('status-code'),
  kWebSocket: Symbol('websocket'),
  NOOP: () => {}
};

},
"./validation": function (module, exports, require) {
'use strict';

const { isUtf8 } = require('buffer');

const { hasBlob } = require('./constants');

//
// Allowed token characters:
//
// '!', '#', '$', '%', '&', ''', '*', '+', '-',
// '.', 0-9, A-Z, '^', '_', '`', a-z, '|', '~'
//
// tokenChars[32] === 0 // ' '
// tokenChars[33] === 1 // '!'
// tokenChars[34] === 0 // '"'
// ...
//
// prettier-ignore
const tokenChars = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, // 0 - 15
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, // 16 - 31
  0, 1, 0, 1, 1, 1, 1, 1, 0, 0, 1, 1, 0, 1, 1, 0, // 32 - 47
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, // 48 - 63
  0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, // 64 - 79
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 1, 1, // 80 - 95
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, // 96 - 111
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 0, 1, 0 // 112 - 127
];

/**
 * Checks if a status code is allowed in a close frame.
 *
 * @param {Number} code The status code
 * @return {Boolean} `true` if the status code is valid, else `false`
 * @public
 */
function isValidStatusCode(code) {
  return (
    (code >= 1000 &&
      code <= 1014 &&
      code !== 1004 &&
      code !== 1005 &&
      code !== 1006) ||
    (code >= 3000 && code <= 4999)
  );
}

/**
 * Checks if a given buffer contains only correct UTF-8.
 * Ported from https://www.cl.cam.ac.uk/%7Emgk25/ucs/utf8_check.c by
 * Markus Kuhn.
 *
 * @param {Buffer} buf The buffer to check
 * @return {Boolean} `true` if `buf` contains only correct UTF-8, else `false`
 * @public
 */
function _isValidUTF8(buf) {
  const len = buf.length;
  let i = 0;

  while (i < len) {
    if ((buf[i] & 0x80) === 0) {
      // 0xxxxxxx
      i++;
    } else if ((buf[i] & 0xe0) === 0xc0) {
      // 110xxxxx 10xxxxxx
      if (
        i + 1 === len ||
        (buf[i + 1] & 0xc0) !== 0x80 ||
        (buf[i] & 0xfe) === 0xc0 // Overlong
      ) {
        return false;
      }

      i += 2;
    } else if ((buf[i] & 0xf0) === 0xe0) {
      // 1110xxxx 10xxxxxx 10xxxxxx
      if (
        i + 2 >= len ||
        (buf[i + 1] & 0xc0) !== 0x80 ||
        (buf[i + 2] & 0xc0) !== 0x80 ||
        (buf[i] === 0xe0 && (buf[i + 1] & 0xe0) === 0x80) || // Overlong
        (buf[i] === 0xed && (buf[i + 1] & 0xe0) === 0xa0) // Surrogate (U+D800 - U+DFFF)
      ) {
        return false;
      }

      i += 3;
    } else if ((buf[i] & 0xf8) === 0xf0) {
      // 11110xxx 10xxxxxx 10xxxxxx 10xxxxxx
      if (
        i + 3 >= len ||
        (buf[i + 1] & 0xc0) !== 0x80 ||
        (buf[i + 2] & 0xc0) !== 0x80 ||
        (buf[i + 3] & 0xc0) !== 0x80 ||
        (buf[i] === 0xf0 && (buf[i + 1] & 0xf0) === 0x80) || // Overlong
        (buf[i] === 0xf4 && buf[i + 1] > 0x8f) ||
        buf[i] > 0xf4 // > U+10FFFF
      ) {
        return false;
      }

      i += 4;
    } else {
      return false;
    }
  }

  return true;
}

/**
 * Determines whether a value is a `Blob`.
 *
 * @param {*} value The value to be tested
 * @return {Boolean} `true` if `value` is a `Blob`, else `false`
 * @private
 */
function isBlob(value) {
  return (
    hasBlob &&
    typeof value === 'object' &&
    typeof value.arrayBuffer === 'function' &&
    typeof value.type === 'string' &&
    typeof value.stream === 'function' &&
    (value[Symbol.toStringTag] === 'Blob' ||
      value[Symbol.toStringTag] === 'File')
  );
}

module.exports = {
  isBlob,
  isValidStatusCode,
  isValidUTF8: _isValidUTF8,
  tokenChars
};

if (isUtf8) {
  module.exports.isValidUTF8 = function (buf) {
    return buf.length < 24 ? _isValidUTF8(buf) : isUtf8(buf);
  };
} /* istanbul ignore else  */ else if (!process.env.WS_NO_UTF_8_VALIDATE) {
  try {
    const isValidUTF8 = require('utf-8-validate');

    module.exports.isValidUTF8 = function (buf) {
      return buf.length < 32 ? _isValidUTF8(buf) : isValidUTF8(buf);
    };
  } catch (e) {
    // Continue regardless of the error.
  }
}

},
"./buffer-util": function (module, exports, require) {
'use strict';

const { websocketMask, websocketUnmask } = require('http');
const {
  types: { isAnyArrayBuffer }
} = require('util');

const { EMPTY_BUFFER } = require('./constants');

const FastBuffer = Buffer[Symbol.species];

/**
 * Merges an array of buffers into a new buffer.
 *
 * @param {Buffer[]} list The array of buffers to concat
 * @param {Number} totalLength The total length of buffers in the list
 * @return {Buffer} The resulting buffer
 * @public
 */
function concat(list, totalLength) {
  if (list.length === 0) return EMPTY_BUFFER;
  if (list.length === 1) return list[0];

  const target = Buffer.allocUnsafe(totalLength);
  let offset = 0;

  for (let i = 0; i < list.length; i++) {
    const buf = list[i];
    target.set(buf, offset);
    offset += buf.length;
  }

  if (offset < totalLength) {
    return new FastBuffer(target.buffer, target.byteOffset, offset);
  }

  return target;
}

/**
 * Masks a buffer using the given mask.
 *
 * @param {Buffer} source The buffer to mask
 * @param {Buffer} mask The mask to use
 * @param {Buffer} output The buffer where to store the result
 * @param {Number} offset The offset at which to start writing
 * @param {Number} length The number of bytes to mask.
 * @public
 */
function _mask(source, mask, output, offset, length) {
  for (let i = 0; i < length; i++) {
    output[offset + i] = source[i] ^ mask[i & 3];
  }
}

/**
 * Unmasks a buffer using the given mask.
 *
 * @param {Buffer} buffer The buffer to unmask
 * @param {Buffer} mask The mask to use
 * @public
 */
function _unmask(buffer, mask) {
  for (let i = 0; i < buffer.length; i++) {
    buffer[i] ^= mask[i & 3];
  }
}

/**
 * Converts a buffer to an `ArrayBuffer`.
 *
 * @param {Buffer} buf The buffer to convert
 * @return {ArrayBuffer} Converted buffer
 * @public
 */
function toArrayBuffer(buf) {
  if (buf.length === buf.buffer.byteLength) {
    return buf.buffer;
  }

  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
}

/**
 * Converts `data` to a `Buffer`.
 *
 * @param {*} data The data to convert
 * @return {Buffer} The buffer
 * @throws {TypeError}
 * @public
 */
function toBuffer(data) {
  toBuffer.readOnly = true;

  if (Buffer.isBuffer(data)) return data;

  let buf;

  if (isAnyArrayBuffer(data)) {
    buf = new FastBuffer(data);
  } else if (ArrayBuffer.isView(data)) {
    buf = new FastBuffer(data.buffer, data.byteOffset, data.byteLength);
  } else {
    buf = Buffer.from(data);
    toBuffer.readOnly = false;
  }

  return buf;
}

module.exports = {
  concat,
  mask: _mask,
  toArrayBuffer,
  toBuffer,
  unmask: _unmask
};

if (websocketMask) {
  module.exports.mask = function (source, mask, output, offset, length) {
    if (length < 24) _mask(source, mask, output, offset, length);
    else websocketMask(source, mask, output, offset, length);
  };

  module.exports.unmask = function (buffer, mask) {
    if (buffer.length < 24) _unmask(buffer, mask);
    else websocketUnmask(buffer, mask);
  };
} /* istanbul ignore else  */ else if (!process.env.WS_NO_BUFFER_UTIL) {
  try {
    const bufferUtil = require('bufferutil');

    module.exports.mask = function (source, mask, output, offset, length) {
      if (length < 48) _mask(source, mask, output, offset, length);
      else bufferUtil.mask(source, mask, output, offset, length);
    };

    module.exports.unmask = function (buffer, mask) {
      if (buffer.length < 32) _unmask(buffer, mask);
      else bufferUtil.unmask(buffer, mask);
    };
  } catch (e) {
    // Continue regardless of the error.
  }
}

},
"./limiter": function (module, exports, require) {
'use strict';

const kDone = Symbol('kDone');
const kRun = Symbol('kRun');

/**
 * A very simple job queue with adjustable concurrency. Adapted from
 * https://github.com/STRML/async-limiter
 */
class Limiter {
  /**
   * Creates a new `Limiter`.
   *
   * @param {Number} [concurrency=Infinity] The maximum number of jobs allowed
   *     to run concurrently
   */
  constructor(concurrency) {
    this[kDone] = () => {
      this.pending--;
      this[kRun]();
    };
    this.concurrency = concurrency || Infinity;
    this.jobs = [];
    this.pending = 0;
  }

  /**
   * Adds a job to the queue.
   *
   * @param {Function} job The job to run
   * @public
   */
  add(job) {
    this.jobs.push(job);
    this[kRun]();
  }

  /**
   * Removes a job from the queue and runs it if possible.
   *
   * @private
   */
  [kRun]() {
    if (this.pending === this.concurrency) return;

    if (this.jobs.length) {
      const job = this.jobs.shift();

      this.pending++;
      job(this[kDone]);
    }
  }
}

module.exports = Limiter;

},
"./receiver": function (module, exports, require) {
'use strict';

const { Writable } = require('stream');

const PerMessageDeflate = require('./permessage-deflate');
const {
  BINARY_TYPES,
  EMPTY_BUFFER,
  kStatusCode,
  kWebSocket
} = require('./constants');
const { concat, toArrayBuffer, unmask } = require('./buffer-util');
const { isValidStatusCode, isValidUTF8 } = require('./validation');

const FastBuffer = Buffer[Symbol.species];

const GET_INFO = 0;
const GET_PAYLOAD_LENGTH_16 = 1;
const GET_PAYLOAD_LENGTH_64 = 2;
const GET_MASK = 3;
const GET_DATA = 4;
const INFLATING = 5;
const DEFER_EVENT = 6;

/**
 * HyBi Receiver implementation.
 *
 * @extends Writable
 */
class Receiver extends Writable {
  /**
   * Creates a Receiver instance.
   *
   * @param {Object} [options] Options object
   * @param {Boolean} [options.allowSynchronousEvents=true] Specifies whether
   *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
   *     multiple times in the same tick
   * @param {String} [options.binaryType=nodebuffer] The type for binary data
   * @param {Object} [options.extensions] An object containing the negotiated
   *     extensions
   * @param {Boolean} [options.isServer=false] Specifies whether to operate in
   *     client or server mode
   * @param {Number} [options.maxBufferedChunks=0] The maximum number of
   *     buffered data chunks
   * @param {Number} [options.maxFragments=0] The maximum number of message
   *     fragments
   * @param {Number} [options.maxPayload=0] The maximum allowed message length
   * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
   *     not to skip UTF-8 validation for text and close messages
   */
  constructor(options = {}) {
    super();

    this._allowSynchronousEvents =
      options.allowSynchronousEvents !== undefined
        ? options.allowSynchronousEvents
        : true;
    this._binaryType = options.binaryType || BINARY_TYPES[0];
    this._extensions = options.extensions || {};
    this._isServer = !!options.isServer;
    this._maxBufferedChunks = options.maxBufferedChunks | 0;
    this._maxFragments = options.maxFragments | 0;
    this._maxPayload = options.maxPayload | 0;
    this._skipUTF8Validation = !!options.skipUTF8Validation;
    this[kWebSocket] = undefined;

    this._bufferedBytes = 0;
    this._buffers = [];

    this._compressed = false;
    this._payloadLength = 0;
    this._mask = undefined;
    this._fragmented = 0;
    this._masked = false;
    this._fin = false;
    this._opcode = 0;

    this._totalPayloadLength = 0;
    this._messageLength = 0;
    this._numFragments = 0;
    this._fragments = [];

    this._errored = false;
    this._loop = false;
    this._state = GET_INFO;
  }

  /**
   * Implements `Writable.prototype._write()`.
   *
   * @param {Buffer} chunk The chunk of data to write
   * @param {String} encoding The character encoding of `chunk`
   * @param {Function} cb Callback
   * @private
   */
  _write(chunk, encoding, cb) {
    if (this._opcode === 0x08 && this._state == GET_INFO) return cb();

    if (
      this._maxBufferedChunks > 0 &&
      this._buffers.length >= this._maxBufferedChunks
    ) {
      cb(
        this.createError(
          RangeError,
          'Too many buffered chunks',
          false,
          1008,
          'WS_ERR_TOO_MANY_BUFFERED_PARTS'
        )
      );
      return;
    }

    this._bufferedBytes += chunk.length;
    this._buffers.push(chunk);
    this.startLoop(cb);
  }

  /**
   * Consumes `n` bytes from the buffered data.
   *
   * @param {Number} n The number of bytes to consume
   * @return {Buffer} The consumed bytes
   * @private
   */
  consume(n) {
    this._bufferedBytes -= n;

    if (n === this._buffers[0].length) return this._buffers.shift();

    if (n < this._buffers[0].length) {
      const buf = this._buffers[0];
      this._buffers[0] = new FastBuffer(
        buf.buffer,
        buf.byteOffset + n,
        buf.length - n
      );

      return new FastBuffer(buf.buffer, buf.byteOffset, n);
    }

    const dst = Buffer.allocUnsafe(n);

    do {
      const buf = this._buffers[0];
      const offset = dst.length - n;

      if (n >= buf.length) {
        dst.set(this._buffers.shift(), offset);
      } else {
        dst.set(new Uint8Array(buf.buffer, buf.byteOffset, n), offset);
        this._buffers[0] = new FastBuffer(
          buf.buffer,
          buf.byteOffset + n,
          buf.length - n
        );
      }

      n -= buf.length;
    } while (n > 0);

    return dst;
  }

  /**
   * Starts the parsing loop.
   *
   * @param {Function} cb Callback
   * @private
   */
  startLoop(cb) {
    this._loop = true;

    do {
      switch (this._state) {
        case GET_INFO:
          this.getInfo(cb);
          break;
        case GET_PAYLOAD_LENGTH_16:
          this.getPayloadLength16(cb);
          break;
        case GET_PAYLOAD_LENGTH_64:
          this.getPayloadLength64(cb);
          break;
        case GET_MASK:
          this.getMask();
          break;
        case GET_DATA:
          this.getData(cb);
          break;
        case INFLATING:
        case DEFER_EVENT:
          this._loop = false;
          return;
      }
    } while (this._loop);

    if (!this._errored) cb();
  }

  /**
   * Reads the first two bytes of a frame.
   *
   * @param {Function} cb Callback
   * @private
   */
  getInfo(cb) {
    if (this._bufferedBytes < 2) {
      this._loop = false;
      return;
    }

    let buf = this._buffers[0];

    if (buf.length > 2) {
      //
      // Only advance `this._buffers[0]` by 2 bytes. The first 2 bytes can
      // be read directly from `buf` without allocating another buffer via
      // `this.consume(2)`.
      //
      this._bufferedBytes -= 2;
      this._buffers[0] = new FastBuffer(
        buf.buffer,
        buf.byteOffset + 2,
        buf.length - 2
      );
    } else {
      buf = this.consume(2);
    }

    if ((buf[0] & 0x30) !== 0x00) {
      const error = this.createError(
        RangeError,
        'RSV2 and RSV3 must be clear',
        true,
        1002,
        'WS_ERR_UNEXPECTED_RSV_2_3'
      );

      cb(error);
      return;
    }

    const compressed = (buf[0] & 0x40) === 0x40;

    if (compressed && !this._extensions[PerMessageDeflate.extensionName]) {
      const error = this.createError(
        RangeError,
        'RSV1 must be clear',
        true,
        1002,
        'WS_ERR_UNEXPECTED_RSV_1'
      );

      cb(error);
      return;
    }

    this._fin = (buf[0] & 0x80) === 0x80;
    this._opcode = buf[0] & 0x0f;
    this._payloadLength = buf[1] & 0x7f;

    if (this._opcode === 0x00) {
      if (compressed) {
        const error = this.createError(
          RangeError,
          'RSV1 must be clear',
          true,
          1002,
          'WS_ERR_UNEXPECTED_RSV_1'
        );

        cb(error);
        return;
      }

      if (!this._fragmented) {
        const error = this.createError(
          RangeError,
          'invalid opcode 0',
          true,
          1002,
          'WS_ERR_INVALID_OPCODE'
        );

        cb(error);
        return;
      }

      this._opcode = this._fragmented;
    } else if (this._opcode === 0x01 || this._opcode === 0x02) {
      if (this._fragmented) {
        const error = this.createError(
          RangeError,
          `invalid opcode ${this._opcode}`,
          true,
          1002,
          'WS_ERR_INVALID_OPCODE'
        );

        cb(error);
        return;
      }

      this._compressed = compressed;
    } else if (this._opcode > 0x07 && this._opcode < 0x0b) {
      if (!this._fin) {
        const error = this.createError(
          RangeError,
          'FIN must be set',
          true,
          1002,
          'WS_ERR_EXPECTED_FIN'
        );

        cb(error);
        return;
      }

      if (compressed) {
        const error = this.createError(
          RangeError,
          'RSV1 must be clear',
          true,
          1002,
          'WS_ERR_UNEXPECTED_RSV_1'
        );

        cb(error);
        return;
      }

      if (
        this._payloadLength > 0x7d ||
        (this._opcode === 0x08 && this._payloadLength === 1)
      ) {
        const error = this.createError(
          RangeError,
          `invalid payload length ${this._payloadLength}`,
          true,
          1002,
          'WS_ERR_INVALID_CONTROL_PAYLOAD_LENGTH'
        );

        cb(error);
        return;
      }
    } else {
      const error = this.createError(
        RangeError,
        `invalid opcode ${this._opcode}`,
        true,
        1002,
        'WS_ERR_INVALID_OPCODE'
      );

      cb(error);
      return;
    }

    if (!this._fin && !this._fragmented) this._fragmented = this._opcode;
    this._masked = (buf[1] & 0x80) === 0x80;

    if (this._isServer) {
      if (!this._masked) {
        const error = this.createError(
          RangeError,
          'MASK must be set',
          true,
          1002,
          'WS_ERR_EXPECTED_MASK'
        );

        cb(error);
        return;
      }
    } else if (this._masked) {
      const error = this.createError(
        RangeError,
        'MASK must be clear',
        true,
        1002,
        'WS_ERR_UNEXPECTED_MASK'
      );

      cb(error);
      return;
    }

    if (this._payloadLength === 126) this._state = GET_PAYLOAD_LENGTH_16;
    else if (this._payloadLength === 127) this._state = GET_PAYLOAD_LENGTH_64;
    else this.haveLength(cb);
  }

  /**
   * Gets extended payload length (7+16).
   *
   * @param {Function} cb Callback
   * @private
   */
  getPayloadLength16(cb) {
    if (this._bufferedBytes < 2) {
      this._loop = false;
      return;
    }

    this._payloadLength = this.consume(2).readUInt16BE(0);
    this.haveLength(cb);
  }

  /**
   * Gets extended payload length (7+64).
   *
   * @param {Function} cb Callback
   * @private
   */
  getPayloadLength64(cb) {
    if (this._bufferedBytes < 8) {
      this._loop = false;
      return;
    }

    const buf = this.consume(8);
    const num = buf.readUInt32BE(0);

    //
    // The maximum safe integer in JavaScript is 2^53 - 1. An error is returned
    // if payload length is greater than this number.
    //
    if (num > Math.pow(2, 53 - 32) - 1) {
      const error = this.createError(
        RangeError,
        'Unsupported WebSocket frame: payload length > 2^53 - 1',
        false,
        1009,
        'WS_ERR_UNSUPPORTED_DATA_PAYLOAD_LENGTH'
      );

      cb(error);
      return;
    }

    this._payloadLength = num * Math.pow(2, 32) + buf.readUInt32BE(4);
    this.haveLength(cb);
  }

  /**
   * Payload length has been read.
   *
   * @param {Function} cb Callback
   * @private
   */
  haveLength(cb) {
    if (this._payloadLength && this._opcode < 0x08) {
      this._totalPayloadLength += this._payloadLength;
      if (this._totalPayloadLength > this._maxPayload && this._maxPayload > 0) {
        const error = this.createError(
          RangeError,
          'Max payload size exceeded',
          false,
          1009,
          'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH'
        );

        cb(error);
        return;
      }
    }

    if (this._masked) this._state = GET_MASK;
    else this._state = GET_DATA;
  }

  /**
   * Reads mask bytes.
   *
   * @private
   */
  getMask() {
    if (this._bufferedBytes < 4) {
      this._loop = false;
      return;
    }

    this._mask = this.consume(4);
    this._state = GET_DATA;
  }

  /**
   * Reads data bytes.
   *
   * @param {Function} cb Callback
   * @private
   */
  getData(cb) {
    let data = EMPTY_BUFFER;

    if (this._payloadLength) {
      if (this._bufferedBytes < this._payloadLength) {
        this._loop = false;
        return;
      }

      data = this.consume(this._payloadLength);

      if (
        this._masked &&
        (this._mask[0] | this._mask[1] | this._mask[2] | this._mask[3]) !== 0
      ) {
        unmask(data, this._mask);
      }
    }

    //
    // The mask is a view into the buffer the stream delivered, which is commonly
    // 64 KiB, and it is not needed once the payload above has been unmasked.
    // Leaving it set would pin that whole buffer until the next frame arrives,
    // which on an idle connection can be indefinitely.
    //
    this._mask = undefined;

    if (this._opcode > 0x07) {
      this.controlMessage(data, cb);
      return;
    }

    if (this._maxFragments > 0 && ++this._numFragments > this._maxFragments) {
      const error = this.createError(
        RangeError,
        'Too many message fragments',
        false,
        1008,
        'WS_ERR_TOO_MANY_BUFFERED_PARTS'
      );

      cb(error);
      return;
    }

    if (this._compressed) {
      this._state = INFLATING;
      this.decompress(data, cb);
      return;
    }

    if (data.length) {
      //
      // This message is not compressed so its length is the sum of the payload
      // length of all fragments.
      //
      this._messageLength = this._totalPayloadLength;
      this._fragments.push(data);
    }

    this.dataMessage(cb);
  }

  /**
   * Decompresses data.
   *
   * @param {Buffer} data Compressed data
   * @param {Function} cb Callback
   * @private
   */
  decompress(data, cb) {
    const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];

    perMessageDeflate.decompress(data, this._fin, (err, buf) => {
      if (err) return cb(err);

      if (buf.length) {
        this._messageLength += buf.length;
        if (this._messageLength > this._maxPayload && this._maxPayload > 0) {
          const error = this.createError(
            RangeError,
            'Max payload size exceeded',
            false,
            1009,
            'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH'
          );

          cb(error);
          return;
        }

        this._fragments.push(buf);
      }

      this.dataMessage(cb);
      if (this._state === GET_INFO) this.startLoop(cb);
    });
  }

  /**
   * Handles a data message.
   *
   * @param {Function} cb Callback
   * @private
   */
  dataMessage(cb) {
    if (!this._fin) {
      this._state = GET_INFO;
      return;
    }

    const messageLength = this._messageLength;
    const fragments = this._fragments;

    this._totalPayloadLength = 0;
    this._messageLength = 0;
    this._fragmented = 0;
    this._numFragments = 0;
    this._fragments = [];

    if (this._opcode === 2) {
      let data;

      if (this._binaryType === 'nodebuffer') {
        data = concat(fragments, messageLength);
      } else if (this._binaryType === 'arraybuffer') {
        data = toArrayBuffer(concat(fragments, messageLength));
      } else if (this._binaryType === 'blob') {
        data = new Blob(fragments);
      } else {
        data = fragments;
      }

      if (this._allowSynchronousEvents) {
        this.emit('message', data, true);
        this._state = GET_INFO;
      } else {
        this._state = DEFER_EVENT;
        setImmediate(() => {
          this.emit('message', data, true);
          this._state = GET_INFO;
          this.startLoop(cb);
        });
      }
    } else {
      const buf = concat(fragments, messageLength);

      if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
        const error = this.createError(
          Error,
          'invalid UTF-8 sequence',
          true,
          1007,
          'WS_ERR_INVALID_UTF8'
        );

        cb(error);
        return;
      }

      if (this._state === INFLATING || this._allowSynchronousEvents) {
        this.emit('message', buf, false);
        this._state = GET_INFO;
      } else {
        this._state = DEFER_EVENT;
        setImmediate(() => {
          this.emit('message', buf, false);
          this._state = GET_INFO;
          this.startLoop(cb);
        });
      }
    }
  }

  /**
   * Handles a control message.
   *
   * @param {Buffer} data Data to handle
   * @return {(Error|RangeError|undefined)} A possible error
   * @private
   */
  controlMessage(data, cb) {
    if (this._opcode === 0x08) {
      if (data.length === 0) {
        this._loop = false;
        this.emit('conclude', 1005, EMPTY_BUFFER);
        this.end();
      } else {
        const code = data.readUInt16BE(0);

        if (!isValidStatusCode(code)) {
          const error = this.createError(
            RangeError,
            `invalid status code ${code}`,
            true,
            1002,
            'WS_ERR_INVALID_CLOSE_CODE'
          );

          cb(error);
          return;
        }

        const buf = new FastBuffer(
          data.buffer,
          data.byteOffset + 2,
          data.length - 2
        );

        if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
          const error = this.createError(
            Error,
            'invalid UTF-8 sequence',
            true,
            1007,
            'WS_ERR_INVALID_UTF8'
          );

          cb(error);
          return;
        }

        this._loop = false;
        this.emit('conclude', code, buf);
        this.end();
      }

      this._state = GET_INFO;
      return;
    }

    if (this._allowSynchronousEvents) {
      this.emit(this._opcode === 0x09 ? 'ping' : 'pong', data);
      this._state = GET_INFO;
    } else {
      this._state = DEFER_EVENT;
      setImmediate(() => {
        this.emit(this._opcode === 0x09 ? 'ping' : 'pong', data);
        this._state = GET_INFO;
        this.startLoop(cb);
      });
    }
  }

  /**
   * Builds an error object.
   *
   * @param {function(new:Error|RangeError)} ErrorCtor The error constructor
   * @param {String} message The error message
   * @param {Boolean} prefix Specifies whether or not to add a default prefix to
   *     `message`
   * @param {Number} statusCode The status code
   * @param {String} errorCode The exposed error code
   * @return {(Error|RangeError)} The error
   * @private
   */
  createError(ErrorCtor, message, prefix, statusCode, errorCode) {
    this._loop = false;
    this._errored = true;

    const err = new ErrorCtor(
      prefix ? `Invalid WebSocket frame: ${message}` : message
    );

    Error.captureStackTrace(err, this.createError);
    err.code = errorCode;
    err[kStatusCode] = statusCode;
    return err;
  }
}

module.exports = Receiver;

},
"./sender": function (module, exports, require) {
/* eslint no-unused-vars: ["error", { "varsIgnorePattern": "^Duplex" }] */

'use strict';

const { Duplex } = require('stream');
const { randomFillSync } = require('crypto');
const {
  types: { isUint8Array }
} = require('util');

const PerMessageDeflate = require('./permessage-deflate');
const { EMPTY_BUFFER, kWebSocket, NOOP } = require('./constants');
const { isBlob, isValidStatusCode } = require('./validation');
const { mask: applyMask, toBuffer } = require('./buffer-util');

const kByteLength = Symbol('kByteLength');
const maskBuffer = Buffer.alloc(4);
const RANDOM_POOL_SIZE = 8 * 1024;
let randomPool;
let randomPoolPointer = RANDOM_POOL_SIZE;

const DEFAULT = 0;
const DEFLATING = 1;
const GET_BLOB_DATA = 2;

/**
 * HyBi Sender implementation.
 */
class Sender {
  /**
   * Creates a Sender instance.
   *
   * @param {Duplex} socket The connection socket
   * @param {Object} [extensions] An object containing the negotiated extensions
   * @param {Function} [generateMask] The function used to generate the masking
   *     key
   */
  constructor(socket, extensions, generateMask) {
    this._extensions = extensions || {};

    if (generateMask) {
      this._generateMask = generateMask;
      this._maskBuffer = Buffer.alloc(4);
    }

    this._socket = socket;

    this._firstFragment = true;
    this._compress = false;

    this._bufferedBytes = 0;
    this._queue = [];
    this._state = DEFAULT;
    this.onerror = NOOP;
    this[kWebSocket] = undefined;
  }

  /**
   * Frames a piece of data according to the HyBi WebSocket protocol.
   *
   * @param {(Buffer|String)} data The data to frame
   * @param {Object} options Options object
   * @param {Boolean} [options.fin=false] Specifies whether or not to set the
   *     FIN bit
   * @param {Function} [options.generateMask] The function used to generate the
   *     masking key
   * @param {Boolean} [options.mask=false] Specifies whether or not to mask
   *     `data`
   * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
   *     key
   * @param {Number} options.opcode The opcode
   * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
   *     modified
   * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
   *     RSV1 bit
   * @return {(Buffer|String)[]} The framed data
   * @public
   */
  static frame(data, options) {
    let mask;
    let merge = false;
    let offset = 2;
    let skipMasking = false;

    if (options.mask) {
      mask = options.maskBuffer || maskBuffer;

      if (options.generateMask) {
        options.generateMask(mask);
      } else {
        if (randomPoolPointer === RANDOM_POOL_SIZE) {
          /* istanbul ignore else  */
          if (randomPool === undefined) {
            //
            // This is lazily initialized because server-sent frames must not
            // be masked so it may never be used.
            //
            randomPool = Buffer.alloc(RANDOM_POOL_SIZE);
          }

          randomFillSync(randomPool, 0, RANDOM_POOL_SIZE);
          randomPoolPointer = 0;
        }

        mask[0] = randomPool[randomPoolPointer++];
        mask[1] = randomPool[randomPoolPointer++];
        mask[2] = randomPool[randomPoolPointer++];
        mask[3] = randomPool[randomPoolPointer++];
      }

      skipMasking = (mask[0] | mask[1] | mask[2] | mask[3]) === 0;
      offset = 6;
    }

    let dataLength;

    if (typeof data === 'string') {
      if (
        (!options.mask || skipMasking) &&
        options[kByteLength] !== undefined
      ) {
        dataLength = options[kByteLength];
      } else {
        data = Buffer.from(data);
        dataLength = data.length;
      }
    } else {
      dataLength = data.length;
      merge = options.mask && options.readOnly && !skipMasking;
    }

    let payloadLength = dataLength;

    if (dataLength >= 65536) {
      offset += 8;
      payloadLength = 127;
    } else if (dataLength > 125) {
      offset += 2;
      payloadLength = 126;
    }

    const target = Buffer.allocUnsafe(merge ? dataLength + offset : offset);

    target[0] = options.fin ? options.opcode | 0x80 : options.opcode;
    if (options.rsv1) target[0] |= 0x40;

    target[1] = payloadLength;

    if (payloadLength === 126) {
      target.writeUInt16BE(dataLength, 2);
    } else if (payloadLength === 127) {
      target[2] = target[3] = 0;
      target.writeUIntBE(dataLength, 4, 6);
    }

    if (!options.mask) {
      return dataLength ? [target, data] : [target];
    }

    target[1] |= 0x80;
    target[offset - 4] = mask[0];
    target[offset - 3] = mask[1];
    target[offset - 2] = mask[2];
    target[offset - 1] = mask[3];

    if (!dataLength) return [target];
    if (skipMasking) return [target, data];

    if (merge) {
      applyMask(data, mask, target, offset, dataLength);
      return [target];
    }

    applyMask(data, mask, data, 0, dataLength);
    return [target, data];
  }

  /**
   * Sends a close message to the other peer.
   *
   * @param {Number} [code] The status code component of the body
   * @param {(String|Buffer)} [data] The message component of the body
   * @param {Boolean} [mask=false] Specifies whether or not to mask the message
   * @param {Function} [cb] Callback
   * @public
   */
  close(code, data, mask, cb) {
    let buf;

    if (code === undefined) {
      buf = EMPTY_BUFFER;
    } else if (typeof code !== 'number' || !isValidStatusCode(code)) {
      throw new TypeError('First argument must be a valid error code number');
    } else if (data === undefined || !data.length) {
      buf = Buffer.allocUnsafe(2);
      buf.writeUInt16BE(code, 0);
    } else {
      const length = Buffer.byteLength(data);

      if (length > 123) {
        throw new RangeError('The message must not be greater than 123 bytes');
      }

      buf = Buffer.allocUnsafe(2 + length);
      buf.writeUInt16BE(code, 0);

      if (typeof data === 'string') {
        buf.write(data, 2);
      } else if (isUint8Array(data)) {
        buf.set(data, 2);
      } else {
        throw new TypeError('Second argument must be a string or a Uint8Array');
      }
    }

    const options = {
      [kByteLength]: buf.length,
      fin: true,
      generateMask: this._generateMask,
      mask,
      maskBuffer: this._maskBuffer,
      opcode: 0x08,
      readOnly: false,
      rsv1: false
    };

    if (this._state !== DEFAULT) {
      this.enqueue([this.dispatch, buf, false, options, cb]);
    } else {
      this.sendFrame(Sender.frame(buf, options), cb);
    }
  }

  /**
   * Sends a ping message to the other peer.
   *
   * @param {*} data The message to send
   * @param {Boolean} [mask=false] Specifies whether or not to mask `data`
   * @param {Function} [cb] Callback
   * @public
   */
  ping(data, mask, cb) {
    let byteLength;
    let readOnly;

    if (typeof data === 'string') {
      byteLength = Buffer.byteLength(data);
      readOnly = false;
    } else if (isBlob(data)) {
      byteLength = data.size;
      readOnly = false;
    } else {
      data = toBuffer(data);
      byteLength = data.length;
      readOnly = toBuffer.readOnly;
    }

    if (byteLength > 125) {
      throw new RangeError('The data size must not be greater than 125 bytes');
    }

    const options = {
      [kByteLength]: byteLength,
      fin: true,
      generateMask: this._generateMask,
      mask,
      maskBuffer: this._maskBuffer,
      opcode: 0x09,
      readOnly,
      rsv1: false
    };

    if (isBlob(data)) {
      if (this._state !== DEFAULT) {
        this.enqueue([this.getBlobData, data, false, options, cb]);
      } else {
        this.getBlobData(data, false, options, cb);
      }
    } else if (this._state !== DEFAULT) {
      this.enqueue([this.dispatch, data, false, options, cb]);
    } else {
      this.sendFrame(Sender.frame(data, options), cb);
    }
  }

  /**
   * Sends a pong message to the other peer.
   *
   * @param {*} data The message to send
   * @param {Boolean} [mask=false] Specifies whether or not to mask `data`
   * @param {Function} [cb] Callback
   * @public
   */
  pong(data, mask, cb) {
    let byteLength;
    let readOnly;

    if (typeof data === 'string') {
      byteLength = Buffer.byteLength(data);
      readOnly = false;
    } else if (isBlob(data)) {
      byteLength = data.size;
      readOnly = false;
    } else {
      data = toBuffer(data);
      byteLength = data.length;
      readOnly = toBuffer.readOnly;
    }

    if (byteLength > 125) {
      throw new RangeError('The data size must not be greater than 125 bytes');
    }

    const options = {
      [kByteLength]: byteLength,
      fin: true,
      generateMask: this._generateMask,
      mask,
      maskBuffer: this._maskBuffer,
      opcode: 0x0a,
      readOnly,
      rsv1: false
    };

    if (isBlob(data)) {
      if (this._state !== DEFAULT) {
        this.enqueue([this.getBlobData, data, false, options, cb]);
      } else {
        this.getBlobData(data, false, options, cb);
      }
    } else if (this._state !== DEFAULT) {
      this.enqueue([this.dispatch, data, false, options, cb]);
    } else {
      this.sendFrame(Sender.frame(data, options), cb);
    }
  }

  /**
   * Sends a data message to the other peer.
   *
   * @param {*} data The message to send
   * @param {Object} options Options object
   * @param {Boolean} [options.binary=false] Specifies whether `data` is binary
   *     or text
   * @param {Boolean} [options.compress=false] Specifies whether or not to
   *     compress `data`
   * @param {Boolean} [options.fin=false] Specifies whether the fragment is the
   *     last one
   * @param {Boolean} [options.mask=false] Specifies whether or not to mask
   *     `data`
   * @param {Function} [cb] Callback
   * @public
   */
  send(data, options, cb) {
    const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];
    let opcode = options.binary ? 2 : 1;
    let rsv1 = options.compress;

    let byteLength;
    let readOnly;

    if (typeof data === 'string') {
      byteLength = Buffer.byteLength(data);
      readOnly = false;
    } else if (isBlob(data)) {
      byteLength = data.size;
      readOnly = false;
    } else {
      data = toBuffer(data);
      byteLength = data.length;
      readOnly = toBuffer.readOnly;
    }

    if (this._firstFragment) {
      this._firstFragment = false;
      if (
        rsv1 &&
        perMessageDeflate &&
        perMessageDeflate.params[
          perMessageDeflate._isServer
            ? 'server_no_context_takeover'
            : 'client_no_context_takeover'
        ]
      ) {
        rsv1 = byteLength >= perMessageDeflate._threshold;
      }
      this._compress = rsv1;
    } else {
      rsv1 = false;
      opcode = 0;
    }

    if (options.fin) this._firstFragment = true;

    const opts = {
      [kByteLength]: byteLength,
      fin: options.fin,
      generateMask: this._generateMask,
      mask: options.mask,
      maskBuffer: this._maskBuffer,
      opcode,
      readOnly,
      rsv1
    };

    if (isBlob(data)) {
      if (this._state !== DEFAULT) {
        this.enqueue([this.getBlobData, data, this._compress, opts, cb]);
      } else {
        this.getBlobData(data, this._compress, opts, cb);
      }
    } else if (this._state !== DEFAULT) {
      this.enqueue([this.dispatch, data, this._compress, opts, cb]);
    } else {
      this.dispatch(data, this._compress, opts, cb);
    }
  }

  /**
   * Gets the contents of a blob as binary data.
   *
   * @param {Blob} blob The blob
   * @param {Boolean} [compress=false] Specifies whether or not to compress
   *     the data
   * @param {Object} options Options object
   * @param {Boolean} [options.fin=false] Specifies whether or not to set the
   *     FIN bit
   * @param {Function} [options.generateMask] The function used to generate the
   *     masking key
   * @param {Boolean} [options.mask=false] Specifies whether or not to mask
   *     `data`
   * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
   *     key
   * @param {Number} options.opcode The opcode
   * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
   *     modified
   * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
   *     RSV1 bit
   * @param {Function} [cb] Callback
   * @private
   */
  getBlobData(blob, compress, options, cb) {
    this._bufferedBytes += options[kByteLength];
    this._state = GET_BLOB_DATA;

    blob
      .arrayBuffer()
      .then((arrayBuffer) => {
        if (this._socket.destroyed) {
          const err = new Error(
            'The socket was closed while the blob was being read'
          );

          //
          // `callCallbacks` is called in the next tick to ensure that errors
          // that might be thrown in the callbacks behave like errors thrown
          // outside the promise chain.
          //
          process.nextTick(callCallbacks, this, err, cb);
          return;
        }

        this._bufferedBytes -= options[kByteLength];
        const data = toBuffer(arrayBuffer);

        if (!compress) {
          this._state = DEFAULT;
          this.sendFrame(Sender.frame(data, options), cb);
          this.dequeue();
        } else {
          this.dispatch(data, compress, options, cb);
        }
      })
      .catch((err) => {
        //
        // `onError` is called in the next tick for the same reason that
        // `callCallbacks` above is.
        //
        process.nextTick(onError, this, err, cb);
      });
  }

  /**
   * Dispatches a message.
   *
   * @param {(Buffer|String)} data The message to send
   * @param {Boolean} [compress=false] Specifies whether or not to compress
   *     `data`
   * @param {Object} options Options object
   * @param {Boolean} [options.fin=false] Specifies whether or not to set the
   *     FIN bit
   * @param {Function} [options.generateMask] The function used to generate the
   *     masking key
   * @param {Boolean} [options.mask=false] Specifies whether or not to mask
   *     `data`
   * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
   *     key
   * @param {Number} options.opcode The opcode
   * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
   *     modified
   * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
   *     RSV1 bit
   * @param {Function} [cb] Callback
   * @private
   */
  dispatch(data, compress, options, cb) {
    if (!compress) {
      this.sendFrame(Sender.frame(data, options), cb);
      return;
    }

    const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];

    this._bufferedBytes += options[kByteLength];
    this._state = DEFLATING;
    perMessageDeflate.compress(data, options.fin, (_, buf) => {
      if (this._socket.destroyed) {
        const err = new Error(
          'The socket was closed while data was being compressed'
        );

        callCallbacks(this, err, cb);
        return;
      }

      this._bufferedBytes -= options[kByteLength];
      this._state = DEFAULT;
      options.readOnly = false;
      this.sendFrame(Sender.frame(buf, options), cb);
      this.dequeue();
    });
  }

  /**
   * Executes queued send operations.
   *
   * @private
   */
  dequeue() {
    while (this._state === DEFAULT && this._queue.length) {
      const params = this._queue.shift();

      this._bufferedBytes -= params[3][kByteLength];
      Reflect.apply(params[0], this, params.slice(1));
    }
  }

  /**
   * Enqueues a send operation.
   *
   * @param {Array} params Send operation parameters.
   * @private
   */
  enqueue(params) {
    this._bufferedBytes += params[3][kByteLength];
    this._queue.push(params);
  }

  /**
   * Sends a frame.
   *
   * @param {(Buffer | String)[]} list The frame to send
   * @param {Function} [cb] Callback
   * @private
   */
  sendFrame(list, cb) {
    if (list.length === 2) {
      this._socket.cork();
      this._socket.write(list[0]);
      this._socket.write(list[1], cb);
      this._socket.uncork();
    } else {
      this._socket.write(list[0], cb);
    }
  }
}

module.exports = Sender;

/**
 * Calls queued callbacks with an error.
 *
 * @param {Sender} sender The `Sender` instance
 * @param {Error} err The error to call the callbacks with
 * @param {Function} [cb] The first callback
 * @private
 */
function callCallbacks(sender, err, cb) {
  if (typeof cb === 'function') cb(err);

  for (let i = 0; i < sender._queue.length; i++) {
    const params = sender._queue[i];
    const callback = params[params.length - 1];

    if (typeof callback === 'function') callback(err);
  }
}

/**
 * Handles a `Sender` error.
 *
 * @param {Sender} sender The `Sender` instance
 * @param {Error} err The error
 * @param {Function} [cb] The first pending callback
 * @private
 */
function onError(sender, err, cb) {
  callCallbacks(sender, err, cb);
  sender.onerror(err);
}

},
"./event-target": function (module, exports, require) {
'use strict';

const { kForOnEventAttribute, kListener } = require('./constants');

const kCode = Symbol('kCode');
const kData = Symbol('kData');
const kError = Symbol('kError');
const kMessage = Symbol('kMessage');
const kReason = Symbol('kReason');
const kTarget = Symbol('kTarget');
const kType = Symbol('kType');
const kWasClean = Symbol('kWasClean');

/**
 * Class representing an event.
 */
class Event {
  /**
   * Create a new `Event`.
   *
   * @param {String} type The name of the event
   * @throws {TypeError} If the `type` argument is not specified
   */
  constructor(type) {
    this[kTarget] = null;
    this[kType] = type;
  }

  /**
   * @type {*}
   */
  get target() {
    return this[kTarget];
  }

  /**
   * @type {String}
   */
  get type() {
    return this[kType];
  }
}

Object.defineProperty(Event.prototype, 'target', { enumerable: true });
Object.defineProperty(Event.prototype, 'type', { enumerable: true });

/**
 * Class representing a close event.
 *
 * @extends Event
 */
class CloseEvent extends Event {
  /**
   * Create a new `CloseEvent`.
   *
   * @param {String} type The name of the event
   * @param {Object} [options] A dictionary object that allows for setting
   *     attributes via object members of the same name
   * @param {Number} [options.code=0] The status code explaining why the
   *     connection was closed
   * @param {String} [options.reason=''] A human-readable string explaining why
   *     the connection was closed
   * @param {Boolean} [options.wasClean=false] Indicates whether or not the
   *     connection was cleanly closed
   */
  constructor(type, options = {}) {
    super(type);

    this[kCode] = options.code === undefined ? 0 : options.code;
    this[kReason] = options.reason === undefined ? '' : options.reason;
    this[kWasClean] = options.wasClean === undefined ? false : options.wasClean;
  }

  /**
   * @type {Number}
   */
  get code() {
    return this[kCode];
  }

  /**
   * @type {String}
   */
  get reason() {
    return this[kReason];
  }

  /**
   * @type {Boolean}
   */
  get wasClean() {
    return this[kWasClean];
  }
}

Object.defineProperty(CloseEvent.prototype, 'code', { enumerable: true });
Object.defineProperty(CloseEvent.prototype, 'reason', { enumerable: true });
Object.defineProperty(CloseEvent.prototype, 'wasClean', { enumerable: true });

/**
 * Class representing an error event.
 *
 * @extends Event
 */
class ErrorEvent extends Event {
  /**
   * Create a new `ErrorEvent`.
   *
   * @param {String} type The name of the event
   * @param {Object} [options] A dictionary object that allows for setting
   *     attributes via object members of the same name
   * @param {*} [options.error=null] The error that generated this event
   * @param {String} [options.message=''] The error message
   */
  constructor(type, options = {}) {
    super(type);

    this[kError] = options.error === undefined ? null : options.error;
    this[kMessage] = options.message === undefined ? '' : options.message;
  }

  /**
   * @type {*}
   */
  get error() {
    return this[kError];
  }

  /**
   * @type {String}
   */
  get message() {
    return this[kMessage];
  }
}

Object.defineProperty(ErrorEvent.prototype, 'error', { enumerable: true });
Object.defineProperty(ErrorEvent.prototype, 'message', { enumerable: true });

/**
 * Class representing a message event.
 *
 * @extends Event
 */
class MessageEvent extends Event {
  /**
   * Create a new `MessageEvent`.
   *
   * @param {String} type The name of the event
   * @param {Object} [options] A dictionary object that allows for setting
   *     attributes via object members of the same name
   * @param {*} [options.data=null] The message content
   */
  constructor(type, options = {}) {
    super(type);

    this[kData] = options.data === undefined ? null : options.data;
  }

  /**
   * @type {*}
   */
  get data() {
    return this[kData];
  }
}

Object.defineProperty(MessageEvent.prototype, 'data', { enumerable: true });

/**
 * This provides methods for emulating the `EventTarget` interface. It's not
 * meant to be used directly.
 *
 * @mixin
 */
const EventTarget = {
  /**
   * Register an event listener.
   *
   * @param {String} type A string representing the event type to listen for
   * @param {(Function|Object)} handler The listener to add
   * @param {Object} [options] An options object specifies characteristics about
   *     the event listener
   * @param {Boolean} [options.once=false] A `Boolean` indicating that the
   *     listener should be invoked at most once after being added. If `true`,
   *     the listener would be automatically removed when invoked.
   * @public
   */
  addEventListener(type, handler, options = {}) {
    for (const listener of this.listeners(type)) {
      if (
        !options[kForOnEventAttribute] &&
        listener[kListener] === handler &&
        !listener[kForOnEventAttribute]
      ) {
        return;
      }
    }

    let wrapper;

    if (type === 'message') {
      wrapper = function onMessage(data, isBinary) {
        const event = new MessageEvent('message', {
          data: isBinary ? data : data.toString()
        });

        event[kTarget] = this;
        callListener(handler, this, event);
      };
    } else if (type === 'close') {
      wrapper = function onClose(code, message) {
        const event = new CloseEvent('close', {
          code,
          reason: message.toString(),
          wasClean: this._closeFrameReceived && this._closeFrameSent
        });

        event[kTarget] = this;
        callListener(handler, this, event);
      };
    } else if (type === 'error') {
      wrapper = function onError(error) {
        const event = new ErrorEvent('error', {
          error,
          message: error.message
        });

        event[kTarget] = this;
        callListener(handler, this, event);
      };
    } else if (type === 'open') {
      wrapper = function onOpen() {
        const event = new Event('open');

        event[kTarget] = this;
        callListener(handler, this, event);
      };
    } else {
      return;
    }

    wrapper[kForOnEventAttribute] = !!options[kForOnEventAttribute];
    wrapper[kListener] = handler;

    if (options.once) {
      this.once(type, wrapper);
    } else {
      this.on(type, wrapper);
    }
  },

  /**
   * Remove an event listener.
   *
   * @param {String} type A string representing the event type to remove
   * @param {(Function|Object)} handler The listener to remove
   * @public
   */
  removeEventListener(type, handler) {
    for (const listener of this.listeners(type)) {
      if (listener[kListener] === handler && !listener[kForOnEventAttribute]) {
        this.removeListener(type, listener);
        break;
      }
    }
  }
};

module.exports = {
  CloseEvent,
  ErrorEvent,
  Event,
  EventTarget,
  MessageEvent
};

/**
 * Call an event listener
 *
 * @param {(Function|Object)} listener The listener to call
 * @param {*} thisArg The value to use as `this`` when calling the listener
 * @param {Event} event The event to pass to the listener
 * @private
 */
function callListener(listener, thisArg, event) {
  if (typeof listener === 'object' && listener.handleEvent) {
    listener.handleEvent.call(listener, event);
  } else {
    listener.call(thisArg, event);
  }
}

}
};
const cache = new Map();
function load(id) {
  if (!Object.hasOwn(factories,id)) return require(id);
  if (!cache.has(id)) {
    const entry = {exports:{}};
    cache.set(id,entry);
    factories[id](entry,entry.exports,load);
  }
  return cache.get(id).exports;
}
module.exports = load('./websocket-server');

},
"./lab.cjs":function(module,require){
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

},
"./simulator.cjs":function(module,require){
"use strict";

const initial = Object.freeze({scenario:"rotating",stocks:8,seed:42,volatilityBps:2,trendBps:2.5,spreadBps:6,periodSec:70});
const limits={stocks:[1,180],seed:[1,10000000],volatilityBps:[0,100],trendBps:[0,100],spreadBps:[0.1,200],periodSec:[5,600]};
const scenarios=["rotating","rise","range","reversal","fall"];
function createSimulator(clock=Date.now){
  let config={...initial}, started=clock(), frozenAt=null, mid=[], step=0, randomState=0, quotes=[];
  const random=()=>{randomState=(Math.imul(1664525,randomState)+1013904223)>>>0;return randomState/4294967296;};
  const names=["אופק","שקד","תמר","אביב","סער","ארז","גל","מור"];
  function name(i){return "דמה · "+names[i%names.length]+" "+(i+1);}
  function refresh(move){
    const leader=Math.floor(step/config.periodSec)%config.stocks;
    const scale=config.trendBps/10000,noise=config.volatilityBps/10000;
    quotes=mid.map((price,i)=>{
      const phase=(step+i*11)%config.periodSec;
      const direction=config.scenario==="rise"?0.5+(i%4)/4:config.scenario==="fall"?-1:config.scenario==="range"?0:
        config.scenario==="reversal"?(phase<config.periodSec*0.6?1:-1.8):i===leader?1:-0.06;
      if(move)mid[i]=Math.min(1000000,Math.max(1,price*(1+direction*scale+(random()*2-1)*noise)));
      const ag=Math.round(mid[i]*100),half=Math.max(1,Math.round(ag*config.spreadBps/20000));
      return {Key:900000+i,LastKnownRate:ag,BuyLimit1:Math.max(1,ag-half),SellLimit1:ag+half,
        BuyVolume1:100+Math.floor(random()*4900),SellVolume1:100+Math.floor(random()*4900)};
    });
  }
  function reset(){started=clock();frozenAt=null;step=0;randomState=config.seed;
    mid=Array.from({length:config.stocks},(_,i)=>10+i*1.75);refresh(false);}
  function set(changes){
    if(!changes || typeof changes!=="object" || Array.isArray(changes))throw Error("Invalid simulator settings");
    for(const [k,v] of Object.entries(changes)){
      if(k==="scenario"){if(!scenarios.includes(v))throw Error("Unknown scenario");continue;}
      if(!Object.hasOwn(limits,k)||!Number.isFinite(v)||v<limits[k][0]||v>limits[k][1]||
          (["stocks","seed","periodSec"].includes(k)&&!Number.isInteger(v)))throw Error("Invalid simulator setting: "+k);
    }
    config={...config,...changes};reset();return state();
  }
  function tick(){
    if(frozenAt!==null)return;
    const due=Math.floor((clock()-started)/1000);
    // Skip idle wall time after the simulator was left closed for a long period.
    if(due-step>120)started=clock()-step*1000;
    else while(step<due){step++;refresh(true);}
  }
  function pause(value){if(value && frozenAt===null){tick();frozenAt=clock();}
    else if(!value && frozenAt!==null){started+=clock()-frozenAt;frozenAt=null;}}
  function state(){tick();return {config:{...config},step,paused:frozenAt!==null,
    quotes:quotes.map((r,i)=>({name:name(i),...r}))};}
  function api(url){
    tick();
    if(url.pathname==="/lti/lti-app/api/MarketFast/MapHeat2"){
      const size=Math.max(1,Number(url.searchParams.get("pageCount"))||1);
      return {data:{MapHeat:{recordCount:quotes.length,records:quotes.slice(0,size).map((r,i)=>({PaperId:r.Key,PaperName:name(i)}))}}};
    }
    if(url.pathname==="/lti/lti-app/api/SecuritiesFast/GetSecuritiesData"){
      const ids=new Set((url.searchParams.get("securityIds")??"").split(","));
      return {data:{SecuritiesData:{Table:{AsOfDate:new Date(started+step*1000).toISOString(),Security:quotes.filter(r=>ids.has(String(r.Key)))}}}};
    }
    return null;
  }
  reset();return {set,state,api,pause};
}
module.exports={createSimulator};

},
"./research.cjs":function(module,require){
"use strict";
const fs=require("node:fs");
const path=require("node:path");
const readline=require("node:readline");
const {setImmediate:yieldLoop}=require("node:timers/promises");
const {account}=require("./lab.cjs");

async function* recordedBatches(file){
  const input=fs.createReadStream(file);
  const lines=readline.createInterface({input,crlfDelay:Infinity});
  try{for await(const line of lines){if(!line.trim())continue;const row=JSON.parse(line);if(row.type==="quotes")yield row.batch;}}
  finally{lines.close();input.destroy();}
}
function recordings(dir,current){
  if(!dir||!fs.existsSync(dir))return [];
  return fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isFile()&&/^\d{4}-[\w.-]+\.jsonl$/.test(e.name)&&e.name!==current).map(e=>e.name).sort().reverse();
}
async function replay({dir,current,recording,id,start,count,profiles}){
  if(!recordings(dir,current).includes(recording))throw Error("Choose a completed recording listed by list_recordings");
  if(!Number.isSafeInteger(start)||start<1||!Number.isSafeInteger(count)||count<2||count>5000)throw Error("Invalid window: start >= 1, count 2–5000");
  const config=profiles.find(p=>p.id===id)?.parameters;
  if(!config)throw Error("Unknown profile");
  const candidate=account(config),control=account(profiles.find(p=>p.id==="balanced").parameters);
  let i=0,samples=0,firstMs=null,lastMs=null;
  for await(const batch of recordedBatches(path.join(dir,recording))){
    if(++i<start)continue;
    firstMs??=batch.timeMs;lastMs=batch.timeMs;candidate.ingest(batch);control.ingest(batch);samples++;
    if(samples===count)break;
    if(samples%16===0)await yieldLoop();
  }
  if(samples<2)throw Error("Fewer than two samples available in this window");
  const a=candidate.metrics(),b=control.metrics();
  return {recording,id,start,samples,firstMs,lastMs,parameters:config,candidate:a,control:b,
    deltaNis:a.netNis===null||b.netNis===null?null:a.netNis-b.netNis};
}
module.exports={recordedBatches,recordings,replay};

},
"./advisor.cjs":function(module,require){
"use strict";
const {ranges}=require("./lab.cjs");

// Optional local model. Each suggestion becomes a forward-only shadow trial.
// The MCP client or dashboard controls activation.
function createAdvisor(model,request=fetch) {
  let busy=false,lastReview=0,lastMessage=null;
  async function review(count, profiles, current, propose) {
    if(!model||busy||count-lastReview<60||profiles.length>=15)return;
    lastReview=count;busy=true;
    try{
      const summary=profiles.map(p=>({id:p.id,settings:p.parameters,observations:p.result.count,
        trades:p.result.closed,netNis:p.result.netNis,drawdownNis:p.result.drawdownNis,exits:p.result.exits,pairedDelta:p.forwardDeltaNis}));
      const response=await request("http://127.0.0.1:11434/api/chat",{
        method:"POST",signal:AbortSignal.timeout(45000),headers:{"Content-Type":"application/json"},
        body:JSON.stringify({model,stream:false,format:"json",messages:[
          {role:"system",content:"Propose one testable paper-trading hypothesis or return {} to wait for evidence. Return only JSON with base, parameters and reason (under 240 characters). Use only supplied ranking/exit settings. All three positive weights must sum to 1. Seek positive net results including losses, fees, drawdown and coverage. Do not claim certainty."},
          {role:"user",content:JSON.stringify({current,ranges,profiles:summary})}]})
      });
      if(!response.ok)throw Error("HTTP "+response.status);
      const idea=JSON.parse((await response.json()).message.content);
      if(!Object.keys(idea).length){lastMessage="המודל ממתין לעוד תצפיות";return;}
      const id="ai-"+count;
      await propose({id,base:idea.base,parameters:idea.parameters,reason:idea.reason});
      lastMessage="נפתח ניסוי "+id;
    }catch(e){lastMessage="הצעת המודל לא התקבלה · "+e.message;}
    finally{busy=false;}
  }
  return {review,status:()=>({enabled:!!model,model:model??null,busy,lastReview,lastMessage})};
}
module.exports={createAdvisor};

},
"./local.cjs":function(module,require){
"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const {randomBytes, timingSafeEqual} = require("node:crypto");
const {createLab, ranges} = require("./lab.cjs");
const {demoBatches, fromExperiment005Cycle, readRecording, DEFAULTS} = require("./engine.js");

const LEUMI = "https://hb2.bankleumi.co.il";
const PORT = 18765;
const WebSocketServer=require("./vendor/ws.cjs");
const {recordedBatches,recordings,replay:evaluate}=require("./research.cjs");
const {createAdvisor}=require("./advisor.cjs");
const {createSimulator}=require("./simulator.cjs");
const {collector,dashboard,simulator,styles}=require("./assets.cjs");
const protocol = "2025-11-25";
const str = {type:"string"};
const object = (properties = {}, required = []) => ({type:"object",properties,required,additionalProperties:false});
const parameters = object(Object.fromEntries(Object.entries(ranges).map(([k,[minimum,maximum]]) =>
  [k,{type:(k.endsWith("Ms") || k==="minUpSteps" || maximum===1) ? "integer" : "number",minimum,maximum}])));
const tools = [
  ["market_status","Read feed health, the active paper account, recent trades and profile changes.", object(), true],
  ["market_leaders","Inspect ranked quotes and explanations for one profile.",object({id:str,limit:{type:"integer",minimum:1,maximum:100},offset:{type:"integer",minimum:0},query:str}),true],
  ["compare_profiles","Compare paper accounts after fees. Each new profile has a control starting on its first future tick.",object(),true],
  ["create_profile","Start testing a new ranking hypothesis on future quotes. Weights must sum to one.",object({id:str,base:str,parameters,reason:str},["id","base","parameters","reason"]),false],
  ["list_recordings","List earlier local session recordings for replay.",object(),true],
  ["research_replay","Evaluate one frozen profile against balanced on a chosen chronological slice of a previous recording.",object({recording:str,id:str,start:{type:"integer",minimum:1},count:{type:"integer",minimum:2,maximum:5000}},["recording","id","start","count"]),true],
  ["profile_schema","Available numeric profile settings, their valid ranges and defaults, and common portfolio assumptions.",object(),true],
  ["trade_log","Recent signals and outcomes in the active account or one shadow profile.",object({id:str}),true],
  ["quote_history","Latest 180 samples for a security, with receipt times.",object({securityId:str},["securityId"]),true],
  ["archive_profile","Finish an inactive challenger and release a research slot. Its final comparison is recorded.",object({id:str,reason:str},["id","reason"]),false],
  ["feed_control","Pause or resume collection and paper evaluation.",object({paused:{type:"boolean"}},["paused"]),false],
  ["activate_profile","Use this ranking for future entries in the running paper account. Existing trades keep their original attribution.",object({id:str,reason:str},["id","reason"]),false]
].map(([name,description,inputSchema,readOnlyHint]) => ({name,description,inputSchema,annotations:{readOnlyHint,destructiveHint:false,openWorldHint:false}}));

function sameSecret(given, expected) {
  return typeof given === "string" && given.length === expected.length &&
    Buffer.byteLength(given) === Buffer.byteLength(expected) && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
function createService({demo = false, source = demo ? "demo" : "leumi", dir=null, current=null, rotateRecord=null, profileStore=null, model=null, writeRecord = () => {}, token = randomBytes(20).toString("hex")} = {}) {
  let lab = createLab();
  const sim=createSimulator();
  const advisor=createAdvisor(model);
  if(profileStore && fs.existsSync(profileStore)){
    const saved=JSON.parse(fs.readFileSync(profileStore,"utf8"));
    for(const definition of saved.profiles)lab.propose(definition);
    lab.activate({id:saved.selected,reason:"הפרופיל נשמר מההרצה הקודמת"});
  }
  function saveProfiles(){
    if(!profileStore)return;
    const temp=profileStore+"."+process.pid+".tmp";
    fs.writeFileSync(temp,JSON.stringify(lab.definitions()),{mode:0o600});fs.renameSync(temp,profileStore);
  }
  let sourceLocked=source!=="leumi", evaluating=false;
  let received = null, peer = null, paused = false, feedError = null;
  function status() {return {...lab.status(),source,sourceLocked,advisor:advisor.status(),lastReceivedAt:received,connected:!!peer,paused,feedError};}
  function ingest(batch) {
    if(paused)return;
    lab.ingest(batch);
    writeRecord({type:"quotes",batch});
    received = Date.now();
    const state=lab.status();
    if (state.count%60===0){
      const profiles=lab.comparison();writeRecord({type:"sample-summary",status:status(),profiles});
      void advisor.review(state.count,profiles,state.selected,args=>toolCall("create_profile",args));
    }
  }
  async function toolCall(name,args) {
    const spec = tools.find(t => t.name === name);
    if (!spec || !args || Array.isArray(args) || typeof args !== "object" ||
        Object.keys(args).some(k=>!Object.hasOwn(spec.inputSchema.properties,k)) ||
        spec.inputSchema.required.some(k=>!Object.hasOwn(args,k))) throw Error("Invalid tool or arguments");
    if (name === "market_status") return status();
    if (name === "market_leaders") return {rows:lab.leaders(args.id,args.limit,args.offset,args.query)};
    if (name === "compare_profiles") return {source,profiles:lab.comparison()};
    if(name==="list_recordings")return {recordings:recordings(dir,current)};
    if(name==="research_replay"){
      if(evaluating)throw Error("Another replay is running");evaluating=true;
      try{return await evaluate({dir,current,...args,profiles:lab.comparison()});}finally{evaluating=false;}
    }
    if(name==="trade_log")return {events:lab.journal(args.id)};
    if(name==="quote_history")return {samples:lab.samples(args.securityId)};
    if(name==="profile_schema")return {defaults:DEFAULTS,ranges,pricing:"LAST",common:{budgetNis:DEFAULTS.budgetNis,feeRate:DEFAULTS.feeRate,minFeeNis:DEFAULTS.minFeeNis}};
    if(name==="feed_control"){
      if(typeof args.paused!=="boolean")throw Error("paused must be boolean");
      paused=args.paused;if(peer)peer.send(JSON.stringify({type:"control",paused}));
      writeRecord({type:"feed_control",paused,at:Date.now()});return {paused};
    }
    const change = name==="archive_profile" ? lab.archive(args) : name === "create_profile" ? lab.propose(args) : lab.activate(args);
    saveProfiles();writeRecord({type:name,args,change,at:Date.now()});
    return change;
  }
  async function rpc(msg) {
    const id = msg?.id ?? null;
    const error = (code,message) => ({jsonrpc:"2.0",id,error:{code,message}});
    if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return error(-32600,"Invalid Request");
    if (msg.id === undefined) return null;
    let result;
    switch (msg.method) {
      case "initialize": result={protocolVersion: ["2025-03-26","2025-06-18",protocol].includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : protocol,
        capabilities:{tools:{listChanged:false}},serverInfo:{name:"market-flow-v3",version:"3.1.0"},instructions:"Read profile_schema, compare_profiles and market_status. Record a hypothesis with create_profile and evaluate on new samples next to its paired reference. Use research_replay on chronological windows of separate sessions. Compare net P&L, drawdown, target/timeout/stop counts and coverage before activate_profile. LAST fills are hypothetical."};break;
      case "ping": result={};break;
      case "tools/list": result={tools};break;
      case "tools/call":
        try {const data=await toolCall(msg.params?.name,msg.params?.arguments??{});
          result={content:[{type:"text",text:JSON.stringify(data)}]};}
        catch(e){result={isError:true,content:[{type:"text",text:e.message}]};}break;
      default:return error(-32601,"Method not found");
    }
    return {jsonrpc:"2.0",id,result};
  }
  const server=http.createServer(async(req,res)=>{
    const send=(code,data,kind="application/json")=>{res.writeHead(code,{"Content-Type":kind+"; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});res.end(data==null?"":kind==="text/html"?data:JSON.stringify(data));};
    const host="127.0.0.1:"+server.address().port, origin=req.headers.origin, url=req.url;
    if (req.headers.host!==host) return send(403,{error:"Use the loopback address"});
    if(origin && origin!=="http://"+host) return send(403,{error:"Unexpected origin"});
    res.setHeader("Cross-Origin-Resource-Policy","same-origin");
    const address=new URL(url,"http://"+host);
    if(req.method==="GET" && url==="/simulator")return send(200,simulator,"text/html");
    if(req.method==="GET" && url==="/style.css"){res.writeHead(200,{"Content-Type":"text/css; charset=utf-8"});return res.end(styles);}
    if(req.method==="GET" && url==="/sim-state")return send(200,{...sim.state(),connected:source==="simulator"&&!!peer,received:source==="simulator"?lab.status().count:0});
    if(req.method==="GET" && address.pathname.startsWith("/lti/")){const result=sim.api(address);return send(result?200:404,result);}
    if(req.method==="GET" && (url==="/collector" || url==="/sim-feed.js")){
      if(req.headers["sec-fetch-site"]==="cross-site")return send(403);
      res.writeHead(200,{"Content-Type":(url==="/collector"?"text/plain":"application/javascript")+"; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
      return res.end(collector.replaceAll("__MARKET_FLOW_PAIR_KEY__",token));
    }
    if (req.method==="GET" && url==="/") return send(200,dashboard,"text/html");
    if (req.method==="GET" && url==="/status") return send(200,{...status(),profiles:lab.comparison()});
    if (url!=="/mcp" && url!=="/sim-settings") return send(404,{error:"Unknown route"});
    if (req.method!=="POST") {res.setHeader("Allow","POST");return send(405);}
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]??"")) return send(415);
    let bytes=0;const chunks=[];
    try {
      for await(const chunk of req){bytes+=chunk.length;if(bytes>1024*1024)return send(413);chunks.push(chunk);}
      let body;
      try{body=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{return send(400,{jsonrpc:"2.0",id:null,error:{code:-32700,message:"Parse error"}});}
      if(url==="/sim-settings"){
        if(peer && source==="simulator")return send(409,{error:"עצור שידור לפני שינוי תרחיש"});
        const next=sim.set(body);
        if(source==="simulator" && lab.status().count){
          writeRecord({type:"end-scenario",status:status(),profiles:lab.comparison()});
          const previous=lab.definitions();lab=createLab();
          for(const definition of previous.profiles)lab.propose(definition);
          lab.activate({id:previous.selected,reason:"תחילת תרחיש חדש"});
          received=null;paused=false;feedError=null;
          if(rotateRecord)current=rotateRecord();
        }
        writeRecord({type:"simulator-settings",config:next.config,at:Date.now()});
        return send(200,next);
      }
      const reply=await rpc(body);return send(reply?200:202,reply);
    } catch(e){return send(400,{error:e.message});}
  });
  const wss=new WebSocketServer({noServer:true,maxPayload:1024*1024,perMessageDeflate:false});
  server.on("upgrade",(req,socket,head)=>{
    const host="127.0.0.1:"+server.address().port;
    const incoming=req.headers.origin===LEUMI?"leumi":req.headers.origin==="http://"+host?"simulator":null;
    if(!incoming || (sourceLocked && incoming!==source) || req.url!=="/feed" || req.headers.host!==host){
      return socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    }
    wss.handleUpgrade(req,socket,head,ws=>wss.emit("connection",ws,incoming));
  });
  wss.on("connection",(ws,incoming)=>{
    const timer=setTimeout(()=>ws.close(1008,"pairing timeout"),5000);
    let seq=0;
    ws.on("error",()=>{});
    ws.on("close",()=>{clearTimeout(timer);if(peer===ws)peer=null;});
    ws.on("message",(data,binary)=>{
      try {
        if(binary)throw Error("Expected JSON text");
        const msg=JSON.parse(data);
        if(peer!==ws){
          if(peer || (sourceLocked && source!==incoming) || msg.type!=="pair" || !sameSecret(msg.key,token))return ws.close(1008,"pairing refused");
          peer=ws;source=incoming;sourceLocked=true;clearTimeout(timer);feedError=null;writeRecord({type:"source",source,at:Date.now()});
          return ws.send(JSON.stringify({type:"ready",paused}));
        }
        if(msg.type==="source-error"){feedError=String(msg.error).slice(0,150);return;}
        if(msg.type!=="quotes" || msg.seq!==seq+1 || !Number.isFinite(msg.timeOrigin) || !Array.isArray(msg.cycle?.samples) || msg.cycle.samples.length>1000)
          throw Error("Invalid feed sequence or quote payload");
        if(!paused){
          const names=new Map(msg.cycle.samples.map(s=>[String(s.securityId),String(s.name??s.securityId).slice(0,120)]));
          const batch=fromExperiment005Cycle(msg.cycle,names);
          batch.timeMs+=msg.timeOrigin;
          for(const q of batch.quotes) if(q.observedMs!==null)q.observedMs+=msg.timeOrigin;
          ingest(batch);
        }
        seq=msg.seq;ws.send(JSON.stringify({type:"ack",seq}));
      }catch(e){feedError=e.message;ws.send(JSON.stringify({type:"error",message:feedError}));ws.close(1008,"invalid feed");}
    });
  });
  return {server,token,get lab(){return lab;},ingest,status,disconnect:()=>{for(const client of wss.clients)client.terminate();wss.close();}};
}

function startLocal(args = process.argv.slice(2)) {
  const replay=args.length===2 && args[0]==="--replay";
  if(!replay && !(args.length===0 || args.length===1 && ["--demo","--sim"].includes(args[0])))throw Error("Usage: node market-flow-v3.js [--sim | --demo | --replay FILE]");
  const demo=args.includes("--demo"), source=replay?"replay":demo?"demo":args.includes("--sim")?"simulator":"leumi",dir=path.resolve("market-flow-runs");
  fs.mkdirSync(dir,{recursive:true});
  const newFile=()=>path.join(dir,new Date().toISOString().replace(/:/g,"-")+"-"+randomBytes(3).toString("hex")+".jsonl");
  let file=newFile();
  const writeRecord=data=>fs.appendFileSync(file,JSON.stringify(data)+"\n",{mode:0o600});
  let feed;
  if(replay){
    const filename=path.resolve(args[1]);fs.accessSync(filename,fs.constants.R_OK);
    if(filename.endsWith(".jsonl"))feed=recordedBatches(filename);
    else {
      if(fs.statSync(filename).size>64*1024*1024)throw Error("Use JSONL for recordings over 64 MB");
      feed=readRecording(JSON.parse(fs.readFileSync(filename,"utf8")));
    }
  }
  const service=createService({demo,source,dir,current:path.basename(file),rotateRecord:()=>{file=newFile();writeRecord({type:"start",source:"simulator",at:Date.now()});return path.basename(file);},profileStore:path.join(dir,"profiles.json"),model:process.env.MARKETFLOW_OLLAMA_MODEL,writeRecord});
  let timer;
  service.server.on("error",err=>{console.error(err.message);process.exitCode=1;clearInterval(timer);});
  service.server.listen(PORT,"127.0.0.1",()=>{
    console.log("Dashboard: http://127.0.0.1:"+PORT+"\nMCP: http://127.0.0.1:"+PORT+"/mcp\nSession: "+file);
    writeRecord({type:"start",source,at:Date.now()});
    if(demo || replay){
      const it=feed??demoBatches().values();let busy=false;
      const tick=async()=>{if(busy||service.status().paused)return;busy=true;
        try{const {done,value}=await it.next();if(done){clearInterval(timer);writeRecord({type:"replay-end",profiles:service.lab.comparison()});}
          else service.ingest(value);}
        catch(e){clearInterval(timer);console.error(e.message);}finally{busy=false;}};
      timer=setInterval(tick,1000);void tick();
    }else console.log("Simulator: http://127.0.0.1:"+PORT+"/simulator\nCollector pairing key: "+service.token);
  });
  function close(){service.disconnect();clearInterval(timer);writeRecord({type:"stop",status:service.status(),profiles:service.lab.comparison()});service.server.close();}
  process.once("SIGINT",close);process.once("SIGTERM",close);
}
module.exports={createService,startLocal};
if(require.main===module)startLocal();

}};
const cache=new Map();
function load(id){
if(id==='./assets.cjs')return {collector:"(function(module){\n(function (root, factory) {\n  \"use strict\";\n  const api = factory();\n  if (typeof module !== \"undefined\" && module.exports) module.exports = api;\n  else root.MarketFlowV3LeumiCore = api;\n})(typeof globalThis !== \"undefined\" ? globalThis : this, function () {\n  \"use strict\";\n\n  // Independent P02 implementation: 004 is a reference, not a runtime dependency.\n  const VERSION_ID = \"mfv2-exp005-i10-source-core-v1\";\n  const MAX_UNIVERSE = 561, MAX_GROUP_SIZE = 187, MAX_GROUPS = 3;\n  const MAP_PATH = \"/lti/lti-app/api/MarketFast/MapHeat2\";\n  const SECURITIES_PATH = \"/lti/lti-app/api/SecuritiesFast/GetSecuritiesData\";\n  const OWN = Object.prototype.hasOwnProperty;\n  const FIELD_SPEC = Object.freeze([\n    [\"last\", \"LastKnownRate\", \"price\"],\n    [\"bid1\", \"BuyLimit1\", \"price\"],\n    [\"ask1\", \"SellLimit1\", \"price\"],\n    [\"bidSize1\", \"BuyVolume1\", \"size\"],\n    [\"askSize1\", \"SellVolume1\", \"size\"],\n    [\"dealsDaily\", \"DailyDealsQuantity\", \"count\"],\n    [\"turnoverDaily\", \"DailyTurnover\", \"nonnegative\"],\n    [\"revenueDaily\", \"DailyNISRevenue\", \"nonnegative\"],\n    [\"lastDealVolume\", \"LastDealVolume\", \"nonnegative\"]\n  ].map(spec => Object.freeze(spec)));\n  const SOURCE_TIMES = Object.freeze([\n    [\"lastKnownRateDate\", \"LastKnownRateDate\"],\n    [\"tradeTime\", \"trade_time\"],\n    [\"lastDealTimeOnly\", \"LastDealTimeOnly\"]\n  ].map(spec => Object.freeze(spec)));\n\n  function fail(code, message) {\n    const err = new Error(message || code);\n    err.code = code;\n    return err;\n  }\n  function isRecord(value) {\n    return value !== null && typeof value === \"object\" && !Array.isArray(value);\n  }\n  function canonicalId(value, label) {\n    let str;\n    if (typeof value === \"number\" && Number.isSafeInteger(value) && value > 0) str = String(value);\n    else if (typeof value === \"string\") str = value;\n    else throw fail(\"BAD_KEY\", (label || \"ID\") + \" must be a canonical positive integer.\");\n    if (!/^[1-9][0-9]*$/.test(str) || str.length > 16 ||\n        !Number.isSafeInteger(Number(str)) || String(Number(str)) !== str)\n      throw fail(\"BAD_KEY\", (label || \"ID\") + \" must be canonical and safe.\");\n    return str;\n  }\n  function buildMapUrl(pageCount) {\n    if (!Number.isSafeInteger(pageCount) || pageCount < 1 || pageCount > MAX_UNIVERSE)\n      throw fail(\"UNSUPPORTED_UNIVERSE\", \"MapHeat2 count outside 1..561.\");\n    return MAP_PATH +\n      \"?indexIdArray=0&sectorIdAndTatSectorArray=0;0&showOnlyDual=0\" +\n      \"&lowChngPrcDay=-999999999&highChngPrcDay=999999999\" +\n      \"&lowChngPrcStartYear=-999999999&highChngPrcStartYear=999999999\" +\n      \"&highLow52=0&lowDailyAverageVolume=-999999999\" +\n      \"&highDailyAverageVolume=999999999&lowDivYield=-999999999\" +\n      \"&highDivYield=999999999&lowMarketValue=-999999999999999\" +\n      \"&highMarketValue=999999999999999&esdRatingModeSelected=0\" +\n      \"&EsdRatingModeValueSelected=0&page=1&pageCount=\" + pageCount +\n      \"&orderFieldName=DailyNumDeals&order=DESC&rt=true\";\n  }\n  function buildSecuritiesUrl(ids) {\n    if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_GROUP_SIZE)\n      throw fail(\"INVALID_GROUP\", \"Group size outside 1..187.\");\n    const canonical = ids.map(id => canonicalId(id, \"securityId\"));\n    if (new Set(canonical).size !== canonical.length)\n      throw fail(\"DUPLICATE_ID\", \"Duplicate request ID.\");\n    return SECURITIES_PATH + \"?securityIds=\" + canonical.join(\",\") +\n      \"&responseType=1&is_gto=true&force=false\";\n  }\n  function universeCount(payload) {\n    const count = payload && payload.data && payload.data.MapHeat &&\n      payload.data.MapHeat.recordCount;\n    if (!Number.isSafeInteger(count) || count < 1) throw fail(\"INVALID_UNIVERSE\", \"Missing recordCount.\");\n    if (count > MAX_UNIVERSE) throw fail(\"UNSUPPORTED_UNIVERSE\", \"Above verified ceiling of 561.\");\n    return count;\n  }\n  function balancedGroups(ids) {\n    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_UNIVERSE)\n      throw fail(\"UNSUPPORTED_UNIVERSE\", \"Unsupported group universe.\");\n    const keys = ids.map(id => canonicalId(id, \"PaperId\"));\n    if (new Set(keys).size !== keys.length) throw fail(\"DUPLICATE_ID\", \"Duplicate catalog ID.\");\n    const count = Math.min(MAX_GROUPS, keys.length), base = Math.floor(keys.length / count);\n    const remainder = keys.length % count, groups = [];\n    let offset = 0;\n    for (let i = 0; i < count; i++) {\n      const size = base + (i < remainder ? 1 : 0);\n      if (size > MAX_GROUP_SIZE) throw fail(\"UNSUPPORTED_UNIVERSE\", \"Group exceeds 187.\");\n      groups.push(Object.freeze(keys.slice(offset, offset + size)));\n      offset += size;\n    }\n    return Object.freeze(groups);\n  }\n  function parseUniverse(payload, expectedCount) {\n    if (!Number.isSafeInteger(expectedCount) || expectedCount < 1 || expectedCount > MAX_UNIVERSE)\n      throw fail(\"INVALID_UNIVERSE\", \"Invalid expected count.\");\n    const map = payload && payload.data && payload.data.MapHeat;\n    if (!isRecord(map) || map.recordCount !== expectedCount ||\n        !Array.isArray(map.records) || map.records.length !== expectedCount)\n      throw fail(\"INCOMPLETE_UNIVERSE\", \"MapHeat2 count/rows disagree.\");\n    const seen = new Set(), ids = [], names = [];\n    for (const row of map.records) {\n      if (!isRecord(row)) throw fail(\"INVALID_UNIVERSE\", \"Catalog row malformed.\");\n      const id = canonicalId(row.PaperId, \"MapHeat2.PaperId\");\n      if (seen.has(id)) throw fail(\"DUPLICATE_ID\", \"Duplicate PaperId.\");\n      if (typeof row.PaperName !== \"string\" || !row.PaperName.trim())\n        throw fail(\"INVALID_UNIVERSE\", \"Missing PaperName.\");\n      seen.add(id); ids.push(id); names.push(row.PaperName.trim());\n    }\n    const groups = balancedGroups(ids), groupById = new Map();\n    groups.forEach((g, i) => g.forEach(id => groupById.set(id, i + 1)));\n    const catalog = Object.freeze(ids.map((id, i) => Object.freeze({\n      securityId: id, sourcePaperId: id, name: names[i],\n      securityIndex: i, groupId: groupById.get(id)\n    })));\n    return Object.freeze({count: ids.length, ids: Object.freeze(ids), groups, catalog});\n  }\n\n  function qualityOf(row, sourceName, kind) {\n    if (!OWN.call(row, sourceName)) return Object.freeze({value: null, quality: \"MISSING_FIELD\"});\n    const value = row[sourceName];\n    if (value === null) return Object.freeze({value: null, quality: \"EXPLICIT_NULL\"});\n    if (typeof value !== \"number\") return Object.freeze({value: null, quality: \"INVALID_TYPE\"});\n    if (!Number.isFinite(value)) return Object.freeze({value: null, quality: \"NONFINITE\"});\n    if (value < 0) return Object.freeze({value: null, quality: \"NEGATIVE_INVALID\"});\n    if (kind === \"count\" && !Number.isSafeInteger(value))\n      return Object.freeze({value: null, quality: \"INVALID_NUMBER\"});\n    if (kind === \"price\" && value === 0)\n      return Object.freeze({value: null, quality: \"ZERO_INVALID_PRICE\"});\n    return Object.freeze({value, quality: value === 0 && kind === \"size\" ? \"VALID_ZERO\" : \"VALID\"});\n  }\n  function rawTime(row, sourceName) {\n    if (!OWN.call(row, sourceName)) return Object.freeze({value: null, quality: \"MISSING_FIELD\"});\n    const value = row[sourceName];\n    if (value === null) return Object.freeze({value: null, quality: \"EXPLICIT_NULL\"});\n    if (typeof value !== \"string\") return Object.freeze({value: null, quality: \"INVALID_TYPE\"});\n    return Object.freeze({value, quality: value === \"\" ? \"EMPTY_STRING\" : \"RAW_UNVERIFIED\"});\n  }\n  function normalizeRow(row, securityId) {\n    if (!isRecord(row)) throw fail(\"INVALID_RESPONSE\", \"Security row malformed.\");\n    const fields = {}, quality = {}, rawSourceTimes = {}, timeQuality = {};\n    for (const [target, source, kind] of FIELD_SPEC) {\n      const item = qualityOf(row, source, kind);\n      fields[target] = item.value;\n      quality[target] = item.quality;\n    }\n    for (const [target, source] of SOURCE_TIMES) {\n      const item = rawTime(row, source);\n      rawSourceTimes[target] = item.value;\n      timeQuality[target] = item.quality;\n    }\n    const valid = field => quality[field] === \"VALID\";\n    const lastOK = valid(\"last\"), bidOK = valid(\"bid1\"), askOK = valid(\"ask1\");\n    const bidSizeOK = valid(\"bidSize1\") && fields.bidSize1 > 0;\n    const askSizeOK = valid(\"askSize1\") && fields.askSize1 > 0;\n    let quoteQuality = \"COMPLETE\";\n    if (!bidOK || !askOK) quoteQuality = \"UNUSABLE_PRICE\";\n    else if (fields.bid1 > fields.ask1) quoteQuality = \"CROSSED_QUOTE\";\n    else if (quality.bidSize1 === \"VALID_ZERO\" || quality.askSize1 === \"VALID_ZERO\")\n      quoteQuality = \"ZERO_SIZE\";\n    else if (!bidSizeOK || !askSizeOK) quoteQuality = \"UNUSABLE_SIZE\";\n    const fieldStatus = !lastOK ? \"DATA_UNUSABLE\"\n      : quoteQuality === \"COMPLETE\" ? \"PRICE_QUOTE_READY\" : \"LAST_ONLY\";\n    return Object.freeze({\n      securityId, fields: Object.freeze(fields), quality: Object.freeze(quality),\n      rawSourceTimes: Object.freeze(rawSourceTimes),\n      timeQuality: Object.freeze(timeQuality), fieldStatus, quoteQuality\n    });\n  }\n  function validateGroup(payload, expectedIds, groupId, evidence) {\n    if (!Number.isSafeInteger(groupId) || groupId < 1 || groupId > MAX_GROUPS)\n      throw fail(\"INVALID_GROUP\", \"groupId must be 1-based.\");\n    const expected = Array.isArray(expectedIds) ? expectedIds.map(x => canonicalId(x, \"expected ID\")) : [];\n    if (!expected.length || expected.length > MAX_GROUP_SIZE || new Set(expected).size !== expected.length)\n      throw fail(\"INVALID_GROUP\", \"Invalid expected group.\");\n    const table = payload && payload.data && payload.data.SecuritiesData &&\n      payload.data.SecuritiesData.Table;\n    if (!isRecord(table) || !Array.isArray(table.Security))\n      throw fail(\"INVALID_RESPONSE\", \"Missing Security[] table.\");\n    if (table.Security.length !== expected.length)\n      throw fail(\"PARTIAL_GROUP\", \"Group response size mismatch.\");\n    const allowed = new Set(expected), byId = new Map();\n    for (const row of table.Security) {\n      if (!isRecord(row)) throw fail(\"INVALID_RESPONSE\", \"Invalid Security object.\");\n      const id = canonicalId(row.Key, \"GetSecuritiesData.Key\");\n      if (byId.has(id)) throw fail(\"DUPLICATE_ID\", \"Repeated response Key.\");\n      if (!allowed.has(id)) throw fail(\"UNKNOWN_ID\", \"Foreign response Key.\");\n      byId.set(id, normalizeRow(row, id));\n    }\n    if (byId.size !== expected.length) throw fail(\"PARTIAL_GROUP\", \"Missing Key.\");\n    const sourceAsOfRaw = OWN.call(table, \"AsOfDate\") &&\n      (table.AsOfDate === null ||\n        [\"string\", \"number\", \"boolean\"].includes(typeof table.AsOfDate))\n      ? table.AsOfDate : null;\n    const e = evidence || {};\n    return Object.freeze({\n      groupId, rows: Object.freeze(expected.map(id => byId.get(id))),\n      requestStartedMonoMs: e.requestStartedMonoMs,\n      receivedMonoMs: e.receivedMonoMs, receivedAtWallMs: e.receivedAtWallMs,\n      attemptId: e.attemptId, generation: e.generation, sequenceEpoch: e.sequenceEpoch,\n      sourceAsOfRaw\n    });\n  }\n  function validateComplete(universe, groups, context) {\n    if (!universe || !Array.isArray(universe.groups) ||\n        !Array.isArray(groups) || groups.length !== universe.groups.length ||\n        !Array.isArray(universe.catalog) || universe.catalog.length !== universe.count)\n      throw fail(\"INCOMPLETE_GROUPS\", \"Cycle lacks requested groups.\");\n    const c = context || {};\n    if (typeof c.runId !== \"string\" || !c.runId ||\n        !Number.isSafeInteger(c.attemptId) || c.attemptId < 1 ||\n        !Number.isSafeInteger(c.cycleId) || c.cycleId < 1 ||\n        !Number.isSafeInteger(c.generation) || c.generation < 0 ||\n        !Number.isSafeInteger(c.sequenceEpoch) || c.sequenceEpoch < 1 ||\n        !Number.isFinite(c.startedMonoMs) || c.startedMonoMs < 0 ||\n        !Number.isFinite(c.completedMonoMs) || c.completedMonoMs < c.startedMonoMs)\n      throw fail(\"INVALID_CYCLE_IDENTITY\", \"Cycle metadata invalid.\");\n    const evidence = new Map(), rows = new Map(), groupObservations = [];\n    for (const group of groups) {\n      if (!group || !Number.isSafeInteger(group.groupId) ||\n          group.groupId < 1 || group.groupId > universe.groups.length ||\n          evidence.has(group.groupId))\n        throw fail(\"INCOMPLETE_GROUPS\", \"Duplicate/foreign groupId.\");\n      const expected = universe.groups[group.groupId - 1];\n      if (!Array.isArray(group.rows) || group.rows.length !== expected.length ||\n          group.attemptId !== c.attemptId ||\n          group.generation !== c.generation || group.sequenceEpoch !== c.sequenceEpoch)\n        throw fail(\"CYCLE_IDENTITY_MISMATCH\", \"Group identity/size mismatch.\");\n      const start = group.requestStartedMonoMs, received = group.receivedMonoMs;\n      const wall = group.receivedAtWallMs;\n      if (!Number.isFinite(start) || !Number.isFinite(received) ||\n          !Number.isFinite(wall) || wall < 0 || start < c.startedMonoMs ||\n          received < start || received > c.completedMonoMs)\n        throw fail(\"BAD_GROUP_TIME\", \"Group clock malformed.\");\n      const idSet = new Set(expected);\n      for (const row of group.rows) {\n        if (!row || !idSet.has(row.securityId) || rows.has(row.securityId))\n          throw fail(\"CYCLE_IDENTITY_MISMATCH\", \"Unexpected/duplicate row in cycle.\");\n        rows.set(row.securityId, row);\n      }\n      if (group.rows.length !== idSet.size)\n        throw fail(\"CYCLE_IDENTITY_MISMATCH\", \"Group identity count mismatch.\");\n      evidence.set(group.groupId, group);\n      groupObservations.push(Object.freeze({\n        groupId: group.groupId, requestStartedMonoMs: start, receivedMonoMs: received,\n        receivedAtWallMs: wall, sourceAsOfRaw: group.sourceAsOfRaw\n      }));\n    }\n    if (evidence.size !== universe.groups.length || rows.size !== universe.count)\n      throw fail(\"INCOMPLETE_GROUPS\", \"Cycle incomplete.\");\n    groupObservations.sort((a, b) => a.groupId - b.groupId);\n    const samples = universe.catalog.map(item => {\n      const row = rows.get(item.securityId), group = evidence.get(item.groupId);\n      if (!row || !group) throw fail(\"CYCLE_IDENTITY_MISMATCH\", \"Catalog join failed.\");\n      return Object.freeze({\n        sampleId: c.runId + \"/\" + c.cycleId + \"/\" + item.securityId,\n        runId: c.runId, cycleId: c.cycleId, securityId: item.securityId,\n        securityIndex: item.securityIndex, groupId: item.groupId,\n        groupReceivedMonoMs: group.receivedMonoMs, groupReceivedAtWallMs: group.receivedAtWallMs,\n        sourceAsOfRaw: group.sourceAsOfRaw, fields: row.fields, quality: row.quality,\n        rawSourceTimes: row.rawSourceTimes, timeQuality: row.timeQuality,\n        fieldStatus: row.fieldStatus, quoteQuality: row.quoteQuality\n      });\n    });\n    const diagnostics = Object.freeze({\n      securityCount: samples.length, groupCount: groups.length,\n      invalidLast: samples.filter(r => r.fieldStatus === \"DATA_UNUSABLE\").length,\n      missingQuote: samples.filter(r => r.fieldStatus !== \"PRICE_QUOTE_READY\").length\n    });\n    return Object.freeze({\n      runId: c.runId, attemptId: c.attemptId, cycleId: c.cycleId,\n      publishedCycleId: c.cycleId, generation: c.generation,\n      sequenceEpoch: c.sequenceEpoch, startedMonoMs: c.startedMonoMs,\n      completedMonoMs: c.completedMonoMs,\n      groupObservations: Object.freeze(groupObservations),\n      samples: Object.freeze(samples), diagnostics\n    });\n  }\n  return Object.freeze({VERSION_ID, MAX_UNIVERSE, MAX_GROUP_SIZE, MAX_GROUPS,\n    FIELD_SPEC, fail, canonicalId, buildMapUrl, buildSecuritiesUrl, universeCount,\n    balancedGroups, parseUniverse, qualityOf, normalizeRow, validateGroup, validateComplete});\n});\n\n(function (root, factory) {\n  \"use strict\";\n  const core = typeof module !== \"undefined\" && module.exports\n    ? require(\"./source-core.js\") : root.MarketFlowV3LeumiCore;\n  const api = factory(root, core);\n  if (typeof module !== \"undefined\" && module.exports) module.exports = api;\n  else root.MarketFlowV3LeumiAdapter = api;\n})(typeof globalThis !== \"undefined\" ? globalThis : this, function (root, core) {\n  \"use strict\";\n\n  const VERSION_ID = \"mfv2-exp005-profile-drain-v2\";\n  const SINGLETON_KEY = \"__marketFlow005SourceAdapter\";\n  const AUTH_BLOCKS = new Set([\"AUTH_REQUIRED\", \"ACCESS_BLOCKED\", \"RATE_LIMITED\"]);\n  const SAFE_COMMIT_CODES = new Set([\"RESOURCE_LIMIT\", \"COMMIT_REJECTED\", \"CYCLE_OUT_OF_ORDER\"]);\n  const MAX_DIAGNOSTICS = 100;\n  const DEFAULT_DRAIN_TIMEOUT_MS = 15000;\n  const MAX_DRAIN_TIMEOUT_MS = 60000;\n\n  function createAdapter(options) {\n    const opts = options || {}, engine = opts.core || core;\n    if (!engine) throw Error(\"SourceCore is required.\");\n    const fetchImpl = opts.fetchImpl || (root.fetch && root.fetch.bind(root));\n    const nowMonoMs = opts.nowMonoMs || (() => root.performance.now());\n    const nowWallMs = opts.nowWallMs || (() => Date.now());\n    const AbortCtor = opts.AbortControllerCtor || root.AbortController;\n    const setTimeoutFn = opts.setTimeoutFn || root.setTimeout.bind(root);\n    const clearTimeoutFn = opts.clearTimeoutFn || root.clearTimeout.bind(root);\n    const timeoutMs = opts.timeoutMs === undefined ? 12000 : opts.timeoutMs;\n    const intervalMs = opts.intervalMs === undefined ? 1000 : opts.intervalMs;\n    if (typeof fetchImpl !== \"function\" || typeof AbortCtor !== \"function\" ||\n        typeof nowMonoMs !== \"function\" || typeof nowWallMs !== \"function\" ||\n        typeof setTimeoutFn !== \"function\" || typeof clearTimeoutFn !== \"function\" ||\n        !Number.isFinite(timeoutMs) || timeoutMs <= 0 ||\n        !Number.isFinite(intervalMs) || intervalMs <= 0)\n      throw Error(\"Adapter requires fetch, clocks, abort and positive timers.\");\n    const originMonoMs = nowMonoMs();\n    if (!Number.isFinite(originMonoMs) || originMonoMs < 0)\n      throw engine.fail(\"INVALID_CLOCK\", \"Invalid monotonic origin.\");\n    const runId = opts.runId === undefined\n      ? \"exp005-\" + String(nowWallMs()) + \"-\" + String(Math.floor(originMonoMs * 1000)) +\n        \"-\" + Math.random().toString(36).slice(2)\n      : opts.runId;\n    if (typeof runId !== \"string\" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(runId))\n      throw engine.fail(\"INVALID_RUN_ID\", \"Invalid run identity.\");\n\n    let phase = \"idle\", generation = 0, sequenceEpoch = 1;\n    let catalog = null, activeController = null, initPromise = null, loopPromise = null;\n    let wakeSleep = null, cycleBusy = false, pauseRequested = false, halted = false;\n    let attemptCount = 0, publishedCycleId = 0, lastCycle = null, pendingRequests = 0;\n    let lastErrorCode = null, lastCycleDurationMs = null;\n    const diagnostics = [];\n    const drainWaiters = new Set();\n    let drainPromise = null;\n    function drained() {\n      return phase === \"stopped\" && !cycleBusy && pendingRequests === 0 &&\n        !activeController && !initPromise && !loopPromise;\n    }\n    function notifyDrain() {\n      if (!drained()) return;\n      for (const settle of [...drainWaiters]) settle();\n    }\n\n    function mono() {\n      const value = nowMonoMs() - originMonoMs;\n      if (!Number.isFinite(value) || value < 0)\n        throw engine.fail(\"INVALID_CLOCK\", \"Monotonic clock regressed.\");\n      return value;\n    }\n    function wall() {\n      const value = nowWallMs();\n      if (!Number.isFinite(value) || value < 0)\n        throw engine.fail(\"INVALID_CLOCK\", \"Invalid wall clock.\");\n      return value;\n    }\n    function state() {\n      return Object.freeze({\n        versionId: VERSION_ID, runId, phase, generation, sequenceEpoch,\n        attemptCount, publishedCycleId, cycleBusy, pendingRequests, pauseRequested, halted,\n        universeCount: catalog ? catalog.count : 0,\n        groupSizes: Object.freeze(catalog ? catalog.groups.map(g => g.length) : []),\n        lastErrorCode, lastCycleDurationMs\n      });\n    }\n    function reportStatus() {\n      if (typeof opts.onStatus === \"function\") try { opts.onStatus(state()); } catch (_) {}\n    }\n    function setPhase(value) { phase = value; reportStatus(); }\n    function diagnostic(code, meta) {\n      const details = {};\n      for (const [key, value] of Object.entries(meta || {}))\n        if ([\"attempt\", \"cycle\", \"group\", \"httpStatus\", \"elapsedMs\"].includes(key) &&\n            typeof value === \"number\" && Number.isFinite(value)) details[key] = value;\n      const event = Object.freeze({code, atWallMs: wall(), details: Object.freeze(details)});\n      diagnostics.push(event);\n      if (diagnostics.length > MAX_DIAGNOSTICS) diagnostics.shift();\n      if (typeof opts.onDiagnostic === \"function\") try { opts.onDiagnostic(event); } catch (_) {}\n    }\n    function ensureCurrent(token) {\n      if (token !== generation || phase === \"stopped\" || phase === \"paused\" ||\n          phase === \"error\")\n        throw engine.fail(\"CANCELLED\", \"Source operation is no longer current.\");\n    }\n    function wake() { if (wakeSleep) wakeSleep(); }\n    function sleep(ms) {\n      if (ms <= 0) return Promise.resolve();\n      return new Promise(resolve => {\n        let timer;\n        const done = () => {\n          if (timer !== undefined) clearTimeoutFn(timer);\n          if (wakeSleep === done) wakeSleep = null;\n          resolve();\n        };\n        wakeSleep = done;\n        timer = setTimeoutFn(done, ms);\n      });\n    }\n    // No recovery/retry after a deadline: even a mock fetch ignoring abort cannot\n    // cause a new operation to start over unresolved requests on the same instance.\n    async function withDeadline(task, token) {\n      ensureCurrent(token);\n      if (activeController) throw engine.fail(\"OVERLAP\", \"Network operation already active.\");\n      const controller = new AbortCtor();\n      activeController = controller;\n      let timedOut = false, timer;\n      const cancelled = new Promise((_, reject) => {\n        controller.signal.addEventListener(\"abort\", () => {\n          reject(engine.fail(timedOut ? \"TIMEOUT\" : \"CANCELLED\", \"Source operation aborted.\"));\n        }, {once: true});\n      });\n      timer = setTimeoutFn(() => { timedOut = true; controller.abort(); }, timeoutMs);\n      const work = Promise.resolve().then(() => {\n        if (controller.signal.aborted) throw engine.fail(\"CANCELLED\", \"Already aborted.\");\n        return task(controller.signal);\n      });\n      try {\n        const value = await Promise.race([work, cancelled]);\n        ensureCurrent(token);\n        return value;\n      } catch (error) {\n        if (!controller.signal.aborted) controller.abort();\n        throw error;\n      } finally {\n        clearTimeoutFn(timer);\n        if (activeController === controller) activeController = null;\n      }\n    }\n    async function requestJson(path, signal, token) {\n      // Strict allowlist; callers never pass arbitrary endpoints or credentials.\n      if (typeof path !== \"string\" ||\n          !(path.startsWith(\"/lti/lti-app/api/MarketFast/MapHeat2?\") ||\n            path.startsWith(\"/lti/lti-app/api/SecuritiesFast/GetSecuritiesData?\")))\n        throw engine.fail(\"UNAPPROVED_ENDPOINT\", \"Not a documented source route.\");\n      ensureCurrent(token);\n      const requestStartedMonoMs = mono();\n      pendingRequests++;\n      try {\n      let response;\n      try {\n        response = await fetchImpl(path, {\n          method: \"GET\", credentials: \"same-origin\", cache: \"no-store\", signal\n        });\n      } catch (_) {\n        if (signal.aborted) throw engine.fail(\"CANCELLED\", \"Fetch aborted.\");\n        throw engine.fail(\"NETWORK_ERROR\", \"Source request failed.\");\n      }\n      ensureCurrent(token);\n      if (signal.aborted) throw engine.fail(\"CANCELLED\", \"Fetch aborted.\");\n      if (!response || typeof response.ok !== \"boolean\" || !Number.isInteger(response.status))\n        throw engine.fail(\"INVALID_HTTP\", \"Malformed HTTP response.\");\n      if (!response.ok) {\n        const code = response.status === 401 ? \"AUTH_REQUIRED\" :\n          response.status === 403 ? \"ACCESS_BLOCKED\" :\n          response.status === 429 ? \"RATE_LIMITED\" : \"HTTP_ERROR\";\n        const error = engine.fail(code, \"Source server refused request.\");\n        error.httpStatus = response.status;\n        throw error;\n      }\n      let payload;\n      try { payload = await response.json(); }\n      catch (_) {\n        if (signal.aborted) throw engine.fail(\"CANCELLED\", \"JSON aborted.\");\n        throw engine.fail(\"INVALID_JSON\", \"Malformed JSON.\");\n      }\n      ensureCurrent(token);\n      if (signal.aborted) throw engine.fail(\"CANCELLED\", \"JSON aborted.\");\n      return Object.freeze({\n        payload, requestStartedMonoMs, receivedMonoMs: mono(), receivedAtWallMs: wall()\n      });\n      } finally { pendingRequests--; reportStatus(); notifyDrain(); }\n    }\n    function failState(error) {\n      if (phase === \"stopped\" || phase === \"paused\") return;\n      const code = error && typeof error.code === \"string\" ? error.code : \"UNEXPECTED_ERROR\";\n      lastErrorCode = code;\n      halted = true;\n      diagnostic(code, {attempt: attemptCount, httpStatus: error && error.httpStatus});\n      setPhase(AUTH_BLOCKS.has(code) ? \"paused\" : \"error\");\n      wake();\n    }\n    async function initialize() {\n      if (catalog) return catalog;\n      if (initPromise) return initPromise;\n      if (phase !== \"idle\" || halted)\n        throw engine.fail(\"INVALID_PHASE\", \"Initialization only from idle.\");\n      const token = generation;\n      setPhase(\"loading\");\n      const pending = (async () => {\n        const countResult = await withDeadline(\n          signal => requestJson(engine.buildMapUrl(1), signal, token), token);\n        const count = engine.universeCount(countResult.payload);\n        const fullResult = await withDeadline(\n          signal => requestJson(engine.buildMapUrl(count), signal, token), token);\n        const universe = engine.parseUniverse(fullResult.payload, count);\n        ensureCurrent(token);\n        if (typeof opts.onUniverse === \"function\") {\n          let result;\n          try { result = opts.onUniverse(universe, {runId}); }\n          catch (_) { throw engine.fail(\"UNIVERSE_REJECTED\", \"Catalog callback rejected.\"); }\n          if (result && typeof result.then === \"function\") {\n            void Promise.resolve(result).catch(() => {});\n            throw engine.fail(\"ASYNC_COMMIT_FORBIDDEN\", \"Catalog callback must be synchronous.\");\n          }\n        }\n        ensureCurrent(token);\n        catalog = universe;\n        diagnostic(\"UNIVERSE_READY\");\n        setPhase(\"ready\");\n        return catalog;\n      })();\n      initPromise = pending;\n      try { return await pending; }\n      catch (error) { failState(error); throw error; }\n      finally { if (initPromise === pending) initPromise = null; notifyDrain(); }\n    }\n    async function fetchGroup(ids, groupId, signal, token, identity) {\n      const response = await requestJson(engine.buildSecuritiesUrl(ids), signal, token);\n      return engine.validateGroup(response.payload, ids, groupId, {\n        requestStartedMonoMs: response.requestStartedMonoMs,\n        receivedMonoMs: response.receivedMonoMs, receivedAtWallMs: response.receivedAtWallMs,\n        attemptId: identity.attemptId, generation: identity.generation,\n        sequenceEpoch: identity.sequenceEpoch\n      });\n    }\n    async function executeCycle(token) {\n      ensureCurrent(token);\n      if (!catalog || phase === \"loading\") throw engine.fail(\"INVALID_PHASE\", \"Discover first.\");\n      if (cycleBusy) throw engine.fail(\"OVERLAP\", \"Cycle in progress.\");\n      cycleBusy = true;\n      const attemptId = ++attemptCount, startedMonoMs = mono();\n      reportStatus();\n      try {\n        const identity = {attemptId, generation: token, sequenceEpoch};\n        const groups = await withDeadline(async signal => {\n          const requests = catalog.groups.map((ids, i) => fetchGroup(ids, i + 1, signal, token, identity));\n          return Promise.all(requests);\n        }, token);\n        ensureCurrent(token);\n        const completedMonoMs = mono();\n        const candidate = engine.validateComplete(catalog, groups, {\n          runId, attemptId, cycleId: publishedCycleId + 1, generation: token,\n          sequenceEpoch, startedMonoMs, completedMonoMs\n        });\n        ensureCurrent(token);\n        if (typeof opts.onCycle === \"function\") {\n          let result;\n          try { result = opts.onCycle(candidate); }\n          catch (error) {\n            const code = error && SAFE_COMMIT_CODES.has(error.code) ? error.code : \"COMMIT_REJECTED\";\n            throw engine.fail(code, \"Synchronous source consumer rejected candidate.\");\n          }\n          if (result && typeof result.then === \"function\") {\n            void Promise.resolve(result).catch(() => {});\n            throw engine.fail(\"ASYNC_COMMIT_FORBIDDEN\", \"Cycle callback must be synchronous.\");\n          }\n        }\n        // This is only the I10 source watermark, not I11/I13's future PublishRoot.\n        publishedCycleId++;\n        lastCycle = candidate;\n        lastCycleDurationMs = completedMonoMs - startedMonoMs;\n        diagnostic(\"CYCLE_ACCEPTED\", {attempt: attemptId, cycle: publishedCycleId,\n          elapsedMs: lastCycleDurationMs});\n        reportStatus();\n        return candidate;\n      } finally { cycleBusy = false; reportStatus(); notifyDrain(); }\n    }\n    async function collectOnce() {\n      if (phase !== \"ready\" || halted) throw engine.fail(\"INVALID_PHASE\", \"Requires ready phase.\");\n      if (cycleBusy) throw engine.fail(\"OVERLAP\", \"Cannot overlap cycles.\");\n      const token = generation;\n      try { return await executeCycle(token); }\n      catch (error) { failState(error); throw error; }\n    }\n    function start() {\n      if (loopPromise) {\n        if (phase === \"paused\" && !halted) return loopPromise.then(() => start());\n        return loopPromise;\n      }\n      if (cycleBusy) throw engine.fail(\"OVERLAP\", \"Manual collection already active.\");\n      if (pendingRequests > 0)\n        throw engine.fail(\"DRAINING_REQUESTS\", \"An aborted request has not settled.\");\n      if (halted || phase === \"error\" || phase === \"stopped\" || phase === \"loading\")\n        throw engine.fail(\"INVALID_PHASE\", \"Collector cannot start in current phase.\");\n      if (phase === \"paused\") {\n        generation++; sequenceEpoch++;\n        pauseRequested = false;\n        setPhase(\"ready\");\n      }\n      if (phase !== \"idle\" && phase !== \"ready\")\n        throw engine.fail(\"INVALID_PHASE\", \"Not startable.\");\n      const pump = (async () => {\n        if (!catalog) await initialize();\n        const token = generation;\n        ensureCurrent(token);\n        setPhase(\"running\");\n        while (phase === \"running\" && !pauseRequested) {\n          const began = mono();\n          try { await executeCycle(token); }\n          catch (error) { failState(error); break; }\n          if (phase !== \"running\" || pauseRequested) break;\n          await sleep(Math.max(0, intervalMs - (mono() - began)));\n        }\n      })();\n      loopPromise = pump;\n      pump.then(() => {\n        if (loopPromise === pump) loopPromise = null;\n        notifyDrain();\n      }, () => {\n        if (loopPromise === pump) loopPromise = null;\n        notifyDrain();\n      }).catch(() => {});\n      return pump;\n    }\n    function pause() {\n      if (phase !== \"running\" && phase !== \"ready\") return false;\n      pauseRequested = true;\n      setPhase(\"paused\");\n      if (activeController) activeController.abort();\n      wake();\n      return true;\n    }\n    function stop() {\n      if (phase === \"stopped\") return;\n      generation++;\n      pauseRequested = false;\n      setPhase(\"stopped\");\n      if (activeController) activeController.abort();\n      wake();\n      notifyDrain();\n    }\n    // A terminated adapter may still have requests that ignored AbortSignal.\n    // Do not reuse the old collector's run identity or discard its store until\n    // both the pump and all outstanding fetch bodies have actually settled.\n    // This never restarts the adapter; the caller owns creation of the next one.\n    function stopAndDrain(options) {\n      const ms=options?.timeoutMs??DEFAULT_DRAIN_TIMEOUT_MS;\n      if (!Number.isSafeInteger(ms)||ms<1||ms>MAX_DRAIN_TIMEOUT_MS)\n        throw engine.fail(\"INVALID_DRAIN_TIMEOUT\", \"Invalid source-drain deadline.\");\n      if(drainPromise)return drainPromise;\n      stop();\n      if(drained())return Promise.resolve(Object.freeze({\n        status:\"DRAINED\",runId,pendingRequests:0,phase:\"stopped\"}));\n      const pending=new Promise((resolve,reject)=>{\n        let settled=false,timer;\n        const settle=()=>{\n          if(settled)return;\n          settled=true;\n          drainWaiters.delete(settle);\n          if(timer!==undefined)clearTimeoutFn(timer);\n          resolve(Object.freeze({status:\"DRAINED\",runId,\n            pendingRequests:0,phase:\"stopped\"}));\n        };\n        drainWaiters.add(settle);\n        timer=setTimeoutFn(()=>{\n          if(settled)return;\n          settled=true;\n          drainWaiters.delete(settle);\n          reject(engine.fail(\"DRAIN_TIMEOUT\",\n            \"Old source requests did not drain; replacement is unsafe.\"));\n        },ms);\n        notifyDrain();\n      });\n      // A timed-out barrier is not a permanently cached failure. A later\n      // explicit retry may succeed, but ONLY after the old requests actually\n      // drain. Concurrent calls still share the same in-flight promise.\n      const shared=pending.finally(()=>{\n        if(drainPromise===shared)drainPromise=null;\n      });\n      drainPromise=shared;\n      return shared;\n    }\n    reportStatus();\n    return Object.freeze({\n      versionId: VERSION_ID, initialize, collectOnce, start,\n      resume() { if (phase !== \"paused\" || halted)\n        throw engine.fail(\"INVALID_PHASE\", \"Only a manual pause may resume.\");\n        return start(); },\n      pause, stop, stopAndDrain, getState: state, getUniverse: () => catalog,\n      getLastCycle: () => lastCycle, getDiagnostics: () => diagnostics.slice()\n    });\n  }\n  function installSingleton(options) {\n    if (root[SINGLETON_KEY]) return root[SINGLETON_KEY];\n    const instance = createAdapter(options);\n    Object.defineProperty(root, SINGLETON_KEY, {\n      value: instance, writable: false, enumerable: false, configurable: true\n    });\n    return instance;\n  }\n  return Object.freeze({VERSION_ID, SINGLETON_KEY, createAdapter, installSingleton});\n});\n\n// Collector only. The local dashboard supplies the pairing key when you copy the snippet.\n(function (root) {\n  \"use strict\";\n  const simulated = root.location.hostname === \"127.0.0.1\" && root.location.pathname === \"/simulator\";\n  if (!simulated && root.location.origin !== \"https://hb2.bankleumi.co.il\") throw Error(\"יש להריץ בטאב מסחר של לאומי\");\n  if (root.MarketFlowFeed?.running) { console.info(\"Market Flow כבר מחובר\"); return; }\n  if (root.MarketFlow005Bundle || root[root.MarketFlowV3LeumiAdapter.SINGLETON_KEY]) throw Error(\"פתח טאב לאומי נקי לניסוי\");\n  const key = \"__MARKET_FLOW_PAIR_KEY__\".startsWith(\"__\") ? root.prompt(\"מפתח שידור מהשרת המקומי\")?.trim() : \"__MARKET_FLOW_PAIR_KEY__\";\n  if (!key) return;\n  let socket, adapter, names, retries=0, running=true, retryTimer, lastAck=0, sent=0, paused=true;\n  const log = message => console.info(\"Market Flow · \"+message);\n  function stop() {running=false;clearTimeout(retryTimer);adapter?.stop();socket?.close();}\n  function control(pause) {\n    paused=pause;\n    if (pause) {adapter?.stop(); adapter=null;return;}\n    if (adapter) return;\n    names=null;\n    const adapterStartedAt=Date.now();\n    const instance=root.MarketFlowV3LeumiAdapter.createAdapter({intervalMs:1000,onCycle(cycle){\n      if (adapter!==instance || paused || socket.readyState!==1) return;\n      if (sent-lastAck>=4 || socket.bufferedAmount>1024*1024) {socket.close(4000,\"feed delayed\");return;}\n      names??=new Map(instance.getUniverse().catalog.map(s=>[String(s.securityId),s.name]));\n      socket.send(JSON.stringify({type:\"quotes\",seq:++sent,timeOrigin:adapterStartedAt,\n        cycle:{runId:cycle.runId,sequenceEpoch:cycle.sequenceEpoch,completedMonoMs:cycle.completedMonoMs,\n          samples:cycle.samples.map(s=>({securityId:String(s.securityId),name:names.get(String(s.securityId)),\n            groupReceivedMonoMs:s.groupReceivedMonoMs,fields:{last:s.fields.last,bid1:s.fields.bid1,ask1:s.fields.ask1,\n              bidSize1:s.fields.bidSize1,askSize1:s.fields.askSize1}}))}}));\n    },onStatus(state){\n      if(adapter===instance && state.phase===\"error\"){\n        const error=state.lastErrorCode??\"SOURCE_ERROR\";\n        if(socket.readyState===1)socket.send(JSON.stringify({type:\"source-error\",error}));\n        log(error+\" · הקליטה הופסקה\");stop();\n      }\n    }});\n    adapter=instance;\n    instance.start().catch(e=>{if(adapter===instance){log(e.message);stop();}});\n  }\n  function connect(){\n    try {socket=new root.WebSocket((simulated?\"ws://\"+root.location.host:\"ws://127.0.0.1:18765\")+\"/feed\");}\n    catch(e){running=false;log(\"פתיחת WebSocket נכשלה · \"+e.message);return;}\n    socket.onopen=()=>{sent=lastAck=0;socket.send(JSON.stringify({type:\"pair\",key}));};\n    socket.onmessage=({data})=>{\n      const msg=JSON.parse(data);\n      if(msg.type===\"ready\" || msg.type===\"control\"){control(msg.paused);if(msg.type===\"ready\")log(\"מחובר לשרת המקומי\");}\n      else if(msg.type===\"ack\"){lastAck=msg.seq;retries=0;}\n      else if(msg.type===\"error\"){log(msg.message);stop();}\n    };\n    socket.onerror=()=>log(\"החיבור לשרת המקומי נכשל. בדוק שהשרת פועל ושהדפדפן מתיר חיבור מקומי.\");\n    socket.onclose=e=>{\n      control(true);\n      if(!running)return;\n      if([1008,4003].includes(e.code) || retries>=5){running=false;log(\"השידור נעצר · \"+(e.reason||e.code));return;}\n      retryTimer=setTimeout(connect,Math.min(1000*2**retries++,8000));\n    };\n  }\n  root.MarketFlowFeed=Object.freeze({stop,get running(){return running;},get acknowledged(){return lastAck;}});\n  connect();\n})(globalThis);\n\n})();\n",dashboard:"<!doctype html><html dir=\"rtl\" lang=\"he\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><link rel=\"stylesheet\" href=\"/style.css\"><title>Market Flow · מעבדת פרופילים</title><main>\n<header><div><small>MARKET FLOW / V3</small><h1>מעבדת פרופילי דירוג</h1></div><div class=\"actions\"><a href=\"/simulator\" target=\"_blank\" rel=\"noopener\">סימולטור לאומי ↗</a><button id=\"copy\">העתק סקריפט ללאומי</button><button id=\"pause\">השהה קליטה</button></div></header>\n<p id=\"health\">ממתין לחיבור</p><div id=\"stats\" class=\"stats\"></div><p id=\"feedback\" role=\"status\" aria-live=\"polite\"></p>\n<nav><button data-pane=\"market\">מניות</button><button data-pane=\"profiles\">פרופילי דירוג</button><button data-pane=\"trades\">עסקאות</button><button data-pane=\"research\">מחקר וחיבור AI</button></nav>\n<section id=\"market\"><h2>דירוג מניות</h2><div class=\"actions\"><input id=\"search\" aria-label=\"חיפוש מניה\" placeholder=\"שם או מספר נייר\"><button id=\"prev\">הקודם</button><button id=\"next\">הבא</button><span id=\"paging\"></span></div><div class=\"scroll\"><table><thead><tr><th>דירוג<th>מניה<th>LAST ₪<th>BID ₪<th>ASK ₪<th>כמות BID<th>כמות ASK<th>ציון נ״ב<th>סיבה</thead><tbody id=\"quotes\"></tbody></table></div></section>\n<section id=\"profiles\" hidden><h2>השוואת פרופילים</h2><p>לכל פרופיל חדש חשבון ייחוס שמתחיל באותה דגימה. נטו כולל עמלת קנייה ואומדן מכירה לפי LAST בניכוי עמלת יציאה.</p><div class=\"scroll\"><table><thead><tr><th>פרופיל<th>דגימות<th>יעד / הפסד / זמן<th>עסקאות סגורות<th>נטו ₪<th>ירידה משיא ₪<th>ייחוס<th>הפרש ₪</thead><tbody id=\"comparison\"></tbody></table></div>\n<h2>ניהול פרופילים</h2><form id=\"editor\"><label>פרופיל בסיס<select id=\"base\"></select></label><label>שם גרסה חדשה באנגלית<input id=\"newId\" pattern=\"[a-z][a-z0-9_-]{0,39}\" placeholder=\"wave-v2\"></label><label>הסבר לשינוי<input id=\"why\" maxlength=\"240\"></label>\n<div id=\"fields\" class=\"actions\"></div><button class=\"primary\">צור גרסת ניסוי</button><button type=\"button\" id=\"activate\">הפעל את פרופיל הבסיס</button><button type=\"button\" id=\"archive\">העבר את פרופיל הבסיס לארכיון</button></form></section>\n<section id=\"trades\" hidden><h2>יומן החשבון המדומה</h2><p id=\"position\"></p><div class=\"scroll\"><table><thead><tr><th>זמן דגימה<th>פעולה<th>פרופיל כניסה<th>נייר<th>יחידות<th>LAST ₪<th>עמלה ₪<th>נטו ₪<th>סיבה</thead><tbody id=\"journal\"></tbody></table></div></section>\n<section id=\"research\" hidden><h2>חיבור AI מקומי</h2><p>כתובת השרת ללקוח MCP התומך ב־Streamable HTTP</p><pre>http://127.0.0.1:18765/mcp</pre><p>הלקוח יכול לקרוא ציטוטים ותוצאות, להגדיר פרופיל חדש, להפעיל אותו ולהשוות את הדגימות הבאות. בתיקיית market-flow-runs נשמרת הקלטה לכל הרצה.</p>\n<p id=\"advisor\"></p><h2>השוואה על הקלטה</h2><form id=\"replayForm\"><label>הרצה קודמת<select id=\"recording\"></select></label><label>פרופיל לבדיקה<select id=\"variant\"></select></label><label>דגימה ראשונה (מ־1)<input type=\"number\" id=\"from\" value=\"1\" min=\"1\"></label><label>מספר דגימות<input type=\"number\" id=\"length\" value=\"300\" min=\"2\" max=\"5000\"></label><button>בדוק מול המאוזן</button></form><p id=\"report\"></p>\n<h2>היסטוריית שינויים</h2><div class=\"scroll\"><table><thead><tr><th>לאחר דגימה<th>שינוי<th>פרופיל<th>נימוק</thead><tbody id=\"changes\"></tbody></table></div></section>\n</main><script>\nconst $=id=>document.getElementById(id),fmt=v=>Number.isFinite(v)?v.toLocaleString('he-IL',{maximumFractionDigits:3}):'—';\nconst pnl=v=>fmt(v)+' ₪', labels={leumi:'לאומי',demo:'דמה מובנית',simulator:'סימולטור לאומי',replay:'הקלטה'};\nconst reasons={stop:'סף הפסד',target:'יעד נטו',timeout:'תום חלון',gap:'פער בנתונים',expired:'פג תוקף'};\nconst types={'buy-signal':'אות קנייה','sell-signal':'אות מכירה','buy-filled':'קנייה מדומה','sell-filled':'מכירה מדומה','buy-cancelled':'קנייה בוטלה',unresolved:'פער בתמחור'};\nconst fieldNames={blockFallingAsk:'חסום ASK יורד (0/1)',requireRisingBid:'דרוש BID מתחזק (0/1)',requireFirmLast:'דרוש LAST יציב או עולה (0/1)',targetNis:'יעד נטו ₪',maxLossNis:'סף הפסד ₪',holdMs:'חלון החזקה (מ״ש)',latencyMs:'השהיית ביצוע (מ״ש)',recentRiseMs:'גיל עלייה מרבי (מ״ש)',spreadPenalty:'קנס מרווח',wideningPenalty:'קנס התרחבות',lookbackMs:'חלון דירוג (מ״ש)',minUpSteps:'מינימום צעדי עלייה',minRiseBps:'סף ציון בנ״ב',maxSpreadBps:'מרווח מרבי בנ״ב',lastWeight:'משקל LAST',bidWeight:'משקל BID',askWeight:'משקל ASK'};\nlet snapshot,profileList=[],fields={},schema,page=0,pane='market',recordingList=[];\nasync function call(name,args={}){const r=await fetch('/mcp',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});\nconst m=await r.json();if(!m.result||m.result.isError)throw Error(m.result?.content[0].text??m.error?.message??r.status);return JSON.parse(m.result.content[0].text);}\nfunction table(id,rows){const body=$(id);body.replaceChildren();for(const row of rows){const tr=body.insertRow();for(const v of row)tr.insertCell().textContent=v??'—';}}\nfunction options(id,values){const select=$(id),old=select.value;if([...select.options].map(o=>o.value).join('|')===values.join('|'))return;select.replaceChildren();for(const v of values)select.add(new Option(v,v));if(values.includes(old))select.value=old;}\nfunction fill(){const p=profileList.find(p=>p.id===$('base').value);if(!p)return;for(const [k,v] of Object.entries(p.parameters))fields[k].value=v;}\nfunction setup(){for(const [k,[min,max]] of Object.entries(schema.ranges)){const label=document.createElement('label'),input=document.createElement('input');label.textContent=fieldNames[k]??k;input.type='number';input.min=min;input.max=max;input.step=k.endsWith('Ms')||k==='minUpSteps'?1:'any';input.required=true;label.append(input);$('fields').append(label);fields[k]=input;}}\nconst feedback=msg=>$('feedback').textContent=msg;\nasync function act(fn){try{await fn();}catch(e){feedback(e.message);}}\n$('base').onchange=fill;\n$('editor').onsubmit=e=>{e.preventDefault();act(async()=>{const id=$('newId').value;await call('create_profile',{id,base:$('base').value,reason:$('why').value,parameters:Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.valueAsNumber]))});feedback('נוצר פרופיל '+id+' · המדידה מתחילה בדגימה הבאה');});};\nfor(const [id,tool] of [['activate','activate_profile'],['archive','archive_profile']])$(id).onclick=()=>act(async()=>{await call(tool,{id:$('base').value,reason:$('why').value});feedback('עודכן · '+$('base').value);});\n$('copy').onclick=()=>act(async()=>{const r=await fetch('/collector');await navigator.clipboard.writeText(await r.text());feedback('הסקריפט הועתק. הרץ אותו ב־Sources → Snippets בטאב המסחר של לאומי.');});\n$('pause').onclick=()=>act(async()=>{await call('feed_control',{paused:!snapshot.paused});});\n$('prev').onclick=()=>{page=Math.max(0,page-1);};$('next').onclick=()=>page++;$('search').oninput=()=>page=0;\nfor(const b of document.querySelectorAll('nav button'))b.onclick=()=>{pane=b.dataset.pane;for(const n of document.querySelectorAll('nav button')){const active=n.dataset.pane===pane;$(n.dataset.pane).hidden=!active;n.setAttribute('aria-current',active);}};\ndocument.querySelector('nav button').click();\n$('replayForm').onsubmit=e=>{e.preventDefault();act(async()=>{const r=await call('research_replay',{recording:$('recording').value,id:$('variant').value,start:$('from').valueAsNumber,count:$('length').valueAsNumber});$('report').textContent=r.samples+' דגימות · נבדק '+pnl(r.candidate.netNis)+' · מאוזן '+pnl(r.control.netNis)+' · הפרש '+pnl(r.deltaNis);});};\nasync function refresh(){try{\nconst r=await fetch('/status');snapshot=await r.json();const s=snapshot,a=s.account;profileList=s.profiles;\n$('health').textContent=[labels[s.source],s.paused?'מושהה':s.connected?'משדר מחובר':s.source==='leumi'||s.source==='simulator'?'ממתין למשדר':'מקור מקומי',s.count+' דגימות','פרופיל פעיל '+s.selected,s.lastReceivedAt?'דגימה לפני '+Math.floor((Date.now()-s.lastReceivedAt)/1000)+' שניות':'',s.feedError].filter(Boolean).join(' · ');\n$('pause').textContent=s.paused?'המשך קליטה':'השהה קליטה';const stats=[['נטו ממומש',pnl(a.realizedNis)],['נטו כולל פתוחה',pnl(a.netNis)],['עמלות ששולמו',pnl(a.feesNis)],['סגורות / רווחיות',a.closed+' / '+a.wins],['נטו ממומש לדקה',pnl(a.netPerMinute)]];\n$('stats').replaceChildren();for(const [key,v] of stats){const d=document.createElement('div');d.className='card';const l=document.createElement('span'),b=document.createElement('b');l.textContent=key;b.textContent=v;d.append(l,b);$('stats').append(d);}\nif(!schema){schema=await call('profile_schema');setup();}const old=$('base').value;const ids=profileList.map(p=>p.id);options('base',ids);options('variant',ids);if(old!==$('base').value)fill();\nif(pane==='market'){const {rows}=await call('market_leaders',{offset:page*25,limit:26,query:$('search').value});$('prev').disabled=!page;$('next').disabled=rows.length<26;$('paging').textContent='עמוד '+(page+1);table('quotes',rows.slice(0,25).map((q,i)=>[page*25+i+1,q.name+' · '+q.id,fmt(q.last),fmt(q.bid),fmt(q.ask),q.bidSize,q.askSize,fmt(q.score),q.reason]));}\nif(pane==='profiles')table('comparison',profileList.map(p=>[p.id,p.result.count,[p.result.exits.target,p.result.exits.stop,p.result.exits.timeout].join(' / '),p.result.closed,fmt(p.result.netNis),fmt(p.result.drawdownNis),p.referenceId,fmt(p.forwardDeltaNis)]));\nif(pane==='research'){$('advisor').textContent=s.advisor.enabled?'מודל מקומי '+s.advisor.model+' · '+(s.advisor.lastMessage??'ממתין לדגימות'):'ניתן לחבר לקוח MCP או להגדיר מודל Ollama מקומי כפי שמפורט ב־README';const data=await call('list_recordings');options('recording',data.recordings);table('changes',s.changes.slice().reverse().map(x=>[x.afterBatch,({proposed:'יצירה',activated:'הפעלה',archived:'ארכיון'})[x.type],x.id,x.reason]));}\nif(pane==='trades'){$('position').textContent=a.unresolved?'פוזיציה ממתינה לשער לאחר פער בדגימות':a.position?'פוזיציה פתוחה · '+a.position.name+' · '+a.position.units+' יחידות · LAST ליעד '+pnl(a.position.targetLastNis):'אין פוזיציה פתוחה';table('journal',s.trades.slice().reverse().map(t=>[t.timeMs>1e12?new Date(t.timeMs).toLocaleTimeString('he-IL'):(t.timeMs/1000).toFixed(1),types[t.type],t.profile,t.id,t.units,fmt(t.priceNis),fmt(t.feeNis),fmt(t.netNis),reasons[t.reason]??t.reason]));}\n}catch(e){$('health').textContent='העדכון נכשל · '+e.message;}finally{setTimeout(refresh,1000);}}refresh();\n</script></html>\n",simulator:"<!doctype html><html lang=\"he\" dir=\"rtl\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>סימולטור מקור לאומי</title><link rel=\"stylesheet\" href=\"/style.css\">\n<main><header><div><small>MARKET FLOW / SOURCE LAB</small><h1>סימולטור לאומי</h1></div><a href=\"/\" target=\"_blank\" rel=\"noopener\">לוח הדירוג ↗</a></header>\n<p>שינוי הגדרות אחרי שידור שומר את ההרצה ומתחיל חשבון דמה חדש. נתונים סינתטיים באותו מבנה API כמו מקור הציטוטים. לחיצה על שידור מפעילה את סקריפט האיסוף ושולחת את המניות למנוע המקומי ב־WebSocket.</p>\n<section><h2>הגדרות השוק</h2><form id=\"settings\"><label>תרחיש<select name=\"scenario\"><option value=\"rotating\">גל שעובר בין מניות</option><option value=\"rise\">מגמת עלייה</option><option value=\"range\">דשדוש</option><option value=\"reversal\">עלייה והיפוך</option><option value=\"fall\">מגמת ירידה</option></select></label>\n<label>מספר מניות<input name=\"stocks\" type=\"number\" min=\"1\" max=\"180\"></label><label>זרע אקראי<input name=\"seed\" type=\"number\" min=\"1\" max=\"10000000\"></label><label>תנודתיות בנ״ב לשנייה<input name=\"volatilityBps\" type=\"number\" step=\"any\"></label><label>מגמה בנ״ב לשנייה<input name=\"trendBps\" type=\"number\" step=\"any\"></label><label>מרווח בנ״ב<input name=\"spreadBps\" type=\"number\" step=\"any\"></label><label>משך גל בשניות<input name=\"periodSec\" type=\"number\"></label><button>החל והתחל חשבון דמה חדש</button></form></section>\n<div class=\"actions\"><button id=\"start\">התחל שידור למנוע</button><button id=\"stop\">עצור שידור</button></div><p id=\"notice\" role=\"status\"></p><p id=\"status\"></p>\n<section><h2>ספר הציטוטים המדומה</h2><div class=\"scroll\"><table><thead><tr><th>נייר<th>LAST ₪<th>BID ₪<th>ASK ₪<th>כמות קנייה<th>כמות מכירה</thead><tbody></tbody></table></div></section></main>\n<script>\nconst el=id=>document.getElementById(id),f=el('settings');let first=true;\nasync function refresh(){try{const s=await (await fetch('/sim-state')).json();\nif(first){for(const [k,v] of Object.entries(s.config))f.elements[k].value=v;first=false;}\nel('status').textContent='שנייה '+s.step+' · '+s.quotes.length+' מניות · '+(s.connected?'שידור מחובר':'ממתין לשידור')+' · '+(s.received||0)+' דגימות התקבלו במנוע';\nconst body=document.querySelector('tbody');body.replaceChildren();for(const q of s.quotes){const tr=body.insertRow();for(const v of [q.name,q.LastKnownRate/100,q.BuyLimit1/100,q.SellLimit1/100,q.BuyVolume1,q.SellVolume1])tr.insertCell().textContent=v;}\n}catch(e){el('notice').textContent=e.message;}finally{setTimeout(refresh,1000);}}refresh();\nf.onsubmit=async e=>{e.preventDefault();const config=Object.fromEntries([...new FormData(f)].map(([k,v])=>[k,k==='scenario'?v:Number(v)]));\ntry{const r=await fetch('/sim-settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(config)});const data=await r.json();if(!r.ok)throw Error(data.error);el('notice').textContent='ההגדרות נשמרו והסדרה התחילה מחדש';}catch(e){el('notice').textContent=e.message;}};\nel('start').onclick=async()=>{if(window.MarketFlowFeed?.running)return;try{const s=await (await fetch('/status')).json();if(s.sourceLocked && s.source!=='simulator')throw Error('כבר נמדד מקור אחר. הפעל הרצה חדשה עם --sim.');\nconst script=document.createElement('script');script.src='/sim-feed.js';script.onerror=()=>{el('notice').textContent='טעינת המשדר נכשלה';};document.head.append(script);\nel('notice').textContent='המשדר מתחבר';}catch(e){el('notice').textContent=e.message;}};\nel('stop').onclick=()=>{window.MarketFlowFeed?.stop();el('notice').textContent='השידור הופסק';};\n</script></html>\n",styles:":root{color-scheme:dark;font:16px/1.55 \"Inter\",Arial,sans-serif;color:#edf4f3;background:#101b20}*{box-sizing:border-box}body{margin:0}main{width:min(1220px,96vw);margin:0 auto;padding:30px 14px 64px}header,.actions,nav,form,.stats{display:flex;align-items:center;gap:12px;flex-wrap:wrap}header{justify-content:space-between;border-bottom:1px solid #3b5358;padding-bottom:14px}small{color:#9dc8bc;letter-spacing:.095em}h1{font-size:clamp(26px,4vw,40px);margin:.15em 0}h2{font-size:20px;margin:0 0 10px}p{color:#bbcece;margin:10px 0 16px}a{color:#96e1cc}section,.card{background:#17272c;border:1px solid #30494f;border-radius:10px;padding:16px;margin:14px 0}.stats{gap:8px}.card{margin:0;flex:1;min-width:128px}.card b{display:block;font-size:23px;font-variant-numeric:tabular-nums}.card span,label{font-size:14px;color:#bbcece}label{display:grid;gap:3px}button,input,select{font:inherit;border:1px solid #466168;border-radius:5px;color:#f2f7f7;background:#21363b;padding:6px 10px}button{cursor:pointer}button:disabled{opacity:.45;cursor:default}button[aria-current=true],.primary{background:#a9e8cd;color:#103029;border-color:#a9e8cd}button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #b7eddb;outline-offset:2px}nav{margin:18px 0 8px}form{align-items:end}input[type=number]{width:120px}.scroll{overflow:auto;max-height:60vh}table{width:100%;border-collapse:collapse;text-align:right}td,th{border-bottom:1px solid #30494f;padding:7px 10px;white-space:nowrap;font-variant-numeric:tabular-nums}th{color:#b2d6cb;background:#17272c;position:sticky;top:0}#feedback,[role=status]{color:#e6c995;min-height:1.4em}details{margin-top:15px}summary{cursor:pointer}pre{direction:ltr;text-align:left;white-space:pre-wrap}[hidden]{display:none!important}@media(max-width:600px){main{padding-inline:4px}section{padding:10px}h1{font-size:27px}}\n"};
if(!Object.hasOwn(files,id))return require(id);
if(!cache.has(id)){const entry={exports:{}};cache.set(id,entry);files[id](entry,load);}
return cache.get(id).exports;
}
if(require.main===module)load('./local.cjs').startLocal();
})();
