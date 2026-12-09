import {createWebSocketSender} from "../browser/websocket-sender.mjs";
import {handleBatch} from "../server/protocol.mjs";
import {buildBatch} from "../browser/collector.mjs";
async function reviewSourceTransport({createWebSocketSender,handleBatch,buildBatch}){
  const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
  const t="2026-01-01T10:00:01.000Z",id="123456";
  const batch=(bid="a")=>buildBatch({expectedIds:[id],records:[{securityId:id,measuredAt:t,market:{Key:id,LastKnownRate:100},sourceTimes:{}}]},bid,t);
  const wire=b=>JSON.stringify({type:"batch",...b});
  const throws=fn=>{try{fn();return false;}catch{return true;}};
  function harness(opts={}){
    const sockets=[],timers=new Map(),events=[];let n=0;
    const s=createWebSocketSender({schedule:(fn,ms)=>{timers.set(++n,{fn,ms});return n;},cancel:k=>timers.delete(k),onEvent:e=>events.push(e),socketFactory:()=>{
      const handlers={};const ws={sent:[],addEventListener(k,f){(handlers[k]??=[]).push(f);},emit(k,e={}){for(const f of handlers[k]??[])f(e);},send(w){this.sent.push(w);},close(){this.emit("close");}};sockets.push(ws);return ws;},...opts});
    function fire(ms){const entry=[...timers].find(([,v])=>v.ms===ms);if(!entry)throw Error("missing timer");timers.delete(entry[0]);entry[1].fn();}
    s.start();sockets[0].emit("open");return {s,sockets,events,fire};
  }
  const a=batch(),expected=wire(a);
  const mutated=harness({validate:b=>{b.other="bad";b.records[0].market.Other=1;b.batchId="wrong";b.receivedCount=9;}});
  mutated.s.enqueue(a);
  check(mutated.sockets[0].sent[0]===expected&&mutated.s.state().headBatchId==="a","custom validator cannot mutate queued envelope or identity");
  const err=harness({validate:()=>{throw Error("opaque callback text");}});
  check(throws(()=>err.s.enqueue(a))&&err.events.at(-1).reason==="Invalid market batch"&&err.s.state().pendingBatches===0,"validator failure counted and safe event");
  const h=harness({maxBatches:2});h.s.enqueue(a);h.s.enqueue(batch("b"));check(h.s.enqueue(a).duplicate&&h.s.state().pendingBatches===2,"duplicate enqueue does not grow queue");
  check(throws(()=>h.s.enqueue(batch("c")))&&h.s.state().pendingBatches===2,"overflow preserves accepted queue");
  a.records[0].market.LastKnownRate=200;
  h.sockets[0].emit("close");h.fire(1000);h.sockets[1].emit("open");
  check(h.sockets[1].sent[0]===expected,"retry exact bytes despite mutation");
  const ack=(ws,bid,extra={})=>ws.emit("message",{data:JSON.stringify({version:2,type:"persisted",batchId:bid,persistedCount:1,...extra})});
  ack(h.sockets[0],"a");check(h.s.state().confirmedBatches===0,"old socket receipt ignored");
  ack(h.sockets[1],"a",{unexpected:"bad"});check(h.s.state().pendingBatches===2&&!h.s.state().connected,"unexpected acknowledgement field retains queue");
  h.fire(1000);h.sockets[2].emit("open");h.fire(5000);check(h.s.state().pendingBatches===2,"lost acknowledgement retains queue");
  h.fire(1000);h.sockets[3].emit("open");ack(h.sockets[3],"a");check(h.s.state().confirmedBatches===1&&h.s.state().headBatchId==="b","matching receipt advances FIFO");
  h.sockets[3].emit("message",{data:JSON.stringify({version:2,type:"rejected",batchId:"b",code:"BATCH_CONFLICT"})});check(!h.s.state().running&&h.s.state().pendingBatches===1,"rejection pauses without dropping queue");
  const valid=batch();let saved;
  const res=await handleBatch(wire(valid),{onValidated:b=>{b.other="bad";b.records=[];b.receivedCount=0;},persist:async b=>{saved=b;return {committed:true,persistedCount:b.receivedCount};}});
  check(saved?.version===2&&saved.records.length===1&&res.reply?.persistedCount===1,"telemetry cannot mutate validated persistence payload");
  const incorrect=await handleBatch(wire(valid),{persist:async b=>{b.receivedCount=0;return {committed:true,persistedCount:0};}});
  check(incorrect.close===1011,"receipt count checked against original validated count");
  return checks;
}
const checks=await reviewSourceTransport({createWebSocketSender,handleBatch,buildBatch});
for(const label of checks)console.log("PASS",label);
