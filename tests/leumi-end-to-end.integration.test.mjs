import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import WebSocket from "ws";
import {createLocalServer} from "../server/local-server.mjs";
import {openDuckStore} from "../server/duck-store.mjs";
import {startLeumiClient} from "../browser/leumi-client.mjs";
import {createLeumiSource} from "../browser/leumi-source.mjs";
import {createCollector} from "../browser/collector.mjs";
const origin="https://market.example.invalid",localToken="a".repeat(64),base="http://127.0.0.1:8765";
const dir=await mkdtemp(join(tmpdir(),"marketflow-leumi-e2e-"));
let app,store,client,socket,listening=false;
async function until(predicate,label,ms=6000){const end=Date.now()+ms;while(Date.now()<end){if(await predicate())return;await sleep(25);}throw Error("Timeout: "+label);}
async function json(path){const response=await fetch(base+path,{signal:AbortSignal.timeout(3000)});assert.equal(response.status,200);return response.json();}
async function deny(originValue,protocols){
 const ws=new WebSocket("ws://127.0.0.1:8765/ingest",protocols,{origin:originValue});
 try{await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error("Handshake timeout")),3000);ws.on("error",()=>{clearTimeout(timer);resolve();});ws.on("unexpected-response",(req,res)=>{clearTimeout(timer);res.resume();res.statusCode===403?resolve():reject(Error("Wrong rejection status"));});ws.on("open",()=>{clearTimeout(timer);reject(Error("Unexpected acceptance"));});});}finally{if(ws.readyState!==WebSocket.CLOSED)ws.terminate();}
}
try{
 store=await openDuckStore(join(dir,"test.duckdb"),{allowedSources:["leumi"]});
 app=createLocalServer({persist:store.persist,dashboard:store.dashboard,ingressConfig:{sourceKind:"leumi",marketOrigin:origin,localToken},onEvent:()=>{}});
 await app.listen();listening=true;
 assert.equal((await json("/health")).sourceKind,"leumi");
 await deny("https://other.example.invalid",["marketflow-v1","mf-"+localToken]);
 await deny(origin,["marketflow-v1","mf-"+"b".repeat(64)]);
 console.log("PASS configured origin and local-key handshake rejection");
 let requests=0;
 const source=createLeumiSource({origin,fetchImpl:async(url,options)=>{
   assert.equal(options.credentials,"omit");assert.ok(url.startsWith(origin+"/"));requests++;
   const body=url.includes("MapHeat2")?{data:{MapHeat:{recordCount:2,records:[{PaperId:100001,PaperName:"Fixture A"},{PaperId:100002,PaperName:"Fixture B"}]}}}:{data:{SecuritiesData:{Table:{Security:[{Key:"100001",LastKnownRate:0,BuyLimit1:null,LastDealTimeOnly:""}]}}}};
   return {ok:true,status:200,json:async()=>body};
 }});
 let confirmed=false;
 // A single real acquisition, independent of storage speed; no periodic load.
 client=startLeumiClient({origin,localToken,source,collectorFactory:opts=>createCollector({...opts,schedule:()=>1,cancel:()=>{}}),socketFactory:(url,protocols)=>{socket=new WebSocket(url,protocols,{origin});return socket;},onEvent:e=>{if(e.type==="persisted"){confirmed=true;client.stop();}}});
 await until(()=>confirmed,"durable fixture acknowledgement");
 assert.equal(requests,2);assert.equal(client.state().confirmedBatches,1);assert.equal(client.state().pendingBatches,0);
 const view=await json("/api/dashboard?sourceKind=leumi");
 assert.equal(view.total,"1");assert.equal(view.ingressSourceKind,"leumi");assert.equal(view.last.expectedCount,2);assert.deepEqual(view.last.missingIds,["100002"]);assert.equal(view.rows[0].market.LastKnownRate,0);assert.equal(view.rows[0].market.BuyLimit1,null);
 const other=await json("/api/dashboard?sourceKind=synthetic");assert.equal(other.total,"0");assert.equal(other.ingress,null);assert.equal(other.connected,0);
 console.log("PASS local WebSocket, adapter fixture, durable DuckDB ACK and source-scoped HTTP view");
}finally{client?.stop();socket?.terminate();try{if(listening)await app.close();}finally{try{if(store)await store.close();}finally{await rm(dir,{recursive:true,force:true});}}}
