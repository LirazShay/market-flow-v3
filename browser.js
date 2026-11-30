(function (root) {
  "use strict";

  const Engine = root.MarketFlowV3Engine;
  if (!Engine) throw new Error("יש לטעון קודם את engine.js");
  if (root.MarketFlowV3) {
    root.MarketFlowV3.mount();
    return;
  }

  const reasons = {target: "יעד רווח", stop: "סף הפסד", timeout: "זמן החזקה", expired: "תוקף הפקודה", gap: "פער בנתונים"};
  const kinds = {"buy-signal": "החלטת קנייה", "buy-filled": "קנייה מדומה", "buy-cancelled": "קנייה בוטלה",
    "sell-signal": "החלטת מכירה", "sell-filled": "מכירה מדומה", unresolved: "פוזיציה לא מתומחרת"};
  const number = new Intl.NumberFormat("he-IL", {maximumFractionDigits: 2, minimumFractionDigits: 2});
  const money = value => value == null ? "—" : number.format(value) + " ₪";
  const MAX_FILE_BYTES = 64 * 1024 * 1024;
  const RECORDING_WINDOW = 180;
  let activePanel = null;

  const styles = `
    :host {all:initial; position:fixed; inset:0; z-index:2147483000; display:block; background:#101922;
      color:#eef4f7; direction:rtl; font:15px/1.5 system-ui,Arial,sans-serif; color-scheme:dark; overflow:auto}
    * {box-sizing:border-box}
    main {max-width:1440px; margin:0 auto; padding:clamp(16px,4vw,56px)}
    header,.actions,.settings,.metrics {display:flex; gap:12px; flex-wrap:wrap; align-items:center}
    header {justify-content:space-between; margin-bottom:20px}
    h1,h2,p {margin:0}
    h1 {font-size:clamp(26px,4vw,42px); letter-spacing:-.03em}
    h2 {font-size:19px; margin-bottom:12px}
    .settings,.actions {margin-bottom:14px}
    label {display:grid; gap:4px; color:#c1d3dd; font-size:13px}
    input[type=number],button {font:inherit; background:#172731; color:#eef4f7; padding:8px 12px;
      border:1px solid #39515e; border-radius:6px}
    input[type=number] {width:112px}
    button {cursor:pointer; font-weight:600}
    button.primary {background:#a9ebcc; color:#0d2421; border-color:#a9ebcc}
    button:disabled {opacity:.45; cursor:default}
    button:focus-visible,input:focus-visible {outline:2px solid #a9ebcc; outline-offset:3px}
    .notice {padding:10px 0 14px; color:#c8dadf}
    .notice[data-error=true] {color:#ffc3ad}
    .metrics {align-items:stretch; margin:10px 0 24px}
    .metric {min-width:135px; flex:1; border:1px solid #2a4350; border-radius:8px; padding:12px; background:#17242d}
    .metric span {display:block; color:#c5d6df; font-size:13px}
    .metric b {display:block; font-size:23px; font-variant-numeric:tabular-nums; margin-top:3px}
    .table {overflow:auto; border:1px solid #2a4350; border-radius:8px}
    table {border-collapse:collapse; width:100%; white-space:nowrap; text-align:right; font-variant-numeric:tabular-nums}
    th,td {padding:9px 12px; border-bottom:1px solid #263b46}
    th {background:#172731; color:#d4e4ea}
    tbody tr:last-child td {border-bottom:0}
    .empty {padding:14px; color:#c5d6df}
    .positive {color:#a9ebcc} .negative {color:#ffbca6}
  `;

  function mount() {
    if (activePanel) return activePanel;
    const host = document.createElement("section");
    const shadow = host.attachShadow({mode: "open"});
    function add(parent, tag, text, className) {
      const node = document.createElement(tag);
      if (text) node.textContent = text;
      if (className) node.className = className;
      parent.append(node);
      return node;
    }
    function input(parent, label, value, step, max) {
      const field = add(add(parent, "label", label), "input");
      Object.assign(field, {type: "number", value, step, min: step, max, required: true});
      return field;
    }
    function button(parent, label, action, className) {
      const node = add(parent, "button", label, className);
      node.type = "button";
      node.addEventListener("click", action);
      return node;
    }
    add(shadow, "style", styles);
    const main = add(shadow, "main");
    const header = add(main, "header");
    add(header, "h1", "Market Flow v3 · מסחר מדומה");
    const isLeumi = root.location.origin === "https://hb2.bankleumi.co.il";
    if (isLeumi) button(header, "סגור", close);
    const settings = add(main, "div", null, "settings");
    const budget = input(settings, "תקציב (₪)", 5000, 1, 100000000);
    const target = input(settings, "יעד נטו לעסקה (₪)", 1, 0.01, 100000000);
    const loss = input(settings, "סף הפסד (₪)", 20, 0.01, 100000000);
    const hold = input(settings, "החזקה מרבית (שניות)", 60, 1, 3600);
    const delay = input(settings, "השהיית ביצוע (מ״ש)", 1000, 1, 30000);
    const fields = [budget, target, loss, hold, delay];
    add(main, "p", "עמלה לכל צד 0.07%, מינימום 3 ₪. התוצאות אחרי עמלות ולפני מס.", "notice");
    const actions = add(main, "div", null, "actions");
    const demo = button(actions, "הרץ דוגמה", () => runReplay(Engine.demoBatches(), "דוגמה סינתטית"), "primary");
    const file = add(actions, "input");
    file.type = "file";
    file.accept = ".json,application/json";
    file.hidden = true;
    const choose = button(actions, "פתח הקלטת JSON", () => file.click());
    file.addEventListener("change", importFile);
    const start = isLeumi ? button(actions, "התחל מנתוני לאומי", startLive) : null;
    const stop = isLeumi ? button(actions, "עצור קליטה", stopLive) : null;
    const save = isLeumi ? button(actions, "ייצא דגימות", saveCapture) : null;
    const exportJournal = button(actions, "ייצא יומן", () => download("market-flow-v3-journal.json", {
      source, settings: engine.settings, summary: engine.snapshot(), events: journal
    }));
    const notice = add(main, "p", "בחר הקלטה או הרץ את הדוגמה.", "notice");
    notice.setAttribute("role", "status");
    const metrics = add(main, "div", null, "metrics");
    const values = ["רווח ממומש", "נטו לדקת הקלטה", "עסקאות שנסגרו", "דגימות", "ציטוטים תקינים", "פוזיציה"].map(label => {
      const item = add(metrics, "div", null, "metric");
      add(item, "span", label);
      return add(item, "b", "—");
    });
    add(main, "h2", "יומן החלטות וביצועים");
    const table = add(add(main, "div", null, "table"), "table");
    const headings = add(add(table, "thead"), "tr");
    for (const name of ["שניות מתחילת הרצף", "פעולה", "מניה", "יחידות", "שער (₪)", "רווח נטו", "סיבה"]) {
      const cell = add(headings, "th", name);
      cell.scope = "col";
    }
    const body = add(table, "tbody");
    const empty = add(main, "p", "הפעולות יופיעו כאן במהלך ההרצה.", "empty");
    let engine = null, journal = [], capture = [], source = null, firstMs = 0;
    let collector = null, reading = false, stopping = false, active = true, repaint = null;
    let sourceError = null;

    function status(message, error = false) {
      notice.textContent = message;
      notice.dataset.error = String(error);
    }

    function syncButtons() {
      const busy = reading || !!collector || stopping;
      for (const control of [demo, choose, ...fields]) control.disabled = busy;
      exportJournal.disabled = !engine?.snapshot().count;
      if (start) {
        start.disabled = busy;
        stop.disabled = !collector || stopping;
        save.disabled = capture.length === 0;
      }
    }

    function createSession(label) {
      for (const field of fields) if (!field.reportValidity()) throw new Error("יש לתקן את ערכי ההגדרות");
      return {label, events: [], options: {budgetNis: budget.valueAsNumber, targetNis: target.valueAsNumber,
        maxLossNis: loss.valueAsNumber, holdMs: hold.valueAsNumber * 1000, latencyMs: delay.valueAsNumber,
        buyTimeoutMs: Math.max(4000, delay.valueAsNumber + 3000)}};
    }

    function applySession(session, nextEngine, nextFirstMs) {
      source = session.label;
      journal = session.events;
      engine = nextEngine;
      firstMs = nextFirstMs;
    }

    function render() {
      if (!active) return;
      const state = engine?.snapshot();
      if (!state) { syncButtons(); return; }
      const position = state.unresolved ? "לא מתומחרת" : state.position ?
        state.position.name + " · " + money(state.openNetNis) : state.pending?.side === "buy" ? "ממתינה לקנייה" : "אין";
      const display = [money(state.realizedNis), money(state.netPerMinute),
        state.closed + " · " + state.wins + " רווחיות", state.count, state.quoteCount, position];
      display.forEach((value, index) => { values[index].textContent = String(value); });
      body.replaceChildren();
      for (const event of journal.slice(-100).reverse()) {
        const row = add(body, "tr");
        const columns = [((event.timeMs - firstMs) / 1000).toFixed(1), kinds[event.type],
          event.name, event.units, money(event.priceNis ?? event.limitNis ?? event.indicativeBidNis),
          money(event.netNis), reasons[event.reason] ?? (event.type === "buy-signal" ? "BID עולה ומרווח צר" : "—")];
        columns.forEach((value, index) => add(row, "td", String(value ?? "—"),
          index === 5 && event.netNis ? (event.netNis > 0 ? "positive" : "negative") : ""));
      }
      empty.hidden = journal.length > 0;
      syncButtons();
    }

    function runReplay(data, label) {
      try {
        const session = createSession(label);
        const nextEngine = Engine.createEngine(session.options, event => session.events.push(event));
        let first = null;
        for (const batch of Engine.readRecording(data)) {
          nextEngine.ingest(batch);
          first ??= batch.timeMs;
        }
        if (first === null) throw new Error("הקובץ אינו מכיל רצף דגימות");
        applySession(session, nextEngine, first);
        const summary = nextEngine.snapshot();
        const outcome = summary.unresolved ? "פוזיציה נשארה ללא תמחור בגלל פער." :
          summary.position ? "ההקלטה הסתיימה עם פוזיציה פתוחה." : "הרצה הושלמה.";
        status(label + " · " + outcome);
        render();
      } catch (error) { status(error.message, true); }
    }

    async function importFile() {
      const selected = file.files[0];
      file.value = "";
      if (!selected || reading || collector) return;
      if (selected.size > MAX_FILE_BYTES) { status("הקובץ גדול מ־64 MB. העלה מקטע קצר יותר.", true); return; }
      reading = true;
      syncButtons();
      try {
        const data = JSON.parse(await selected.text());
        if (!active) return;
        runReplay(data, selected.name);
      } catch (error) { status("קריאת ההקלטה נכשלה. " + error.message, true); }
      finally { reading = false; syncButtons(); }
    }

    function scheduleRender() {
      if (repaint !== null) return;
      repaint = root.requestAnimationFrame(() => { repaint = null; render(); });
    }

    async function startLive() {
      if (!isLeumi || collector || stopping || reading) return;
      try {
        const adapter = root.MarketFlowV3LeumiAdapter ?? root.MarketFlow005SourceAdapter;
        if (typeof adapter?.createAdapter !== "function") {
          throw new Error("הרץ את הקובץ המלא market-flow-v3.js.");
        }
        if (root[adapter.SINGLETON_KEY] || root.MarketFlow005Bundle) {
          throw new Error("ניסוי 005 כבר נטען בטאב. פתח טאב נקי של לאומי והרץ בו את market-flow-v3.js.");
        }
        const session = createSession("נתוני לאומי · ביצוע מדומה");
        const nextEngine = Engine.createEngine(session.options, event => session.events.push(event));
        let names = null;
        const instance = adapter.createAdapter({intervalMs: 1000, onCycle(cycle) {
          if (!active || collector !== instance || stopping) return;
          names ??= new Map(instance.getUniverse().catalog.map(item => [item.securityId, item.name]));
          const batch = Engine.fromExperiment005Cycle(cycle, names);
          nextEngine.ingest(batch);
          if (!capture.length) firstMs = batch.timeMs;
          capture.push(batch);
          if (capture.length > RECORDING_WINDOW) capture.shift();
          scheduleRender();
        }, onStatus(state) {
          if (state.phase === "error" || state.lastErrorCode) sourceError = state.lastErrorCode ?? "SOURCE_ERROR";
          if (state.phase === "running" && !state.publishedCycleId && !stopping) status("לאומי · ממתין לדגימה ראשונה…");
          if (state.phase === "running" && state.publishedCycleId === 1 && !stopping) status(session.label);
        }});
        sourceError = null;
        capture = [];
        collector = instance;
        applySession(session, nextEngine, 0);
        status("לאומי · טוען רשימת מניות…");
        render();
        try { await instance.start(); }
        finally {
          if (collector === instance && !stopping) await stopLive(sourceError);
        }
      } catch (error) { status("קליטת לאומי נעצרה. " + error.message, true); syncButtons(); }
    }

    async function stopLive(failure = null) {
      if (!collector || stopping) return !collector;
      stopping = true;
      syncButtons();
      try {
        await collector.stopAndDrain();
        collector = null;
        status(typeof failure === "string" ? "קליטת לאומי נעצרה. " + failure : "קליטת לאומי נעצרה.", typeof failure === "string");
        return true;
      } catch (error) {
        status("המתנה לסיום בקשות לאומי. אפשר לנסות לעצור שוב. " + error.message, true);
        return false;
      } finally { stopping = false; syncButtons(); }
    }

    function download(name, data) {
      const url = URL.createObjectURL(new Blob([JSON.stringify(data)], {type: "application/json"}));
      const anchor = document.createElement("a");
      Object.assign(anchor, {href: url, download: name});
      anchor.click();
      root.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function saveCapture() { download("market-flow-v3-quotes.json", {format: "market-flow-v3-quotes", batches: capture}); }

    async function close() {
      if (collector && !(await stopLive())) return;
      active = false;
      if (repaint !== null) root.cancelAnimationFrame(repaint);
      host.remove();
      activePanel = null;
    }

    (document.body ?? document.documentElement).append(host);
    activePanel = Object.freeze({close, getState: () => engine?.snapshot() ?? null});
    syncButtons();
    return activePanel;
  }

  root.MarketFlowV3 = Object.freeze({mount});
  mount();
})(globalThis);
