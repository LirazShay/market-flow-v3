import {marketFields,requireBatchId,requireSourceKind,requireSourceSecurityId,measurementIdentity,requireUtc,exact,denseArray,validateRecord} from "./contract.mjs";

function buildBatch(snapshot,batchId,collectedAt,sourceKind="synthetic"){
  requireSourceKind(sourceKind);
  exact(snapshot,["expectedIds","records"]);requireBatchId(batchId);requireUtc(collectedAt);
  const expectedIds=denseArray(snapshot.expectedIds).map(id=>requireSourceSecurityId(id,sourceKind));
  if(!expectedIds.length)throw TypeError("Empty expected universe");
  const expected=new Set(expectedIds);if(expected.size!==expectedIds.length)throw TypeError("Duplicate expected ID");
  const seen=new Set();
  const records=denseArray(snapshot.records).map(r=>{
    const id=validateRecord(r,collectedAt,marketFields,null,sourceKind);
    if(!expected.has(id)||seen.has(id))throw TypeError("Unexpected or duplicate record");
    seen.add(id);
    return {measurementId:measurementIdentity(batchId,id,sourceKind),...JSON.parse(JSON.stringify(r))};
  });
  const missingIds=expectedIds.filter(id=>!seen.has(id));
  return {version:1,sourceKind,batchId,collectedAt,expectedCount:expectedIds.length,receivedCount:records.length,missingIds,complete:missingIds.length===0,records};
}

function createCollector({source,send,sourceKind="synthetic",now=()=>new Date().toISOString(),newId=()=>crypto.randomUUID(),onEvent=()=>{},intervalMs=1000,schedule=(fn,ms)=>setInterval(fn,ms),cancel=id=>clearInterval(id)}){
  requireSourceKind(sourceKind);
  if(typeof source!=="function"||typeof send!=="function"||!Number.isSafeInteger(intervalMs)||intervalMs<1000||intervalMs>2147483647)throw TypeError("Invalid collector configuration");
  let busy=false,timer=null,generation=0;
  function emit(e){try{onEvent(e);}catch{}}
  async function collectOnce(){
    if(busy){emit({type:"skipped",reason:"previous cycle active"});return null;}
    busy=true;const cycle=generation;let batchId;
    try{
      batchId=requireBatchId(newId());const snapshot=await source();
      if(cycle!==generation){emit({type:"cancelled",batchId,reason:"collector stopped during acquisition"});return null;}
      const batch=buildBatch(snapshot,batchId,now(),sourceKind);
      await send(batch);
      emit({type:"handed-off",batchId,receivedCount:batch.receivedCount,missingIds:batch.missingIds});
      return batch;
    }catch(error){
      // Never echo arbitrary provider errors into UI/logs for the additional source.
      const safeError=sourceKind==="synthetic"?error:new Error("Market collection or handoff failed");
      emit({type:"error",batchId,message:String(safeError?.message??safeError)});throw safeError;
    }
    finally{busy=false;}
  }
  function tick(){void collectOnce().catch(()=>{});}
  function start(){if(timer!==null)return;timer=schedule(tick,intervalMs);tick();}
  function stop(){generation++;if(timer!==null){cancel(timer);timer=null;}}
  return {collectOnce,start,stop};
}
// Shared browser lifecycle. A caller must supply its own source and transport factory.
// No external provider lookup, network access or authorization is performed here.
function createSourceClient({sourceKind="synthetic",collectorFactory=createCollector,senderFactory,source,onEvent=()=>{}}){
  requireSourceKind(sourceKind);
  if(typeof source!=="function"||typeof collectorFactory!=="function"||typeof senderFactory!=="function")throw TypeError("Invalid source client configuration");
  let collector, rejected=false;
  const emit=e=>{try{onEvent({...e,sourceKind});}catch{}};
  const sender=senderFactory({sourceKind,onEvent:e=>{
    if(e.type==="rejected"){rejected=true;collector?.stop();}
    emit(e);
  }});
  collector=collectorFactory({sourceKind,source,send:batch=>sender.enqueue(batch),onEvent:emit});
  function resume(){
    rejected=false;sender.start();
    if(!rejected)collector.start();
  }
  resume();
  return {stop(){collector.stop();sender.stop();},resume,state:()=>sender.state()};
}
export {buildBatch,createCollector,createSourceClient};
