import {exact,validateBatch,marketFields,requireSourceKind} from "./contract.mjs";

function utf8Bytes(text){
  let size=0;for(const ch of text){const cp=ch.codePointAt(0);size+=cp<=0x7f?1:cp<=0x7ff?2:cp<=0xffff?3:4;}return size;
}

function createWebSocketSender({
  sourceKind="synthetic",socketFactory,onEvent=()=>{},
  schedule=(fn,ms)=>setTimeout(fn,ms),cancel=id=>clearTimeout(id),
  retryMs=1000,timeoutMs=5000,maxBatches=30,maxBytes=32*1024*1024,maxMessageBytes=4*1024*1024,
  validate=validateBatch
}={}){
  requireSourceKind(sourceKind);
  if(socketFactory===undefined&&sourceKind==="synthetic")socketFactory=url=>new WebSocket(url);
  if(typeof socketFactory!=="function"||typeof validate!=="function")throw TypeError("Explicit transport required for additional source");
  const url="ws://127.0.0.1:8765/ingest";
  for(const n of [retryMs,timeoutMs,maxBatches,maxBytes,maxMessageBytes])if(!Number.isSafeInteger(n)||n<1)throw TypeError("Invalid transport limit");
  if(retryMs<100||retryMs>2147483647||timeoutMs>2147483647||maxMessageBytes>maxBytes||maxMessageBytes>4*1024*1024)throw TypeError("Invalid retry or size limit");
  let running=false,socket=null,connected=false,awaiting=false,deadline=null,retry=null,pendingBytes=0,confirmedBatches=0,rejectedBatches=0,droppedBatches=0;
  const queue=[];
  function emit(e){try{onEvent(e);}catch{}}
  function state(){return {sourceKind,running,connected,awaiting,pendingBatches:queue.length,pendingBytes,confirmedBatches,rejectedBatches,droppedBatches,headBatchId:queue[0]?.id??null};}
  function clearDeadline(){if(deadline){cancel(deadline.id);deadline=null;}}
  function clearRetry(){if(retry){cancel(retry.id);retry=null;}}
  function detach(){clearDeadline();const old=socket;socket=null;connected=false;awaiting=false;if(old){try{old.close();}catch{}}}
  function later(reason){
    detach();emit({type:"disconnected",reason,...state()});
    if(running&&!socket&&!retry){
      const token={};retry=token;token.id=schedule(()=>{if(retry!==token)return;retry=null;connect();},retryMs);
    }
  }
  function armDeadline(reason){
    clearDeadline();const token={};deadline=token;
    token.id=schedule(()=>{if(deadline!==token)return;deadline=null;later(reason);},timeoutMs);
  }
  function pump(){
    if(!running||!connected||!socket||awaiting||!queue.length)return;
    const head=queue[0];awaiting=true;armDeadline("persistence acknowledgement timeout");
    try{socket.send(head.wire);}catch{later("socket send failed");return;}
    emit({type:"sent",batchId:head.id,...state()});
  }
  function handleMessage(e){
    let reply;
    try{if(typeof e.data!=="string"||utf8Bytes(e.data)>4096)throw Error("Invalid reply");reply=JSON.parse(e.data);}catch{later("invalid acknowledgement");return;}
    const head=queue[0];
    if(!awaiting||!head||!reply||reply.version!==1||reply.batchId!==head.id||(sourceKind!=="synthetic"?reply.sourceKind!==sourceKind:Object.hasOwn(reply,"sourceKind")&&reply.sourceKind!==sourceKind)){later("unexpected acknowledgement");return;}
    if(reply.type==="rejected"){
      rejectedBatches++;stop();
      emit({type:"rejected",batchId:head.id,code:typeof reply.code==="string"&&/^[A-Z_]{1,64}$/.test(reply.code)?reply.code:"REJECTED",reason:"server rejected batch; retained for inspection",...state()});return;
    }
    if(reply.type!=="persisted"||!Number.isSafeInteger(reply.persistedCount)||reply.persistedCount!==head.count){later("invalid persistence acknowledgement");return;}
    clearDeadline();awaiting=false;queue.shift();pendingBytes-=head.bytes;confirmedBatches++;
    emit({type:"persisted",batchId:head.id,persistedCount:reply.persistedCount,...state()});pump();
  }
  function connect(){
    if(!running||socket)return;
    try{
      const candidate=socketFactory(url);socket=candidate;armDeadline("connection timeout");
      candidate.addEventListener("open",()=>{if(socket!==candidate||!running||connected)return;clearDeadline();connected=true;emit({type:"connected",...state()});pump();});
      candidate.addEventListener("message",e=>{if(socket===candidate&&running&&connected)handleMessage(e);});
      candidate.addEventListener("close",()=>{if(socket===candidate)later("socket closed");});
      candidate.addEventListener("error",()=>{if(socket===candidate)later("socket error");});
    }catch{later("socket creation failed");}
  }
  function start(){if(running)return;running=true;connect();}
  function stop(){running=false;clearRetry();detach();emit({type:"stopped",...state()});}
  function enqueue(batch){
    if(!running)throw Error("Transport is stopped");
    let wire,bytes,id,count;
    try{
      exact(batch,["version","sourceKind","batchId","collectedAt","expectedCount","receivedCount","missingIds","complete","records"]);
      const envelope={type:"batch",...batch};
      // An injected validator may add restrictions, never remove the source contract.
      validateBatch(envelope,marketFields,sourceKind);
      if(envelope.receivedCount===0)throw Error("Empty measurement batch");
      wire=JSON.stringify(envelope);bytes=utf8Bytes(wire);
      // Optional validation sees a detached copy, never the payload that will be queued.
      const snapshot=JSON.parse(wire);
      validateBatch(snapshot,marketFields,sourceKind);
      id=snapshot.batchId;count=snapshot.receivedCount;
      if(validate!==validateBatch)validate(snapshot,marketFields,sourceKind);
      if(!running)throw Error("Transport stopped during validation");
    }catch(error){droppedBatches++;emit({type:"invalid-batch",reason:sourceKind==="synthetic"?String(error?.message??error):"Invalid market batch",...state()});throw error;}
    const prior=queue.find(item=>item.id===id);
    if(prior){
      if(prior.wire!==wire){droppedBatches++;emit({type:"invalid-batch",batchId:id,reason:"Batch identifier collision",...state()});throw Error("Batch identifier collision");}
      return {queued:true,duplicate:true};
    }
    if(bytes>maxMessageBytes||queue.length>=maxBatches||pendingBytes+bytes>maxBytes){
      droppedBatches++;emit({type:"overflow",batchId:id,reason:"queue or message limit exceeded",...state()});throw Error("Transport queue full or batch too large; batch not accepted");
    }
    queue.push({id,count,wire,bytes});pendingBytes+=bytes;
    emit({type:"queued",batchId:id,...state()});pump();return {queued:true,duplicate:false};
  }
  return {start,stop,enqueue,state};
}
export {utf8Bytes,createWebSocketSender};
