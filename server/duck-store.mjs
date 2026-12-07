import { DuckDBInstance } from "@duckdb/node-api";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createStore, canonical } from "./store-core.mjs";
import { validateBatch, marketFields } from "./protocol.mjs";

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
`;
const INSERT = `
INSERT INTO market_data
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

export async function openDuckStore(path="data/market.duckdb"){
  if(path===":memory:")throw new Error("Persistent file required");
  const file=resolve(path);
  await mkdir(dirname(file),{recursive:true});
  const instance=await DuckDBInstance.create(file);
  let connection;
  try{
    connection=await instance.connect();
    await connection.run(SCHEMA);
  }catch(error){connection?.closeSync();instance.closeSync();throw error;}
  const db={
    begin:()=>connection.run("BEGIN TRANSACTION"),
    commit:()=>connection.run("COMMIT"),
    rollback:()=>connection.run("ROLLBACK"),
    async lookup(id){
      const result=await connection.runAndReadAll("SELECT CAST(count(*) AS INTEGER), min(batch_hash), max(batch_hash) FROM market_data WHERE batch_id=$1",[id]);
      const [count,minHash,maxHash]=result.getRows()[0];
      return {count,minHash,maxHash};
    },
    insert:rows=>connection.run(INSERT,[JSON.stringify(rows)]),
    async count(){
      const result=await connection.runAndReadAll("SELECT CAST(count(*) AS VARCHAR) FROM market_data");
      return result.getRows()[0][0];
    },
    close(){try{connection.closeSync();}finally{instance.closeSync();}}
  };
  return createStore({db,hash:text=>createHash("sha256").update(text).digest("hex"),validate:batch=>validateBatch(batch,marketFields)});
}
