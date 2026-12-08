import {requireSourceKind} from "../browser/contract.mjs";

function canonical(value){
  if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
  if(value!==null&&typeof value==="object")return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k])).join(",")+"}";
  return JSON.stringify(value);
}

function matchesStoredRows(expected,actual,{replay=false}={}){
  if(!Array.isArray(actual)||actual.length!==expected.length)return false;
  const byId=new Map(actual.map(r=>[r.measurement_id,r]));
  if(byId.size!==actual.length)return false;
  let firstReceipt=null,firstStored=null;
  for(const row of expected){
    const stored=byId.get(row.measurement_id);if(!stored)return false;
    const {stored_at,received_at,...content}=stored;
    const {received_at:receipt,...wanted}=row;
    if(![stored_at,received_at].every(t=>typeof t==="string"&&Number.isFinite(Date.parse(t))&&new Date(t).toISOString()===t))return false;
    if(!replay&&received_at!==receipt)return false;
    // Every row in a batch is inserted by one transaction with one receipt time.
    if(firstReceipt===null){firstReceipt=received_at;firstStored=stored_at;}
    else if(received_at!==firstReceipt||stored_at!==firstStored)return false;
    if(canonical(content)!==canonical(wanted))return false;
  }
  return true;
}

function createStore({db,hash,validate,now=()=>new Date().toISOString(),maxPending=4}){
  if(!Number.isSafeInteger(maxPending)||maxPending<1)throw TypeError("Invalid storage queue limit");
  let tail=Promise.resolve(),closing=false,broken=false,closePromise,pending=0;
  const conflict=()=>Object.assign(Error("Conflicting batch replay or stored content"),{code:"BATCH_CONFLICT"});
  function serialize(work){
    if(closing||broken)return Promise.reject(Error("Storage unavailable"));
    if(pending>=maxPending)return Promise.reject(Object.assign(Error("Storage queue full"),{code:"STORAGE_BUSY"}));
    pending++;
    const result=tail.then(()=>{if(broken)throw Error("Storage unavailable");return work();}).finally(()=>{pending--;});
    tail=result.catch(()=>{});return result;
  }
  function persist(batch,{receivedAt=now()}={}){
    try{
      validate(batch);requireSourceKind(batch.sourceKind);
      if(batch.receivedCount===0)throw Object.assign(Error("No measurements to store"),{code:"EMPTY_BATCH"});
      if(typeof receivedAt!=="string"||!Number.isFinite(Date.parse(receivedAt))||new Date(receivedAt).toISOString()!==receivedAt)throw Error("Invalid receipt timestamp");
      const snapshot=JSON.parse(JSON.stringify(batch)),fingerprint=hash(canonical(snapshot));
      const rows=snapshot.records.map(r=>({
        measurement_id:r.measurementId,batch_id:snapshot.batchId,batch_hash:fingerprint,
        source_kind:snapshot.sourceKind,security_id:r.securityId,
        security_name:r.securityName??null,security_name_present:Object.hasOwn(r,"securityName"),
        measured_at:r.measuredAt,collected_at:snapshot.collectedAt,received_at:receivedAt,
        expected_count:snapshot.expectedCount,received_count:snapshot.receivedCount,complete:snapshot.complete,
        missing_ids:snapshot.missingIds,market:r.market,source_times:r.sourceTimes
      }));
      return serialize(async()=>{
        try{await db.begin();}catch(error){broken=true;throw error;}
        try{
          const existing=await db.lookup(snapshot.batchId,snapshot.sourceKind),replay=existing.length!==0;
          if(replay){if(!matchesStoredRows(rows,existing,{replay:true}))throw conflict();}
          else{await db.insert(rows);if(!matchesStoredRows(rows,await db.lookup(snapshot.batchId,snapshot.sourceKind)))throw Error("Inserted content verification failed");}
          await db.commit();return {committed:true,persistedCount:rows.length,replay};
        }catch(error){try{await db.rollback();}catch{broken=true;}throw error;}
      });
    }catch(error){return Promise.reject(error);}
  }
  function count(sourceKind="synthetic"){
    try{requireSourceKind(sourceKind);return serialize(()=>db.count(sourceKind));}catch(error){return Promise.reject(error);}
  }
  function dashboard(page){
    try{
      const sourceKind=page.sourceKind===undefined?"synthetic":page.sourceKind;
      requireSourceKind(sourceKind);
      const {limit,offset}=page;
      if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0||offset>Number.MAX_SAFE_INTEGER-100)throw Error("Invalid page");
      return serialize(()=>db.dashboard({limit,offset,sourceKind}));
    }catch(error){return Promise.reject(error);}
  }
  function close(){if(!closePromise){closing=true;closePromise=tail.then(()=>db.close());}return closePromise;}
  return {persist,count,dashboard,close};
}
export {canonical,matchesStoredRows,createStore};
