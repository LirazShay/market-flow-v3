import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DuckDBInstance} from "@duckdb/node-api";
import {openDuckStore} from "../server/duck-store.mjs";
import {buildBatch} from "../browser/collector.mjs";

// Invented fixtures only; never open the normal history database.
const dir=await mkdtemp(join(tmpdir(),"marketflow-sources-"));
const path=join(dir,"fixture.duckdb");
const base=Date.parse("2026-01-01T10:00:00.000Z");
const time=ms=>new Date(base+ms).toISOString();
function batch(kind,bid,ms,partial=false){
  const ids=["123456","123457"];
  const records=(partial?ids.slice(0,1):ids).map((securityId,i)=>({securityId,...(i===0?{securityName:null}:{}),measuredAt:time(ms),
    market:{Key:securityId,LastKnownRate:100+i,DailyDealsQuantity:0,BuyLimit1:null,LastDealTimeOnly:""},sourceTimes:{LastDealTimeOnly:""}}));
  return {type:"batch",...buildBatch({expectedIds:ids,records},bid,time(ms),kind)};
}
const b=batch("leumi","same",2000),b2=batch("leumi","next",7000,true);
let store;
try{
  store=await openDuckStore(path);
  assert.equal(await store.count(),"0");
  await store.persist(b,{receivedAt:time(9000)});
  await store.persist(b2,{receivedAt:time(11000)});
  await store.close();store=null;
  // Insert one pre-existing incompatible-format row into a disposable database.
  const instance=await DuckDBInstance.create(path);const con=await instance.connect();
  try{
    await con.run("DROP INDEX market_source_batch_idx");
    await con.run("INSERT INTO market_data SELECT 'legacy-id',batch_id,batch_hash,'retired',security_id,security_name,security_name_present,measured_at,collected_at,received_at,stored_at,expected_count,received_count,complete,missing_ids,market,source_times FROM market_data WHERE batch_id='same' LIMIT 1");
  }finally{con.closeSync();instance.closeSync();}
  store=await openDuckStore(path);
  const v2=await store.dashboard({limit:10,offset:0});
  assert.equal(v2.total,"3");assert.equal(v2.measurementIntervalMs,5000);
  assert.ok(v2.rows.every(x=>x.sourceKind==="leumi"));assert.equal(v2.measuredAt,time(7000));
  const p=await store.dashboard({limit:1,offset:1});assert.equal(p.rows.length,1);
  const original=v2.rows.find(x=>x.batchId==="same"&&x.securityId==="123456");
  assert.equal(original.market.DailyDealsQuantity,0);assert.equal(original.market.BuyLimit1,null);assert.equal(original.market.LastDealTimeOnly,"");
  assert.equal(Object.hasOwn(original.market,"SellLimit1"),false);assert.equal(original.securityNamePresent,true);
  assert.equal(v2.rows.find(x=>x.securityId==="123457").securityNamePresent,false);
  assert.equal(v2.rows.find(x=>x.batchId==="next").complete,false);
  assert.deepEqual(v2.rows.find(x=>x.batchId==="next").missingIds,["123457"]);
  await store.close();store=null;
  store=await openDuckStore(path);
  assert.equal((await store.persist(b,{receivedAt:time(12000)})).replay,true);
  const replay=await store.dashboard({limit:10,offset:0,sourceKind:"leumi"});
  const retained=replay.rows.find(x=>x.measurementId===original.measurementId);
  assert.equal(retained.receivedAt,original.receivedAt);assert.equal(retained.storedAt,original.storedAt);
  const altered=structuredClone(b);altered.records[0].market.LastKnownRate=999;
  await assert.rejects(store.persist(altered),{code:"BATCH_CONFLICT"});
  assert.equal(await store.count(),"3");
  await store.close();store=null;
  const verify=await DuckDBInstance.create(path);const check=await verify.connect();
  try{const result=await check.runAndReadAll("SELECT CAST(count(*) AS VARCHAR) FROM market_data WHERE source_kind='retired'");assert.deepEqual(result.getRows(),[["1"]]);}finally{check.closeSync();verify.closeSync();}
  console.log("PASS native single-format storage, historical row preservation, intervals and replay");

}finally{if(store)await store.close();await rm(dir,{recursive:true,force:true});}
