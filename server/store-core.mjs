function canonical(value){
  if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
  if(value!==null&&typeof value==="object")return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k])).join(",")+"}";
  return JSON.stringify(value);
}

function createStore({db,hash,validate,now=()=>new Date().toISOString()}){
  let tail=Promise.resolve(),closing=false,broken=false,closePromise;
  const conflict=()=>Object.assign(new Error("Conflicting batch replay"),{code:"BATCH_CONFLICT"});
  function serialize(work){
    if(closing||broken)return Promise.reject(Error("Storage unavailable"));
    const result=tail.then(()=>{if(broken)throw Error("Storage unavailable");return work();});
    tail=result.catch(()=>{});
    return result;
  }
  function persist(batch,{receivedAt=now()}={}){
    try{
      validate(batch);
      if(batch.receivedCount===0)throw Object.assign(Error("No measurements to store"),{code:"EMPTY_BATCH"});
      if(typeof receivedAt!=="string"||!Number.isFinite(Date.parse(receivedAt))||new Date(receivedAt).toISOString()!==receivedAt)throw Error("Invalid receipt timestamp");
      // Freeze the input before entering the serialized queue.
      const snapshot=JSON.parse(JSON.stringify(batch));
      const fingerprint=hash(canonical(snapshot));
      return serialize(async()=>{
        await db.begin();
        try{
          const existing=await db.lookup(snapshot.batchId);
          if(existing.count!==0){
            if(existing.count!==snapshot.receivedCount||existing.minHash!==fingerprint||existing.maxHash!==fingerprint)throw conflict();
          }else{
            const rows=snapshot.records.map(r=>({
              measurement_id:r.measurementId,batch_id:snapshot.batchId,batch_hash:fingerprint,
              source_kind:snapshot.sourceKind,security_id:r.securityId,
              security_name:r.securityName??null,security_name_present:Object.hasOwn(r,"securityName"),
              measured_at:r.measuredAt,collected_at:snapshot.collectedAt,received_at:receivedAt,
              expected_count:snapshot.expectedCount,received_count:snapshot.receivedCount,complete:snapshot.complete,
              missing_ids:snapshot.missingIds,market:r.market,source_times:r.sourceTimes
            }));
            await db.insert(rows);
            const written=await db.lookup(snapshot.batchId);
            if(written.count!==rows.length||written.minHash!==fingerprint||written.maxHash!==fingerprint)throw Error("Inserted batch verification failed");
          }
          await db.commit();
          return {committed:true,persistedCount:snapshot.receivedCount,replay:existing.count!==0};
        }catch(error){
          try{await db.rollback();}catch{broken=true;}
          throw error;
        }
      });
    }catch(error){return Promise.reject(error);}
  }
  function count(){return serialize(()=>db.count());}
  function dashboard(page){return serialize(()=>db.dashboard(page));}
  function close(){if(!closePromise){closing=true;closePromise=tail.then(()=>db.close());}return closePromise;}
  return {persist,count,dashboard,close};
}

export {canonical,createStore};
