// Source-bound ingress protocol; production connection policy remains local/synthetic.
import {marketFields,validateBatch,requireSourceKind} from "../browser/contract.mjs";
import {utf8Bytes} from "../browser/websocket-sender.mjs";
export {marketFields};

async function handleBatch(wire,{marketFields,sourceKind="synthetic",persist=null,maxBytes=4*1024*1024,receivedAt=new Date().toISOString(),onValidated=()=>{}}){
  try{requireSourceKind(sourceKind);}catch{return {close:1008,reason:"Unsupported source context"};}
  const receipt=fields=>({version:1,...(sourceKind==="synthetic"?{}:{sourceKind}),...fields});
  if(typeof wire!=="string"||utf8Bytes(wire)>maxBytes)return {close:1009,reason:"Invalid message size or type"};
  let batch;
  try{batch=JSON.parse(wire);}catch{return {close:1007,reason:"Invalid JSON"};}
  const batchId=typeof batch?.batchId==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(batch.batchId)?batch.batchId:null;
  try{validateBatch(batch,marketFields,sourceKind);}catch{return batchId?{reply:receipt({type:"rejected",batchId,code:"INVALID_BATCH"})}:{close:1008,reason:"Invalid batch"};}
  const expectedCount=batch.receivedCount;
  // Telemetry is an observer, not an input to persistence.
  try{onValidated(JSON.parse(wire),receivedAt);}catch{}
  if(expectedCount===0)return {reply:receipt({type:"rejected",batchId,code:"EMPTY_BATCH"})};
  if(!persist)return {close:1013,reason:"Storage not ready"};
  try{
    const result=await persist(batch,{receivedAt});
    if(result?.committed!==true||result.persistedCount!==expectedCount)return {close:1011,reason:"Storage confirmation invalid"};
    return {reply:receipt({type:"persisted",batchId,persistedCount:result.persistedCount})};
  }catch(error){
    if(["BATCH_CONFLICT","EMPTY_BATCH","BATCH_TOO_LARGE"].includes(error?.code))return {reply:receipt({type:"rejected",batchId,code:error.code})};
    return {close:1011,reason:"Storage failed"};
  }
}

function allowUpgrade({host,origin,path}){
  return host==="127.0.0.1:8765"&&origin==="http://127.0.0.1:8765"&&path==="/ingest";
}

export { validateBatch, handleBatch, allowUpgrade };
