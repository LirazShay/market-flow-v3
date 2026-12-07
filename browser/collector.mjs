import {marketFields,requireBatchId,requireSecurityId,requireUtc,exact,denseArray,validateRecord} from "./contract.mjs";

function buildBatch(snapshot,batchId,collectedAt){
  exact(snapshot,["expectedIds","records"]);requireBatchId(batchId);requireUtc(collectedAt);
  const expectedIds=denseArray(snapshot.expectedIds).map(requireSecurityId);
  if(!expectedIds.length)throw TypeError("Empty expected universe");
  const expected=new Set(expectedIds);if(expected.size!==expectedIds.length)throw TypeError("Duplicate expected ID");
  const seen=new Set();
  const records=denseArray(snapshot.records).map(r=>{
    const id=validateRecord(r,collectedAt,marketFields);
    if(!expected.has(id)||seen.has(id))throw TypeError("Unexpected or duplicate record");
    seen.add(id);
    return {measurementId:JSON.stringify([batchId,id]),...JSON.parse(JSON.stringify(r))};
  });
  const missingIds=expectedIds.filter(id=>!seen.has(id));
  return {version:1,sourceKind:"synthetic",batchId,collectedAt,expectedCount:expectedIds.length,receivedCount:records.length,missingIds,complete:missingIds.length===0,records};
}

function createCollector({source,send,now=()=>new Date().toISOString(),newId=()=>crypto.randomUUID(),onEvent=()=>{},intervalMs=1000,schedule=(fn,ms)=>setInterval(fn,ms),cancel=id=>clearInterval(id)}){
  if(typeof source!=="function"||typeof send!=="function"||!Number.isSafeInteger(intervalMs)||intervalMs<1000||intervalMs>2147483647)throw TypeError("Invalid collector configuration");
  let busy=false,timer=null,generation=0;
  function emit(e){try{onEvent(e);}catch{}}
  async function collectOnce(){
    if(busy){emit({type:"skipped",reason:"previous cycle active"});return null;}
    busy=true;const cycle=generation;let batchId;
    try{
      batchId=requireBatchId(newId());const snapshot=await source();
      if(cycle!==generation){emit({type:"cancelled",batchId,reason:"collector stopped during acquisition"});return null;}
      const batch=buildBatch(snapshot,batchId,now());
      await send(batch);
      emit({type:"handed-off",batchId,receivedCount:batch.receivedCount,missingIds:batch.missingIds});
      return batch;
    }catch(error){emit({type:"error",batchId,message:String(error?.message??error)});throw error;}
    finally{busy=false;}
  }
  function tick(){void collectOnce().catch(()=>{});}
  function start(){if(timer!==null)return;timer=schedule(tick,intervalMs);tick();}
  function stop(){generation++;if(timer!==null){cancel(timer);timer=null;}}
  return {collectOnce,start,stop};
}
export {buildBatch,createCollector};
