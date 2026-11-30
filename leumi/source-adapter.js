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
