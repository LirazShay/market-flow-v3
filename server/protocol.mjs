// Synthetic-only ingress protocol.
export const marketFields = [
  "Key",
  "LastKnownRate",
  "type",
  "ItemType",
  "ContinuousLastDealRate",
  "BaseRateChangePercentage",
  "LastDealRateBaseRateChangePercentage",
  "LastKnownRateDate",
  "DailyTurnover",
  "DailyNISRevenue",
  "DailyLowestRate",
  "DailyHighestRate",
  "LastDealVolume",
  "DailyDealsQuantity",
  "BaseRate",
  "SellLimit1",
  "BuyLimit1",
  "SellVolume1",
  "BuyVolume1",
  "trade_time",
  "LastDealTimeOnly",
  "DailyAvrageRate",
  "DailyAvrageRateMaof",
  "ChangeBaseRateBuy1",
  "ChangeBaseRateSell1",
  "BuyReturn1",
  "SellReturn1",
  "SellLimit2",
  "BuyLimit2",
  "SellVolume2",
  "BuyVolume2",
  "ChangeBaseRateBuy2",
  "ChangeBaseRateSell2",
  "SellLimit3",
  "BuyLimit3",
  "SellVolume3",
  "BuyVolume3",
  "ChangeBaseRateBuy3",
  "ChangeBaseRateSell3",
  "SellLimit4",
  "BuyLimit4",
  "SellVolume4",
  "BuyVolume4",
  "ChangeBaseRateBuy4",
  "ChangeBaseRateSell4",
  "SellLimit5",
  "BuyLimit5",
  "SellVolume5",
  "BuyVolume5",
  "ChangeBaseRateBuy5",
  "ChangeBaseRateSell5",
  "BnS_Bursa",
  "BnSVega",
  "BnSDelta",
  "BnSGamma",
  "BnSOmega",
  "BnSTheta",
  "OpenPositions",
  "GalumPrice",
  "GalumChangePercentage"
];

function validateBatch(batch, marketFields) {
  const fail=message=>{throw new TypeError(message);};
  const isObject=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
  const own=(v,k)=>Object.hasOwn(v,k);
  const exact=(v,required,optional=[])=>{
    if(!isObject(v)||required.some(k=>!own(v,k))||Object.keys(v).some(k=>!required.includes(k)&&!optional.includes(k)))fail("Unexpected or missing envelope field");
  };
  const utc=v=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
  const id=v=>typeof v==="string"&&/^SYN-(?:[0-9]{4}|10000)$/.test(v)&&v!=="SYN-0000";
  const count=v=>Number.isSafeInteger(v)&&v>=0&&v<=10000;
  const allowed=new Set(marketFields);
  const timeFields=new Set(["LastKnownRateDate","trade_time","LastDealTimeOnly","AsOfDate"]);
  exact(batch,["type","version","sourceKind","batchId","collectedAt","expectedCount","receivedCount","missingIds","complete","records"]);
  if(batch.type!=="batch"||batch.version!==1||batch.sourceKind!=="synthetic")fail("Only synthetic v1 batches supported");
  if(typeof batch.batchId!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(batch.batchId)||!utc(batch.collectedAt))fail("Invalid batch ID or collection time");
  if(!count(batch.expectedCount)||batch.expectedCount===0||!count(batch.receivedCount)||!Array.isArray(batch.records)||!Array.isArray(batch.missingIds))fail("Invalid batch counts");
  if(batch.receivedCount!==batch.records.length||batch.expectedCount!==batch.receivedCount+batch.missingIds.length||batch.complete!==(batch.missingIds.length===0))fail("Inconsistent batch coverage");
  const seen=new Set();
  for(const missing of batch.missingIds){if(!id(missing)||seen.has(missing))fail("Invalid or duplicate missing ID");seen.add(missing);}
  for(const record of batch.records){
    exact(record,["measurementId","securityId","measuredAt","market","sourceTimes"],["securityName"]);
    if(!id(record.securityId)||seen.has(record.securityId)||record.measurementId!==JSON.stringify([batch.batchId,record.securityId]))fail("Invalid or duplicate measurement identity");
    seen.add(record.securityId);
    if(!utc(record.measuredAt)||record.measuredAt>batch.collectedAt)fail("Invalid measurement time");
    if(own(record,"securityName")&&record.securityName!==null&&record.securityName!=="Synthetic "+Number(record.securityId.slice(4)))fail("Invalid synthetic name");
    if(!isObject(record.market)||!isObject(record.sourceTimes)||record.market.Key!==record.securityId)fail("Invalid market or source time fields");
    for(const [key,value] of Object.entries(record.market)){
      if(!allowed.has(key)&&!/^Synthetic[A-Za-z0-9_]{1,64}$/.test(key))fail("Unapproved synthetic market field");
      if(value!==null&&typeof value!=="string"&&typeof value!=="boolean"&&!(typeof value==="number"&&Number.isFinite(value)))fail("Unsupported market field value");
      if(typeof value==="string"&&value.length>256)fail("Market string exceeds limit");
    }
    for(const [key,value] of Object.entries(record.sourceTimes)){
      if(!timeFields.has(key)||(value!==null&&(typeof value!=="string"||value.length>128)))fail("Invalid source time field");
      if(own(record.market,key)&&record.market[key]!==value)fail("Conflicting source time");
    }
  }
  return batch;
}

async function handleBatch(wire,{marketFields,persist=null,maxBytes=4*1024*1024,receivedAt=new Date().toISOString()}){
  if(typeof wire!=="string"||wire.length>maxBytes)return {close:1009,reason:"Invalid message size or type"};
  let batch;
  try{batch=JSON.parse(wire);}catch{return {close:1007,reason:"Invalid JSON"};}
  const batchId=typeof batch?.batchId==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(batch.batchId)?batch.batchId:null;
  try{validateBatch(batch,marketFields);}catch{return batchId?{reply:{version:1,type:"rejected",batchId,code:"INVALID_BATCH"}}:{close:1008,reason:"Invalid batch"};}
  if(!persist)return {close:1013,reason:"Storage not ready"};
  try{
    const result=await persist(batch,{receivedAt});
    if(result?.committed!==true||result.persistedCount!==batch.receivedCount)return {close:1011,reason:"Storage confirmation invalid"};
    return {reply:{version:1,type:"persisted",batchId,persistedCount:result.persistedCount}};
  }catch(error){
    if(["BATCH_CONFLICT","EMPTY_BATCH"].includes(error?.code))return {reply:{version:1,type:"rejected",batchId,code:error.code}};
    return {close:1011,reason:"Storage failed"};
  }
}

function allowUpgrade({host,origin,path}){
  return host==="127.0.0.1:8765"&&origin==="http://127.0.0.1:8765"&&path==="/ingest";
}

export { validateBatch, handleBatch, allowUpgrade };
