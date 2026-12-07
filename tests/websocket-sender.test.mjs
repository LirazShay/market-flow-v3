import { createWebSocketSender } from '../browser/websocket-sender.mjs';

function testSender(createWebSocketSender) {
  const checks=[];
  function check(condition,label){if(!condition)throw Error(label);checks.push(label);}
  function throws(fn,label){let failed=false;try{fn();}catch{failed=true;}check(failed,label);}
  function harness(options={}){
    const sockets=[],events=[],timers=new Map();let id=0;
    const transport=createWebSocketSender({
      socketFactory:url=>{
        const handlers={};
        const s={url,sent:[],closed:false,addEventListener(k,fn){(handlers[k]??=[]).push(fn);},
          emit(k,data={}){for(const fn of handlers[k]??[])fn(data);},
          send(wire){if(this.failSend)throw Error("send");this.sent.push(wire);},
          close(){this.closed=true;this.emit("close");}};
        sockets.push(s);return s;
      },
      onEvent:e=>events.push(e),schedule:(fn,ms)=>{timers.set(++id,{fn,ms});return id;},
      cancel:handle=>timers.delete(handle),...options
    });
    function fire(ms){const item=[...timers].find(([,v])=>v.ms===ms);if(!item)throw Error("missing timer "+ms);timers.delete(item[0]);item[1].fn();}
    return {transport,sockets,events,timers,fire};
  }
  function batch(id,value=0){const securityId="SYN-0001",t="2026-01-01T10:00:01.000Z";return {version:1,sourceKind:"synthetic",batchId:id,collectedAt:t,expectedCount:1,receivedCount:1,missingIds:[],complete:true,records:[{measurementId:JSON.stringify([id,securityId]),securityId,measuredAt:t,market:{Key:securityId,SyntheticValue:value},sourceTimes:{}}]};}
  function ack(s,id,count=1,type="persisted"){s.emit("message",{data:JSON.stringify({version:1,type,batchId:id,persistedCount:count})});}
  const h=harness(), t=h.transport;
  throws(()=>t.enqueue(batch("stopped")),"stopped transport rejects new batch");
  t.start();t.start();
  check(h.sockets.length===1&&h.sockets[0].url==="ws://127.0.0.1:8765/ingest","single fixed loopback connection");
  const a=batch("a"),b=batch("b");
  t.enqueue(a);t.enqueue(b);
  check(t.enqueue(a).duplicate===true&&t.state().pendingBatches===2,"identical queued retry is deduplicated");
  throws(()=>t.enqueue(batch("a",8)),"conflicting batch identity rejected");
  a.records[0].market.SyntheticValue=8;
  check(h.sockets[0].sent.length===0,"no send until open");
  h.sockets[0].emit("open");
  const wire=h.sockets[0].sent[0];
  check(JSON.parse(wire).records[0].market.SyntheticValue===0&&h.sockets[0].sent.length===1,"immutable FIFO head transmitted");
  check(t.state().confirmedBatches===0&&t.state().awaiting,"send is not persistence");
  h.sockets[0].emit("close");
  check(!t.state().connected&&t.state().pendingBatches===2,"disconnect retains all unconfirmed batches");
  h.fire(1000);h.sockets[1].emit("open");
  check(h.sockets[1].sent[0]===wire,"reconnect retries exact same wire identity");
  ack(h.sockets[0],"a");
  check(t.state().confirmedBatches===0,"old socket acknowledgement ignored");
  ack(h.sockets[1],"a");
  check(t.state().confirmedBatches===1&&t.state().pendingBatches===1&&JSON.parse(h.sockets[1].sent[1]).batchId==="b","valid persistence releases head and sends next");
  ack(h.sockets[1],"b",0);
  check(t.state().pendingBatches===1&&t.state().confirmedBatches===1,"incorrect count not accepted");
  h.fire(1000);h.sockets[2].emit("open");
  h.fire(5000);
  check(t.state().pendingBatches===1&&!t.state().connected,"ack timeout retains pending batch");
  h.fire(1000);h.sockets[3].emit("open");ack(h.sockets[3],"b");
  check(t.state().confirmedBatches===2&&t.state().pendingBatches===0&&t.state().pendingBytes===0,"retry succeeds and clears memory accounting");
  t.enqueue(batch("c"));ack(h.sockets[3],"c",1,"rejected");
  check(!t.state().running&&t.state().pendingBatches===1&&t.state().rejectedBatches===1&&h.timers.size===0,"explicit rejection pauses with queue retained");
  t.start();h.sockets[4].emit("open");ack(h.sockets[4],"c");
  t.stop();
  check(!t.state().running&&h.timers.size===0&&t.state().confirmedBatches===3,"manual resume and stop");
  const small=harness({maxBatches:1});small.transport.start();small.transport.enqueue(batch("a"));
  throws(()=>small.transport.enqueue(batch("b")),"queue overflow throws");
  check(small.events.some(e=>e.type==="overflow")&&small.transport.state().pendingBatches===1,"overflow explicit; existing queue preserved");
  const sized=harness({maxBytes:100,maxMessageBytes:100});sized.transport.start();
  throws(()=>sized.transport.enqueue(batch("large")),"oversized message rejected");
  check(sized.transport.state().pendingBatches===0,"oversized message never queued");
  const waiting=harness();waiting.transport.start();waiting.fire(5000);
  check(waiting.sockets[0].closed&&waiting.transport.state().running,"connection timeout closes socket");
  waiting.fire(1000);waiting.sockets[1].emit("open");waiting.sockets[1].failSend=true;
  waiting.transport.enqueue(batch("fail"));
  check(!waiting.transport.state().connected&&waiting.transport.state().pendingBatches===1,"send exception keeps batch for retry");
  waiting.transport.stop();
  check(waiting.timers.size===0&&waiting.transport.state().pendingBatches===1,"stop cancels reconnect and retains pending");
  const invalid=harness();invalid.transport.start();invalid.sockets[0].emit("open");invalid.transport.enqueue(batch("a"));
  invalid.sockets[0].emit("message",{data:"not json"});
  check(!invalid.transport.state().connected&&invalid.transport.state().pendingBatches===1,"malformed acknowledgement fails safely");
  throws(()=>invalid.transport.enqueue({...batch("real"),sourceKind:"live"}),"live source rejected at transport boundary");
  return checks;
}

const checks=testSender(createWebSocketSender);
for (const label of checks) console.log('PASS',label);
console.log(checks.length+' checks passed');
