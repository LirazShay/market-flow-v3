import {createCollector} from "../browser/collector.mjs";
import {createWebSocketSender} from "../browser/websocket-sender.mjs";
import {handleBatch,marketFields,validateBatch} from "../server/protocol.mjs";
import {createStore} from "../server/store-core.mjs";
import {createIngressGate} from "../server/ingress-gate.mjs";
import {createIngressMetrics} from "../server/ingress-metrics.mjs";

// Isolated cross-component fixture: no bank, network, or persistent user database.
async function reviewPipeline(){
  const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
  const clone=x=>JSON.parse(JSON.stringify(x));
  const t="2026-01-01T10:00:01.000Z",r="2026-01-01T10:00:02.000Z",s="2026-01-01T10:00:03.000Z";
  let rows=[],tx=null,failCommit=false,hold=null,commits=0;
  const db={async begin(){tx=clone(rows);},async lookup(id,kind){return clone(tx.filter(x=>x.batch_id===id&&x.source_kind===kind));},
    async insert(input){tx.push(...clone(input).map(x=>({...x,stored_at:s})));},
    async commit(){if(hold)await hold;if(failCommit)throw Error("fixture commit failure");rows=tx;tx=null;commits++;},
    async rollback(){tx=null;},async count(kind){return String(rows.filter(x=>x.source_kind===kind).length);},
    async dashboard(page){return {...page,rows:clone(rows.filter(x=>x.source_kind===page.sourceKind).slice(page.offset,page.offset+page.limit))};},async close(){}};
  const store=createStore({db,hash:x=>x,validate:b=>validateBatch(b,marketFields,b.sourceKind),now:()=>r});
  const gate=createIngressGate();
  function pipeline(kind){
    const ids=kind==="synthetic"?["SYN-0001","SYN-0002"]:["123456","123457"];
    const metrics=createIngressMetrics({now:()=>Date.parse(r)});
    let snapshot={expectedIds:ids,records:[{securityId:ids[0],measuredAt:t,market:{Key:ids[0],LastKnownRate:100,DailyDealsQuantity:0,BuyLimit1:null,LastDealTimeOnly:""},sourceTimes:{LastDealTimeOnly:""}}]};
    let nextId="shared",lost=false,n=0;const events=[],sockets=[],work=[],timers=new Map(),wireLog=[];
    const sender=createWebSocketSender({sourceKind:kind,onEvent:e=>events.push(e),
      schedule:(fn,ms)=>{timers.set(++n,{fn,ms});return n;},cancel:id=>timers.delete(id),
      socketFactory:()=>{
        const handlers={};const ws={closed:false,addEventListener(k,f){(handlers[k]??=[]).push(f);},
          emit(k,e={}){for(const f of handlers[k]??[])f(e);},
          close(){if(!this.closed){this.closed=true;this.emit("close");}},
          send(wire){wireLog.push(wire);const p=gate.run(()=>handleBatch(wire,{marketFields,sourceKind:kind,persist:store.persist,receivedAt:r,onValidated:metrics.observe})).then(result=>{
            if(lost){lost=false;return result;}
            if(!this.closed){if(result.close)this.close();else this.emit("message",{data:JSON.stringify(result.reply)});}return result;
          });work.push(p);}
        };sockets.push(ws);return ws;
      }});
    const collector=createCollector({sourceKind:kind,source:async()=>clone(snapshot),send:b=>sender.enqueue(b),now:()=>t,newId:()=>nextId,
      onEvent:e=>events.push(e),scheduleDeadline:()=>1,cancelDeadline:()=>{},makeAbort:()=>null});
    function fire(ms){const entry=[...timers].find(([,v])=>v.ms===ms);if(!entry)throw Error("missing timer");timers.delete(entry[0]);entry[1].fn();}
    sender.start();sockets[0].emit("open");
    return {sender,collector,metrics,events,sockets,work,wireLog,fire,
      lose:()=>lost=true,id:v=>nextId=v,value:v=>snapshot.records[0].market.LastKnownRate=v,empty:()=>snapshot.records=[]};
  }
  const synthetic=pipeline("synthetic");
  await synthetic.collector.collectOnce();await synthetic.work[0];
  check(synthetic.sender.state().confirmedBatches===1&&await store.count()==="1","existing source traverses collector sender ingress store and receipt");
  synthetic.sender.stop();
  const market=pipeline("leumi");
  let release;hold=new Promise(resolve=>release=resolve);
  market.lose();const b=await market.collector.collectOnce();
  check(b.sourceKind==="leumi"&&b.missingIds[0]==="123457"&&!b.complete,"partial source data stays explicit");
  check(market.sender.state().pendingBatches===1&&market.sender.state().confirmedBatches===0&&rows.length===1,"handoff not durable confirmation before commit");
  release();hold=null;await market.work[0];
  check(rows.length===2&&market.sender.state().pendingBatches===1&&market.sender.state().confirmedBatches===0,"lost receipt after actual store-core commit retained");
  const saved=clone(rows);
  market.fire(5000);market.fire(1000);market.sockets[1].emit("open");await market.work[1];
  check(market.wireLog[0]===market.wireLog[1]&&market.sender.state().confirmedBatches===1&&JSON.stringify(rows)===JSON.stringify(saved),"exact retry deduplicates across full pipeline");
  check(await store.count()==="1"&&await store.count("leumi")==="1"&&rows[0].measurement_id!==rows[1].measurement_id,"same batch ID across sources stays isolated");
  const view=await store.dashboard({limit:10,offset:0,sourceKind:"leumi"});
  check(view.rows.length===1&&view.rows[0].market.DailyDealsQuantity===0&&view.rows[0].market.BuyLimit1===null&&view.rows[0].market.LastDealTimeOnly===""&&view.rows[0].missing_ids[0]==="123457","readback preserves partial metadata and raw scalars");
  check(synthetic.metrics.snapshot().last.batchId==="shared"&&market.metrics.snapshot().rowsPerSecond===0.2&&synthetic.metrics.snapshot().rowsPerSecond===0.1,"separate ingress observers count arrivals including retries");
  market.id("new");failCommit=true;await market.collector.collectOnce();await market.work[2];
  check(market.sender.state().pendingBatches===1&&rows.length===2&&!market.sender.state().connected,"commit failure no receipt and no partial history");
  failCommit=false;market.fire(1000);market.sockets[2].emit("open");await market.work[3];
  check(await store.count("leumi")==="2"&&market.sender.state().pendingBatches===0,"successful retry after rollback");
  market.id("shared");market.value(101);await market.collector.collectOnce();const conflict=await market.work[4];
  check(conflict.reply?.code==="BATCH_CONFLICT"&&!market.sender.state().running&&market.sender.state().pendingBatches===1&&await store.count("leumi")==="2","conflict stops sender and preserves original history");
  check((await store.dashboard({limit:10,offset:0})).rows.length===1,"default read remains synthetic after mixed fixture history");
  const denied=await handleBatch(market.wireLog[0],{marketFields,persist:store.persist,receivedAt:r});
  check(denied.reply?.code==="INVALID_BATCH"&&await store.count("leumi")==="2","production default still denies additional source");
  check(commits===4,"only successful insert/replay transactions committed");
  market.collector.stop();market.sender.stop();await gate.drain();await store.close();
  check((await gate.run(()=>{throw Error("must not execute");})).close===1013,"ingress closed after drain");
  return checks;
}
const checks=await reviewPipeline();
for(const label of checks)console.log("PASS",label);
