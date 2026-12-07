// Loopback-only transport for the synthetic collector.
function createWebSocketSender({
  socketFactory = url => new WebSocket(url),
  onEvent = () => {},
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = handle => clearTimeout(handle),
  retryMs = 1000, timeoutMs = 5000,
  maxBatches = 30, maxBytes = 32 * 1024 * 1024,
  maxMessageBytes = 4 * 1024 * 1024
} = {}) {
  const url = "ws://127.0.0.1:8765/ingest";
  for (const value of [retryMs, timeoutMs, maxBatches, maxBytes, maxMessageBytes]) {
    if (!Number.isSafeInteger(value) || value < 1) throw new TypeError("Invalid transport limit");
  }
  if (retryMs < 100 || maxMessageBytes > maxBytes) throw new TypeError("Invalid retry or size limit");
  let running = false, socket = null, connected = false, awaiting = false;
  let deadline = null, retry = null, pendingBytes = 0, confirmedBatches = 0, rejectedBatches = 0;
  const queue = [];
  function emit(event) {
    // An observer must not interrupt the transport state machine.
    try { onEvent(event); } catch { /* observer error is outside transport */ }
  }
  function state() {
    return {running, connected, awaiting, pendingBatches:queue.length,
      pendingBytes, confirmedBatches, rejectedBatches, headBatchId:queue[0]?.id ?? null};
  }
  function clearDeadline() {
    if (deadline !== null) { cancel(deadline); deadline = null; }
  }
  function detach() {
    clearDeadline();
    const old = socket;
    socket = null; connected = false; awaiting = false;
    if (old) { try { old.close(); } catch {} }
  }
  function later(reason) {
    detach();
    emit({type:"disconnected", reason, ...state()});
    if (running && retry === null) {
      retry = schedule(() => { retry = null; connect(); }, retryMs);
    }
  }
  function armDeadline(reason) {
    clearDeadline();
    deadline = schedule(() => { deadline = null; later(reason); }, timeoutMs);
  }
  function pump() {
    if (!running || !connected || !socket || awaiting || !queue.length) return;
    const head = queue[0];
    awaiting = true;
    armDeadline("persistence acknowledgement timeout");
    try {
      socket.send(head.wire);
    } catch {
      later("socket send failed");
      return;
    }
    emit({type:"sent", batchId:head.id, ...state()});
  }
  function handleMessage(event) {
    let reply;
    try { if (typeof event.data !== "string") throw Error("not text"); reply = JSON.parse(event.data); }
    catch { later("invalid acknowledgement"); return; }
    const head = queue[0];
    if (!awaiting || !head || !reply || reply.version !== 1 || reply.batchId !== head.id) {
      later("unexpected acknowledgement"); return;
    }
    if (reply.type === "rejected") {
      rejectedBatches++;
      stop();
      emit({type:"rejected", batchId:head.id, reason:"server rejected batch; retained for inspection", ...state()});
      return;
    }
    if (reply.type !== "persisted" || !Number.isSafeInteger(reply.persistedCount) ||
        reply.persistedCount !== head.count) {
      later("invalid persistence acknowledgement"); return;
    }
    clearDeadline();
    awaiting = false;
    queue.shift();
    pendingBytes -= head.bytes;
    confirmedBatches++;
    emit({type:"persisted", batchId:head.id, persistedCount:reply.persistedCount, ...state()});
    pump();
  }
  function connect() {
    if (!running || socket) return;
    let candidate;
    try {
      candidate = socketFactory(url);
      socket = candidate;
      armDeadline("connection timeout");
      candidate.addEventListener("open", () => {
        if (socket !== candidate || !running) return;
        clearDeadline(); connected = true;
        emit({type:"connected", ...state()});
        pump();
      });
      candidate.addEventListener("message", event => {
        if (socket === candidate && running && connected) handleMessage(event);
      });
      candidate.addEventListener("close", () => {
        if (socket === candidate) later("socket closed");
      });
      candidate.addEventListener("error", () => {
        if (socket === candidate) later("socket error");
      });
    } catch {
      later("socket creation failed");
    }
  }
  function start() {
    if (running) return;
    running = true;
    connect();
  }
  function stop() {
    running = false;
    if (retry !== null) { cancel(retry); retry = null; }
    detach();
    emit({type:"stopped", ...state()});
  }
  function enqueue(batch) {
    if (!running) throw new Error("Transport is stopped");
    if (!batch || batch.version !== 1 || batch.sourceKind !== "synthetic" ||
        typeof batch.batchId !== "string" || !batch.batchId ||
        !Array.isArray(batch.records) || batch.receivedCount !== batch.records.length) {
      throw new TypeError("Expected a synthetic batch v1");
    }
    const wire = JSON.stringify({type:"batch", ...batch});
    // Conservative UTF-8 upper bound, independent of browser TextEncoder availability.
    const bytes = wire.length * 3;
    const prior = queue.find(item => item.id === batch.batchId);
    if (prior) {
      if (prior.wire !== wire) throw new Error("Batch identifier collision");
      return {queued:true, duplicate:true};
    }
    if (bytes > maxMessageBytes || queue.length >= maxBatches || pendingBytes + bytes > maxBytes) {
      emit({type:"overflow", batchId:batch.batchId, reason:"queue or message limit exceeded", ...state()});
      throw new Error("Transport queue full or batch too large; batch not accepted");
    }
    queue.push({id:batch.batchId, count:batch.receivedCount, wire, bytes});
    pendingBytes += bytes;
    emit({type:"queued", batchId:batch.batchId, ...state()});
    pump();
    return {queued:true, duplicate:false};
  }
  return {start, stop, enqueue, state};
}

export { createWebSocketSender };
