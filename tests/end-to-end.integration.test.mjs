import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as sleep} from "node:timers/promises";
import WebSocket from "ws";
import {DuckDBInstance} from "@duckdb/node-api";
import {createCollector,buildBatch} from "../browser/collector.mjs";

import {createWebSocketSender} from "../browser/websocket-sender.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const base="http://127.0.0.1:8765";
const dir=await mkdtemp(join(tmpdir(),"marketflow-e2e-"));
const path=join(dir,"test.duckdb");
let child, sender, collector, socket;
let stdout="",stderr="";
async function until(predicate,label,ms=5000){
  const deadline=performance.now()+ms;
  while(performance.now()<deadline){
    if(await predicate())return;
    await sleep(25);
  }
  throw Error("Timeout: "+label);
}
async function json(route){
  const res=await fetch(base+route,{signal:AbortSignal.timeout(3000)});
  assert.equal(res.status,200,route);
  return res.json();
}
async function startServer(){
  stdout="";stderr="";
  const env={...process.env,MARKETFLOW_DB_PATH:path};
  delete env.MARKETFLOW_MARKET_ORIGIN;delete env.MARKETFLOW_LOCAL_TOKEN;
  child=spawn(process.execPath,["server/start.mjs"],{cwd:root,env,stdio:["ignore","pipe","pipe"]});
  const proc=child;
  let spawnError;
  proc.on("error",e=>{spawnError=e;});
  proc.stdout.on("data",x=>{stdout+=x.toString();});
  proc.stderr.on("data",x=>{stderr+=x.toString();});
  await until(()=>{
    if(spawnError)throw spawnError;
    if(proc.exitCode!==null||proc.signalCode!==null)throw Error("Server exited: "+stderr);
    return stdout.includes("DuckDB configured");
  },"child server startup",8000);
  assert.equal((await json("/health")).storageConfigured,true);
}
async function stopServer(){
  const proc=child;if(!proc)return;
  if(proc.exitCode===null&&proc.signalCode===null){
    const closed=new Promise(resolve=>proc.once("close",resolve));
    proc.kill("SIGTERM");
    const ended=await Promise.race([closed.then(()=>true),sleep(3000, false)]);
    if(!ended){proc.kill("SIGKILL");await closed;}
    // Windows may terminate the process without a graceful signal handler.
    if(process.platform!=="win32")assert.equal(proc.exitCode,0,"graceful child shutdown");
  }
  child=null;
}
async function connectRaw(){
  const ws=new WebSocket("ws://127.0.0.1:8765/ingest",["marketflow-v1"],{origin:base});
  socket=ws;
  let failure=null;ws.on("error",e=>{failure=e;});
  await until(()=>{if(failure)throw failure;return ws.readyState===WebSocket.OPEN;},"raw websocket open");
  return ws;
}
async function roundTrip(ws,batch){
  let reply,failed;
  const onMessage=data=>{try{reply=JSON.parse(data.toString());}catch(e){failed=e;}};
  ws.once("message",onMessage);
  try{
    ws.send(JSON.stringify(batch));
    await until(()=>{if(failed)throw failed;if(ws.readyState!==WebSocket.OPEN)throw Error("Unexpected socket close");return reply!==undefined;},"batch reply");
    return reply;
  }finally{ws.off("message",onMessage);}
}
async function disconnectRaw(){
  if(socket){socket.close();await until(()=>socket.readyState===WebSocket.CLOSED,"raw close");socket=null;}
  await until(async()=> (await json("/health")).connected===0,"server observes disconnect");
}
const batches=[],events=[];
try{
  await startServer();
  let d=await json("/api/dashboard");
  assert.equal(d.total,"0");assert.deepEqual(d.rows,[]);assert.equal(d.last,null);assert.equal(d.ingress.last,null);assert.equal(d.ingress.rowsPerSecond,0);
  const home=await fetch(base+"/",{signal:AbortSignal.timeout(3000)});
  assert.equal(home.status,200);assert.match(await home.text(),/MarketFlow V3/);
  for(const asset of ["/dashboard.mjs","/display.mjs","/refresh-controller.mjs","/dashboard.css","/browser/contract.mjs"]){
    const response=await fetch(base+asset,{signal:AbortSignal.timeout(3000)});
    assert.equal(response.status,200,asset);assert.ok((await response.text()).length>0,asset);
  }
  assert.equal((await fetch(base+"/api/dashboard?limit=101",{signal:AbortSignal.timeout(3000)})).status,400);
  console.log("PASS startup, empty DB and dashboard route");

  const fixtureSource=({count})=>async()=>{const measuredAt=new Date().toISOString(),expectedIds=Array.from({length:count},(_,i)=>String(100001+i));return {expectedIds,records:expectedIds.map(securityId=>({securityId,measuredAt,market:{Key:securityId,LastKnownRate:100,DailyDealsQuantity:0,BuyLimit1:null,LastDealTimeOnly:"",BuyVolume1:0},sourceTimes:{LastDealTimeOnly:""}}))}};
  const source=fixtureSource({count:561});
  sender=createWebSocketSender({sourceKind:"leumi",socketFactory:url=>new WebSocket(url,["marketflow-v1"],{origin:base}),onEvent:e=>events.push({...e,observedAt:Date.now()})});
  collector=createCollector({sourceKind:"leumi",source,send:batch=>{
    batches.push(batch);
    sender.enqueue(batch);
    if(batches.length===4)collector.stop();
  },onEvent:e=>events.push(e)});
  const startedAt=performance.now();
  sender.start();collector.start();
  await until(()=>sender.state().confirmedBatches===4,"four durable batch acknowledgements",12000);
  const elapsedMs=performance.now()-startedAt;
  collector.stop();sender.stop();
  assert.equal(batches.length,4);
  console.log("Durable rows per elapsed second (startup included):",2244/(elapsedMs/1000),"elapsed ms:",elapsedMs);
  console.log("Durable ACK latency (ms, acquisition to acknowledgement):",batches.map(b=>{const e=events.find(x=>x.type==="persisted"&&x.batchId===b.batchId);return e?e.observedAt-Date.parse(b.collectedAt):null;}));
  assert.equal(sender.state().pendingBatches,0);
  assert.equal(events.some(e=>["error","invalid-batch","overflow","rejected","skipped"].includes(e.type)),false);
  const gaps=batches.slice(1).map((b,i)=>Date.parse(b.records[0].measuredAt)-Date.parse(batches[i].records[0].measuredAt));
  console.log("Measured acquisition gaps (ms):",gaps,"mean:",gaps.reduce((a,b)=>a+b,0)/gaps.length);
  assert.ok(gaps.every(g=>g>=750&&g<=1500),"short fixture cadence outside acceptance range");
  d=await json("/api/dashboard?limit=100&offset=0");
  assert.equal(d.total,"2244");assert.equal(d.rows.length,100);assert.equal(d.last.receivedCount,561);
  assert.equal(d.last.complete,true);assert.ok(d.measurementIntervalMs>=750&&d.measurementIntervalMs<=1500);
  for(const row of d.rows){const expected=batches.find(b=>b.batchId===row.batchId)?.records.find(r=>r.measurementId===row.measurementId);assert.ok(expected,"row must belong to a sent batch");assert.deepEqual(row.market,expected.market);assert.deepEqual(row.sourceTimes,expected.sourceTimes);}
  assert.equal(d.ingress.last.receivedCount,561);assert.ok(d.ingress.rowsPerSecond>=0);
  console.log("PASS 4 x 561 through real collector, sender, WebSocket, DuckDB and dashboard");
  await until(async()=> (await json("/health")).connected===0,"sender disconnect");

  const ws=await connectRaw();
  const replay={type:"batch",...batches[0]};
  assert.equal((await roundTrip(ws,replay)).persistedCount,561);
  assert.equal((await json("/api/dashboard")).total,"2244");
  const changed=structuredClone(replay);changed.records[0].market.LastKnownRate=9999;
  assert.equal((await roundTrip(ws,changed)).code,"BATCH_CONFLICT");
  const invalid=structuredClone(replay);invalid.receivedCount=0;
  assert.equal((await roundTrip(ws,invalid)).code,"INVALID_BATCH");
  const raw=await fixtureSource({count:3})();
  raw.records.pop();delete raw.records[0].market.BuyVolume1;raw.records[0].market.LastKnownRate=17;
  const partial={type:"batch",...buildBatch(raw,"native-partial",new Date().toISOString(),"leumi")};
  assert.equal((await roundTrip(ws,partial)).persistedCount,2);
  d=await json("/api/dashboard");
  assert.equal(d.total,"2246");assert.equal(d.last.complete,false);assert.deepEqual(d.last.missingIds,["100003"]);
  const row=d.rows.find(r=>r.batchId==="native-partial"&&r.securityId==="100001");
  assert.equal(row.market.DailyDealsQuantity,0);assert.equal(row.market.BuyLimit1,null);
  assert.equal(row.market.LastDealTimeOnly,"");assert.equal(row.market.LastKnownRate,17);
  assert.equal(Object.hasOwn(row.market,"BuyVolume1"),false);
  await disconnectRaw();
  d=await json("/api/dashboard");
  assert.equal(d.connected,0);assert.equal(d.total,"2246");
  console.log("PASS replay, conflict, invalid/partial input, raw values and disconnected read");

  await stopServer();
  // Independent DB connection only when the server process no longer owns the file.
  const instance=await DuckDBInstance.create(path);
  const connection=await instance.connect();
  try{
    const read=await connection.runAndReadAll("SELECT CAST(count(*) AS VARCHAR), CAST(count(DISTINCT measurement_id) AS VARCHAR) FROM market_data");
    assert.deepEqual(read.getRows(),[["2246","2246"]]);
  }finally{connection.closeSync();instance.closeSync();}
  await startServer();
  d=await json("/api/dashboard");
  assert.equal(d.connected,0);assert.equal(d.total,"2246");assert.equal(d.ingress.last,null);assert.equal(d.ingress.rowsPerSecond,0);
  const reopened=await connectRaw();
  assert.equal((await roundTrip(reopened,replay)).persistedCount,561);
  assert.equal((await json("/api/dashboard")).total,"2246");
  await disconnectRaw();
  console.log("PASS independent DuckDB count, process restart and replay");
  for(const query of ["sourceKind=unknown","sourceKind=leumi&sourceKind=leumi","sourceKind=","sourceKind=synthetic"]){assert.equal((await fetch(base+"/api/dashboard?"+query)).status,400);}
  assert.equal((await fetch(base+"/browser/synthetic-client.mjs")).status,404);
  console.log("PASS single production receiver, restart, replay and external fixture");
}finally{
  collector?.stop();sender?.stop();
  socket?.terminate();
  try{await stopServer();}finally{await rm(dir,{recursive:true,force:true});}
}
