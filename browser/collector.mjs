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

function createCollector({
  source,send,sourceKind="synthetic",now=()=>new Date().toISOString(),newId=()=>crypto.randomUUID(),
  onEvent=()=>{},intervalMs=1000,schedule=(fn,ms)=>setInterval(fn,ms),cancel=id=>clearInterval(id),
  acquisitionTimeoutMs=10000,scheduleDeadline=(fn,ms)=>setTimeout(fn,ms),cancelDeadline=id=>clearTimeout(id),
  makeAbort=()=>typeof AbortController==="function"?new AbortController():null
}){
  requireSourceKind(sourceKind);
  if(typeof source!=="function"||typeof send!=="function"||!Number.isSafeInteger(intervalMs)||intervalMs<1000||intervalMs>2147483647||
    !Number.isSafeInteger(acquisitionTimeoutMs)||acquisitionTimeoutMs<1||acquisitionTimeoutMs>2147483647)
    throw TypeError("Invalid collector configuration");
  let active=null,timer=null;
  function emit(e){try{onEvent(e);}catch{}}
  function clearDeadline(cycle){
    const deadline=cycle.deadline;cycle.deadline=null;
    if(deadline!==null)cancelDeadline(deadline.id);
  }
  function abort(cycle){try{cycle.controller?.abort();}catch{}}
  function cancelled(cycle,batchId){
    if(cycle.cancelled&&!cycle.expired)emit({type:"cancelled",batchId,reason:"collector stopped during acquisition"});
    return null;
  }
  async function collectOnce(){
    if(active){emit({type:"skipped",reason:active.expired?"previous acquisition timed out and has not settled":"previous cycle active"});return null;}
    const cycle={cancelled:false,expired:false,phase:"acquiring",deadline:null,controller:null};
    active=cycle;let batchId;
    try{
      batchId=requireBatchId(newId());
      cycle.controller=makeAbort();
      const deadline={id:null};cycle.deadline=deadline;
      deadline.id=scheduleDeadline(()=>{
        if(active!==cycle||cycle.deadline!==deadline||cycle.cancelled||cycle.phase!=="acquiring")return;
        cycle.deadline=null;cycle.expired=true;
        // Keep the cycle occupied until the source settles, even if it ignores cancellation.
        emit({type:"error",batchId,code:"ACQUISITION_TIMEOUT",message:"Acquisition deadline exceeded; waiting for source to settle"});
        abort(cycle);
      },acquisitionTimeoutMs);
      const snapshot=await source({signal:cycle.controller?.signal});
      clearDeadline(cycle);
      if(cycle.cancelled||cycle.expired)return cancelled(cycle,batchId);
      const batch=buildBatch(snapshot,batchId,now(),sourceKind);
      cycle.phase="handoff";
      await send(batch);
      emit({type:"handed-off",batchId,receivedCount:batch.receivedCount,missingIds:batch.missingIds});
      return batch;
    }catch(error){
      if(cycle.phase==="acquiring"&&(cycle.cancelled||cycle.expired))return cancelled(cycle,batchId);
      const safeError=sourceKind==="synthetic"?error:new Error("Market collection or handoff failed");
      emit({type:"error",batchId,message:String(safeError?.message??safeError)});throw safeError;
    }finally{clearDeadline(cycle);active=null;}
  }
  function start(){
    if(timer!==null)return;
    const token={id:null};timer=token;
    const tick=()=>{if(timer===token)void collectOnce().catch(()=>{});};
    try{token.id=schedule(tick,intervalMs);}catch(error){timer=null;throw error;}
    tick();
  }
  function stop(){
    const token=timer;timer=null;if(token!==null)cancel(token.id);
    if(active?.phase==="acquiring"){active.cancelled=true;clearDeadline(active);abort(active);}
  }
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
    rejected=false;
    try{sender.start();if(!rejected)collector.start();}
    catch(error){
      try{collector.stop();}catch{}
      try{sender.stop();}catch{}
      throw error;
    }
  }
  resume();
  return {stop(){collector.stop();sender.stop();},resume,state:()=>sender.state()};
}
export {buildBatch,createCollector,createSourceClient};
