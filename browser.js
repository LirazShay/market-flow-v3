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
