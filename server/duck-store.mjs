import { DuckDBInstance } from "@duckdb/node-api";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createStore, canonical } from "./store-core.mjs";
import { validateBatch, marketFields, requireSourceKind } from "../browser/contract.mjs";
import { mapDashboard } from "./dashboard-core.mjs";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS market_data (
 measurement_id VARCHAR PRIMARY KEY,
 batch_id VARCHAR NOT NULL,
 batch_hash VARCHAR NOT NULL,
 source_kind VARCHAR NOT NULL,
 security_id VARCHAR NOT NULL,
 security_name VARCHAR,
 security_name_present BOOLEAN NOT NULL,
 measured_at TIMESTAMPTZ NOT NULL,
 collected_at TIMESTAMPTZ NOT NULL,
 received_at TIMESTAMPTZ NOT NULL,
 stored_at TIMESTAMPTZ NOT NULL,
 expected_count INTEGER NOT NULL,
 received_count INTEGER NOT NULL,
 complete BOOLEAN NOT NULL,
 missing_ids JSON NOT NULL,
 market JSON NOT NULL,
 source_times JSON NOT NULL
);
CREATE INDEX IF NOT EXISTS market_batch_idx ON market_data(batch_id);
CREATE INDEX IF NOT EXISTS market_source_batch_idx ON market_data(source_kind,batch_id);
`;
const INSERT = `
INSERT INTO market_data (
 measurement_id,batch_id,batch_hash,source_kind,security_id,security_name,security_name_present,
 measured_at,collected_at,received_at,stored_at,expected_count,received_count,complete,missing_ids,market,source_times
)
SELECT
 json_extract_string(j.value, '$.measurement_id'),
 json_extract_string(j.value, '$.batch_id'),
 json_extract_string(j.value, '$.batch_hash'),
 json_extract_string(j.value, '$.source_kind'),
 json_extract_string(j.value, '$.security_id'),
 json_extract_string(j.value, '$.security_name'),
 CAST(json_extract(j.value, '$.security_name_present') AS BOOLEAN),
 CAST(json_extract_string(j.value, '$.measured_at') AS TIMESTAMPTZ),
 CAST(json_extract_string(j.value, '$.collected_at') AS TIMESTAMPTZ),
 CAST(json_extract_string(j.value, '$.received_at') AS TIMESTAMPTZ),
 current_timestamp,
 CAST(json_extract(j.value, '$.expected_count') AS INTEGER),
 CAST(json_extract(j.value, '$.received_count') AS INTEGER),
 CAST(json_extract(j.value, '$.complete') AS BOOLEAN),
 json_extract(j.value, '$.missing_ids'),
 json_extract(j.value, '$.market'),
 json_extract(j.value, '$.source_times')
FROM json_each(CAST($1 AS JSON)) AS j
`;

export async function openDuckStore(path="data/market.duckdb",{allowedSources=["synthetic"]}={}){
  if(!Array.isArray(allowedSources)||!allowedSources.length)throw Error("Invalid allowed sources");
  const sources=new Set(allowedSources.map(kind=>requireSourceKind(kind)));
  if(typeof path!=="string"||!path.trim()||path===":memory:")throw new Error("Persistent file required");
  const file=resolve(path);
  await mkdir(dirname(file),{recursive:true});
  const instance=await DuckDBInstance.create(file);
  let connection;
  try{
    connection=await instance.connect();
    await connection.run(SCHEMA);
  }catch(error){connection?.closeSync();instance.closeSync();throw error;}
  const execute=async(sql,params)=>{const result=await connection.run(sql,params);result.closeSync?.();};
  const query=async(sql,params)=>{const reader=await connection.runAndReadAll(sql,params);try{return reader.getRows();}finally{reader.closeSync?.();}};
  const stamp=column=>"strftime("+column+" AT TIME ZONE 'UTC', '%Y-%m-%dT%H:%M:%S.%gZ')";
  const db={
    begin:()=>execute("BEGIN TRANSACTION"),
    commit:()=>execute("COMMIT"),
    rollback:()=>execute("ROLLBACK"),
    async lookup(id,sourceKind){
      const rows=await query(`SELECT measurement_id,batch_id,batch_hash,source_kind,security_id,security_name,security_name_present,
        ${stamp("measured_at")},${stamp("collected_at")},${stamp("received_at")},${stamp("stored_at")},
        expected_count,received_count,complete,CAST(missing_ids AS VARCHAR),CAST(market AS VARCHAR),CAST(source_times AS VARCHAR)
        FROM market_data WHERE batch_id=$1 AND source_kind=$2 LIMIT 10001`,[id,sourceKind]);
      return rows.map(r=>({measurement_id:r[0],batch_id:r[1],batch_hash:r[2],source_kind:r[3],security_id:r[4],security_name:r[5],security_name_present:r[6],
        measured_at:r[7],collected_at:r[8],received_at:r[9],stored_at:r[10],expected_count:r[11],received_count:r[12],complete:r[13],
        missing_ids:JSON.parse(r[14]),market:JSON.parse(r[15]),source_times:JSON.parse(r[16])}));
    },
    insert:rows=>execute(INSERT,[JSON.stringify(rows)]),
    async count(sourceKind){return (await query("SELECT CAST(count(*) AS VARCHAR) FROM market_data WHERE source_kind=$1",[sourceKind]))[0][0];},

    async dashboard({limit,offset,sourceKind}){
      const [summary]=await query(`SELECT CAST(count(*) AS VARCHAR),
        CAST(count(*) FILTER (WHERE received_at > current_timestamp - INTERVAL '10 seconds' AND received_at <= current_timestamp) AS DOUBLE)/10,
        CAST(count(*) FILTER (WHERE stored_at > current_timestamp - INTERVAL '10 seconds' AND stored_at <= current_timestamp) AS DOUBLE)/10,
        ${stamp("max(measured_at)")}, ${stamp("max(received_at)")}, ${stamp("max(stored_at)")} FROM market_data WHERE source_kind=$1`,[sourceKind]);
      const [latest]=await query(`SELECT batch_id,received_count,expected_count,complete,CAST(missing_ids AS VARCHAR),${stamp("collected_at")}
        FROM market_data WHERE source_kind=$1 ORDER BY stored_at DESC,batch_id DESC LIMIT 1`,[sourceKind]);
      const [[interval]]=await query(`WITH scoped AS (SELECT batch_id,security_id,measured_at,collected_at FROM market_data WHERE source_kind=$1), first_batch AS (
        SELECT batch_id FROM scoped ORDER BY collected_at DESC,batch_id DESC LIMIT 1
      ), second_batch AS (
        SELECT batch_id FROM scoped
        WHERE batch_id NOT IN (SELECT batch_id FROM first_batch)
        ORDER BY collected_at DESC,batch_id DESC LIMIT 1
      )
      SELECT CAST(median(epoch_ms(newer.measured_at)-epoch_ms(older.measured_at)) AS DOUBLE)
      FROM first_batch a JOIN scoped newer ON newer.batch_id=a.batch_id
      CROSS JOIN second_batch b
      JOIN scoped older ON older.batch_id=b.batch_id AND older.security_id=newer.security_id
      WHERE newer.measured_at>=older.measured_at`,[sourceKind]);
      const rows=await query(`SELECT measurement_id,batch_id,security_id,security_name,security_name_present,
        ${stamp("measured_at")},${stamp("collected_at")},${stamp("received_at")},${stamp("stored_at")},
        source_kind,CAST(market AS VARCHAR),CAST(source_times AS VARCHAR),complete,expected_count,received_count,
        CAST(missing_ids AS VARCHAR),batch_hash FROM market_data
        WHERE source_kind=$1 ORDER BY stored_at DESC,measurement_id DESC LIMIT $2 OFFSET $3`,[sourceKind,limit,offset]);
      return mapDashboard(summary,latest,interval,rows,{limit,offset,sourceKind});
    },
    close(){try{connection.closeSync();}finally{instance.closeSync();}}
  };
  return createStore({db,hash:text=>createHash("sha256").update(text).digest("hex"),validate:batch=>{
    const kind=requireSourceKind(batch.sourceKind);
    if(!sources.has(kind))throw Error("Source not enabled for storage");
    validateBatch(batch,marketFields,kind);
  }});
}
