import {createWebSocketSender,utf8Bytes} from "../browser/websocket-sender.mjs";
import {validateBatch} from "../browser/contract.mjs";
import {createIngressGate} from "../server/ingress-gate.mjs";
import {createSyntheticClient} from "../browser/synthetic-client.mjs";
async function reviewTests({createWebSocketSender,createIngressGate,createSyntheticClient,utf8Bytes,validate}){
  const checks=[];function check(ok,label){if(!ok)throw Error(label);checks.push(label);}
  function throws(fn,label){let failed=false;try{fn();}catch{failed=true;}check(failed,label);}
  const t="2026-01-01T10:00:01.000Z";
  function batch(id,value=0){return {version:1,sourceKind:"synthetic",batchId:id,collectedAt:t,expectedCount:1,receivedCount:1,missingIds:[],complete:true,records:[{measurementId:JSON.stringify([id,"SYN-0001"]),securityId:"SYN-0001",measuredAt:t,market:{Key:"SYN-0001",SyntheticValue:value},sourceTimes:{}}]};}
  function harness(opts={}){
    let n=0;const sockets=[],events=[],timers=new Map(),archive=[];
    const s=createWebSocketSender({validate,socketFactory:url=>{
      const handlers={};const ws={url,sent:[],closed:false,addEventListener(k,fn){(handlers[k]??=[]).push(fn);},emit(k,data={}){for(const f of handlers[k]??[])f(data);},send(wire){this.sent.push(wire);},close(){this.closed=true;this.emit("close");}};sockets.push(ws);return ws;
    },schedule:(fn,ms)=>{timers.set(++n,{fn,ms});archive.push({fn,ms});return n;},cancel:id=>timers.delete(id),onEvent:e=>events.push(e),...opts});
    function fire(ms){const it=[...timers].find(([,v])=>v.ms===ms);if(!it)throw Error("timer missing");timers.delete(it[0]);it[1].fn();}
    return {s,sockets,events,timers,archive,fire};
  }
  function ack(ws,id,count=1,extra={}){ws.emit("message",{data:JSON.stringify({version:1,type:"persisted",batchId:id,persistedCount:count,...extra})});}
  check(utf8Bytes("aא😀")===7&&utf8Bytes("é")===2,"UTF-8 byte accounting");
  const h=harness();h.s.start();const ws=h.sockets[0];
  const oldDeadline=h.archive[0].fn;
  h.s.enqueue(batch("a","שלום"));h.s.enqueue(batch("b"));ws.emit("open");
  const wire=ws.sent[0];check(h.s.state().pendingBytes===utf8Bytes(wire)+utf8Bytes(JSON.stringify({type:"batch",...batch("b")})),"exact wire queue size");
  oldDeadline();check(h.s.state().connected&&h.s.state().awaiting,"stale connection deadline cannot close active socket");
  ws.emit("open");check(ws.sent.length===1&&h.s.state().awaiting,"duplicate open cannot clear ACK deadline");
  const oldAck=h.archive.at(-1).fn;ack(ws,"a");oldAck();
  check(h.s.state().confirmedBatches===1&&h.s.state().awaiting&&ws.sent.length===2,"stale ACK deadline cannot affect next batch");
  ws.emit("close");const retry=h.archive.at(-1).fn;h.s.stop();h.s.start();retry();
  check(h.sockets.length===2&&h.s.state().pendingBatches===1,"stale retry cannot create second connection");
  h.sockets[1].emit("open");check(JSON.parse(h.sockets[1].sent[0]).batchId==="b","reconnect retains immutable head");
  ack(ws,"b");check(h.s.state().confirmedBatches===1,"old socket ACK ignored");
  ack(h.sockets[1],"b",0);check(h.s.state().pendingBatches===1&&!h.s.state().connected,"incorrect count retains batch");
  h.fire(1000);h.sockets[2].emit("open");ack(h.sockets[2],"b");check(h.s.state().pendingBytes===0&&h.s.state().confirmedBatches===2,"correct confirmation releases batch");
  const bad=batch("bad");bad.records[0].market.SyntheticValue={invalid:true};throws(()=>h.s.enqueue(bad),"invalid market rejected before queue");
  const extra={...batch("extra"),type:"batch"};throws(()=>h.s.enqueue(extra),"envelope override rejected");
  const empty={...batch("empty"),receivedCount:0,complete:false,missingIds:["SYN-0001"],records:[]};throws(()=>h.s.enqueue(empty),"empty batch not queued");
  check(h.s.state().droppedBatches===3&&h.s.state().pendingBatches===0,"rejected input loss counted");
  const q=harness({maxBatches:1});q.s.start();q.s.enqueue(batch("a"));throws(()=>q.s.enqueue(batch("b")),"bounded queue overflow");
  check(q.s.state().droppedBatches===1&&q.s.state().pendingBatches===1,"overflow observable");
  q.sockets[0].emit("open");ack(q.sockets[0],"a",1,{type:"rejected",code:"BATCH_CONFLICT"});
  check(!q.s.state().running&&q.s.state().pendingBatches===1&&q.events.at(-1).code==="BATCH_CONFLICT","server rejection retains code and batch");
  let release;const gate=createIngressGate();const first=gate.run(()=>new Promise(r=>release=r));await Promise.resolve();
  check((await gate.run(()=>{throw Error("must not execute");})).close===1013,"global gate rejects overlapping writes");
  let drained=false;const drain=gate.drain().then(()=>drained=true);await Promise.resolve();
  check(!drained&&gate.closing(),"shutdown waits for outstanding write");release({reply:{type:"persisted"}});await first;await drain;
  check(drained&&!gate.busy()&&(await gate.run(()=>{})).close===1013,"drained gate rejects new work");
  let event,stops=0,starts=0;
  const client=createSyntheticClient({source:()=>{},onEvent:()=>{throw Error("observer");},senderFactory:({onEvent})=>{event=onEvent;return {start(){},stop(){},state:()=>({}),enqueue(){}};},collectorFactory:()=>({start(){starts++;},stop(){stops++;}})});
  event({type:"rejected"});check(stops===1&&starts===1,"rejection pauses collector outside UI");
  client.resume();check(starts===2,"explicit resume restarts collector");
  return checks;
}
const checks=await reviewTests({createWebSocketSender,createIngressGate,createSyntheticClient,utf8Bytes,validate:validateBatch});
for(const label of checks)console.log("PASS",label);
