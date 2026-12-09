import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { openDuckStore } from "../server/duck-store.mjs";
import { buildBatch } from "../browser/collector.mjs";
const dir=await mkdtemp(join(tmpdir(),"marketflow-"));
const path=join(dir,"test.duckdb");
const t="2026-01-01T10:00:01.000Z";
let store;
try{
  const ids=["100001","100002","100003"];
  const raw={expectedIds:ids,records:ids.map(securityId=>({securityId,measuredAt:t,market:{Key:securityId,LastKnownRate:100,DailyDealsQuantity:0,BuyLimit1:null,LastDealTimeOnly:"",BuyVolume1:0},sourceTimes:{LastDealTimeOnly:""}}))};
  delete raw.records[0].market.BuyVolume1;
  raw.records[0].market.LastKnownRate=17;
  raw.records[0].securityName=null;
  delete raw.records[1].securityName;
  const batch={type:"batch",...buildBatch(raw,"test-a",t)};
  store=await openDuckStore(path);
  assert.equal((await store.persist(batch)).persistedCount,3);
  assert.equal(await store.count(),"3");
  assert.equal((await store.persist(batch)).replay,true);
  const changed=structuredClone(batch);changed.records[0].market.LastKnownRate=123;
  await assert.rejects(store.persist(changed),{code:"BATCH_CONFLICT"});
  assert.equal(await store.count(),"3");
  const next={type:"batch",...buildBatch(raw,"test-b",t)};
  await store.persist(next);
  assert.equal(await store.count(),"6");
  await store.close();store=null;
  store=await openDuckStore(path);
  assert.equal(await store.count(),"6");
  assert.equal((await store.persist(batch)).replay,true);
  assert.equal(await store.count(),"6");
  const view=await store.dashboard({limit:3,offset:0});
  assert.equal(view.total,"6");assert.equal(view.rows.length,3);
  await store.close();store=null;
  const instance=await DuckDBInstance.create(path);
  const con=await instance.connect();
  try{
    const result=await con.runAndReadAll("SELECT CAST(market AS VARCHAR), security_name_present, security_name, CAST(source_times AS VARCHAR) FROM market_data WHERE batch_id='test-a' ORDER BY security_id");
    const rows=result.getRows(),market=JSON.parse(rows[0][0]);
    assert.equal(market.DailyDealsQuantity,0);
    assert.equal(market.BuyLimit1,null);
    assert.equal(market.LastDealTimeOnly,"");
    assert.equal(market.LastKnownRate,17);
    assert.equal(Object.hasOwn(market,"BuyVolume1"),false);
    assert.equal(rows[0][1],true);assert.equal(rows[0][2],null);assert.equal(rows[1][1],false);
    assert.equal(JSON.parse(rows[0][3]).LastDealTimeOnly,"");
    const tables=await con.runAndReadAll("SELECT table_name FROM information_schema.tables WHERE table_schema='main' AND table_type='BASE TABLE'");
    assert.deepEqual(tables.getRows(),[["market_data"]]);
    // Deliberately alter this disposable test database only.
    await con.run("UPDATE market_data SET market=json_merge_patch(market, CAST($1 AS JSON)) WHERE batch_id='test-a' AND security_id='100001'",[JSON.stringify({LastKnownRate:999})]);
  }finally{con.closeSync();instance.closeSync();}
  store=await openDuckStore(path);
  await assert.rejects(store.persist(batch),{code:"BATCH_CONFLICT"});
  assert.equal(await store.count(),"6");
  console.log("PASS native DuckDB write, replay, conflict, history, reopen, raw JSON and altered-row detection");
}finally{if(store)await store.close();await rm(dir,{recursive:true,force:true});}
