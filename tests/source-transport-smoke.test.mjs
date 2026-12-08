import {createWebSocketSender} from "../browser/websocket-sender.mjs";
import {handleBatch,allowUpgrade,marketFields} from "../server/protocol.mjs";
import {buildBatch} from "../browser/collector.mjs";
async function testSourceTransport({createWebSocketSender,handleBatch,allowUpgrade,marketFields,buildBatch}){
  const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
  const t="2026-01-01T10:00:01.000Z";
  function batch(kind,bid="fixture"){
    const id=kind==="synthetic"?"SYN-0001":"123456";
    return buildBatch({expectedIds:[id],records:[{securityId:id,measuredAt:t,market:{Key:id,LastKnownRate:100},sourceTimes:{}}]},bid,t,kind);
  }
  function mock(kind,extra={}){
    const sockets=[],events=[];
    const sender=createWebSocketSender({sourceKind:kind,onEvent:e=>events.push(e),schedule:()=>1,cancel:()=>{},socketFactory:()=>{
      const handlers={};const ws={sent:[],addEventListener(k,f){(handlers[k]??=[]).push(f);},emit(k,e={}){for(const f of handlers[k]??[])f(e);},send(w){this.sent.push(w);},close(){}};sockets.push(ws);return ws;
    },...extra});sender.start();sockets[0].emit("open");return {sender,sockets,events};
  }
  const throws=fn=>{try{fn();return false;}catch{return true;}};
  const wire=b=>JSON.stringify({type:"batch",...b});
  const a=batch("leumi"),s=batch("synthetic");
  check(throws(()=>createWebSocketSender({sourceKind:"leumi"})),"no implicit additional-source socket");
  check(throws(()=>mock("unknown")),"unknown sender source rejected");
  const h=mock("leumi",{validate:()=>true});
  check(throws(()=>h.sender.enqueue(s))&&h.sender.state().pendingBatches===0,"custom validator cannot bypass source binding");
  const invalid=batch("leumi");invalid.records[0].market.Other=1;
  check(throws(()=>h.sender.enqueue(invalid)),"custom validator cannot bypass field validation");
  h.sender.enqueue(a);
  check(h.sender.state().sourceKind==="leumi"&&h.sockets[0].sent[0]===wire(a),"fixed source and exact envelope");
  let writes=0,observed=0;
  const persist=async b=>{writes++;return {committed:true,persistedCount:b.receivedCount};};
  const opts={marketFields,persist,onValidated:()=>observed++};
  const rejected=await handleBatch(wire(a),opts);
  check(rejected.reply.code==="INVALID_BATCH"&&writes===0&&observed===0,"production default refuses new source before storage and telemetry");
  check((await handleBatch(wire(s),{...opts,sourceKind:"leumi"})).reply.code==="INVALID_BATCH"&&writes===0,"fixture context refuses synthetic payload");
  check((await handleBatch(wire(a),{...opts,sourceKind:"unknown"})).close===1008&&writes===0,"invalid context fail closed");
  let release;const pending=handleBatch(wire(a),{...opts,sourceKind:"leumi",persist:()=>new Promise(r=>release=r)});
  let done=false;pending.then(()=>done=true);await Promise.resolve();check(!done,"fixture receipt awaits storage callback");
  release({committed:true,persistedCount:1});const ok=await pending;
  check(ok.reply.sourceKind==="leumi"&&ok.reply.type==="persisted"&&ok.reply.persistedCount===1,"source-tagged fixture receipt");
  h.sockets[0].emit("message",{data:JSON.stringify(ok.reply)});
  check(h.sender.state().confirmedBatches===1&&h.sender.state().pendingBatches===0,"matching source receipt releases queue");
  const wrong=mock("leumi");wrong.sender.enqueue(a);
  wrong.sockets[0].emit("message",{data:JSON.stringify({...ok.reply,sourceKind:"synthetic"})});
  check(wrong.sender.state().confirmedBatches===0&&wrong.sender.state().pendingBatches===1&&!wrong.sender.state().connected,"wrong-source receipt retained");
  const absent=mock("leumi");absent.sender.enqueue(a);
  absent.sockets[0].emit("message",{data:JSON.stringify({version:1,type:"persisted",batchId:a.batchId,persistedCount:1})});
  check(absent.sender.state().confirmedBatches===0&&absent.sender.state().pendingBatches===1,"missing source receipt rejected for additional source");
  const old=mock("synthetic");old.sender.enqueue(s);
  const oldReply=await handleBatch(wire(s),opts);
  check(!Object.hasOwn(oldReply.reply,"sourceKind"),"legacy receipt unchanged");
  old.sockets[0].emit("message",{data:JSON.stringify(oldReply.reply)});
  check(old.sender.state().confirmedBatches===1,"legacy sender receipt works");
  const empty={...a,records:[],receivedCount:0,missingIds:["123456"],complete:false};
  const n=writes;check((await handleBatch(wire(empty),{...opts,sourceKind:"leumi"})).reply.code==="EMPTY_BATCH"&&writes===n,"empty source batch not stored");
  check((await handleBatch(wire(a),{...opts,sourceKind:"leumi",persist:async()=>({committed:false,persistedCount:1})})).close===1011,"uncommitted callback not acknowledged");
  const local={host:"127.0.0.1:8765",origin:"http://127.0.0.1:8765",path:"/ingest"};
  check(allowUpgrade(local)&&!allowUpgrade({...local,origin:"https://example.org"})&&!allowUpgrade({...local,origin:undefined}),"same-origin gate unchanged");
  return checks;
}
const checks=await testSourceTransport({createWebSocketSender,handleBatch,allowUpgrade,marketFields,buildBatch});
for(const label of checks)console.log("PASS",label);
