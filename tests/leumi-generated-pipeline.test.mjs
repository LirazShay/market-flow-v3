import {readFile} from "node:fs/promises";
import {marketFields,validateBatch,handleBatch} from "../server/protocol.mjs";
import {createIngressConfig,allowConfiguredUpgrade} from "../server/ingress-config.mjs";
import {createStore} from "../server/store-core.mjs";
import {createIngressGate} from "../server/ingress-gate.mjs";

async function reviewGeneratedPipeline(bundle){
 const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
 const clone=x=>JSON.parse(JSON.stringify(x));
 const origin="https://market.example.invalid",localToken="a".repeat(64);
 const config=createIngressConfig({sourceKind:"leumi",marketOrigin:origin,localToken});
 let clock=Date.parse("2026-01-01T12:00:00.000Z"),serial=0,rows=[],tx=null,releaseCommit,holdCommit=new Promise(resolve=>releaseCommit=resolve),commits=0;
 class FakeDate extends Date{constructor(...args){super(...(args.length?args:[clock]));}static now(){return clock;}}
 const db={async begin(){tx=clone(rows);},async lookup(id,kind){return clone(tx.filter(r=>r.batch_id===id&&r.source_kind===kind));},async insert(input){tx.push(...clone(input).map(r=>({...r,stored_at:new FakeDate().toISOString()})));},async commit(){if(holdCommit)await holdCommit;rows=tx;tx=null;commits++;},async rollback(){tx=null;},async count(kind){return String(rows.filter(r=>r.source_kind===kind).length);},async dashboard(page){return {...page,rows:clone(rows.filter(r=>r.source_kind===page.sourceKind).slice(page.offset,page.offset+page.limit))};},async close(){}};
 const store=createStore({db,hash:()=>"a".repeat(64),validate:b=>validateBatch(b,marketFields,b.sourceKind),now:()=>new FakeDate().toISOString()});
 const gate=createIngressGate(),sockets=[],requests=[],work=[],events=[],wires=[],timers=new Map(),listeners=new Map();
 let lose=true,releaseNext;
 const nextResponse=new Promise(resolve=>releaseNext=resolve);
 const page={location:{origin},prompt:()=>localToken,alert(){},console:{info:(label,e)=>events.push(e)},addEventListener:(k,fn)=>listeners.set(k,fn),removeEventListener:(k,fn)=>{if(listeners.get(k)===fn)listeners.delete(k);}};
 const timer=(fn,ms,repeat=false)=>{const id=++serial;timers.set(id,{fn,ms,repeat});return id;};
 const clear=id=>timers.delete(id);
 function fire(ms,repeat=false){const entry=[...timers].find(([,v])=>v.ms===ms&&v.repeat===repeat);if(!entry)throw Error("Missing fixture timer "+ms);if(!repeat)timers.delete(entry[0]);clock+=ms;entry[1].fn();}
 const flush=async()=>{for(let i=0;i<80;i++)await Promise.resolve();};
 const get=async(url,opts)=>{
   requests.push({url,opts});
   if(requests.length>2)return nextResponse;
   const body=url.includes("MapHeat2")?{data:{MapHeat:{recordCount:2,records:[{PaperId:100001,PaperName:"Fixture A"},{PaperId:100002,PaperName:"Fixture B"}]}}}:{data:{SecuritiesData:{Table:{Security:[{Key:"100001",LastKnownRate:0,BuyLimit1:null,LastDealTimeOnly:""}]}}}};
   return {ok:true,status:200,json:async()=>clone(body)};
 };
 class FakeSocket{
   constructor(url,protocols){
     if(url!=="ws://127.0.0.1:8765/ingest"||!allowConfiguredUpgrade({host:"127.0.0.1:8765",origin,path:"/ingest",protocols:protocols.join(", ")},config))throw Error("Denied fixture socket");
     this.handlers={};this.closed=false;this.protocol="marketflow-v1";sockets.push(this);
   }
   addEventListener(k,fn){(this.handlers[k]??=[]).push(fn);}
   emit(k,e={}){for(const fn of this.handlers[k]??[])fn(e);}
   close(){if(!this.closed){this.closed=true;this.emit("close");}}
   send(wire){wires.push(wire);const p=gate.run(()=>handleBatch(wire,{marketFields,sourceKind:"leumi",persist:store.persist,receivedAt:new FakeDate().toISOString()})).then(result=>{
     if(lose){lose=false;return result;}
     if(!this.closed){if(result.close)this.close();else this.emit("message",{data:JSON.stringify(result.reply)});}return result;
   });work.push(p);}
 }
 const code=decodeURIComponent(bundle.trim().slice("javascript:".length));
 const run=new Function("window","WebSocket","fetch","crypto","Date","setTimeout","clearTimeout","setInterval","clearInterval","AbortController",code);
 run(page,FakeSocket,get,{randomUUID:()=>"fixture-"+(++serial)},FakeDate,(fn,ms)=>timer(fn,ms),clear,(fn,ms)=>timer(fn,ms,true),clear,undefined);
 const app=page.marketFlowLeumi;
 check(!!app&&sockets.length===1&&requests.length===0,"distributed bookmarklet waits for connection");
 sockets[0].emit("open");await flush();
 check(requests.length===1,"connection starts universe discovery");
 fire(1000);await flush();
 check(requests.length===2&&work.length===1&&app.state().pendingBatches===1&&app.state().confirmedBatches===0&&rows.length===0,"adapter output queued before commit");
 check(requests.every(r=>r.opts.credentials==="omit"&&r.opts.method==="GET"&&r.url.startsWith(origin+"/")&&!r.url.includes(localToken)),"requests exclude local key and bank credentials");
 check(listeners.has("beforeunload"),"pending queue registers close warning");
 releaseCommit();holdCommit=null;await work[0];await flush();
 check(rows.length===1&&app.state().pendingBatches===1&&app.state().confirmedBatches===0,"lost acknowledgement retains original wire");
 fire(5000);await flush();fire(1000);await flush();sockets[1].emit("open");await flush();await work[1];await flush();
 check(wires[0]===wires[1]&&commits===2&&rows.length===1&&app.state().confirmedBatches===1,"exact replay without duplicate storage");
 check(!listeners.has("beforeunload")&&app.state().pendingBatches===0,"confirmed queue removes warning");
 const view=await store.dashboard({limit:25,offset:0,sourceKind:"leumi"}),row=view.rows[0];
 check(row.security_id==="100001"&&row.security_name==="Fixture A"&&row.market.LastKnownRate===0&&row.market.BuyLimit1===null&&row.source_times.LastDealTimeOnly===""&&row.missing_ids[0]==="100002"&&!row.complete,"source-scoped readback preserves raw values and partial coverage");
 check(await store.count()==="0"&&await store.count("leumi")==="1","synthetic and market history separated");
 if(requests.length===2)fire(1000,true);
 await flush();check(requests.length===3,"new collection resumes after replay confirmation");
 releaseNext({ok:false,status:403});await flush();
 check(app.state().sourceFailed&&requests.length===3&&!([...timers.values()].some(v=>v.repeat)),"provider refusal stops new acquisitions");
 app.stop();await gate.drain();await store.close();
 check(!app.state().running&&!timers.size,"explicit stop clears timers");
 return checks;
}
const checks=await reviewGeneratedPipeline(await readFile(new URL("../browser/leumi-bookmarklet.txt",import.meta.url),"utf8"));
for(const label of checks)console.log("PASS",label);
