export const marketFields = Object.freeze([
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
]);

function requireBatchId(v){if(typeof v!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(v))throw TypeError("Invalid batch identifier");return v;}

function requireSecurityId(v){if(typeof v!=="string"||!/^SYN-(?:[0-9]{4}|10000)$/.test(v)||v==="SYN-0000")throw TypeError("Invalid synthetic security ID");return v;}

// Trusted caller selects source; schema support does not authorize ingestion.
function requireSourceKind(v){if(v!=="synthetic"&&v!=="leumi")throw TypeError("Unsupported source kind");return v;}
function requireSourceSecurityId(v,sourceKind){
  requireSourceKind(sourceKind);
  if(sourceKind==="synthetic")return requireSecurityId(v);
  if(typeof v!=="string"||!/^[1-9][0-9]{0,31}$/.test(v))throw TypeError("Invalid market security ID");
  return v;
}
function measurementIdentity(batchId,securityId,sourceKind="synthetic"){
  requireBatchId(batchId);requireSourceSecurityId(securityId,sourceKind);
  return JSON.stringify(sourceKind==="synthetic"?[batchId,securityId]:[sourceKind,batchId,securityId]);
}

function requireUtc(v){if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v)throw TypeError("Invalid UTC timestamp");return v;}

function requirePlain(v,label){if(!v||typeof v!=="object"||Array.isArray(v)||(Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null))throw TypeError("Invalid "+label);return v;}

function exact(v,required,optional=[]){
  requirePlain(v,"object");
  const keys=Reflect.ownKeys(v);
  if(required.some(k=>!Object.hasOwn(v,k))||keys.some(k=>typeof k!=="string"||(!required.includes(k)&&!optional.includes(k))))throw TypeError("Unexpected or missing field");
  for(const k of keys){const d=Object.getOwnPropertyDescriptor(v,k);if(!d.enumerable||!Object.hasOwn(d,"value"))throw TypeError("Non-data property");}
}

function denseArray(v,max=10000){if(!Array.isArray(v)||Object.getPrototypeOf(v)!==Array.prototype||v.length>max||Reflect.ownKeys(v).length!==v.length+1)throw TypeError("Invalid array");for(let i=0;i<v.length;i++){const d=Object.getOwnPropertyDescriptor(v,String(i));if(!d?.enumerable||!Object.hasOwn(d,"value"))throw TypeError("Invalid array entry");}return v;}

function validateMarket(market,sourceTimes,securityId,fields,sourceKind){
  requirePlain(market,"market");requirePlain(sourceTimes,"sourceTimes");
  const synthetic=sourceKind==="synthetic";
  const allowed=new Set(synthetic?fields:marketFields), times=new Set(["LastKnownRateDate","trade_time","LastDealTimeOnly"]);
  if(synthetic)times.add("AsOfDate");
  function entries(v){return Reflect.ownKeys(v).map(k=>{const d=Object.getOwnPropertyDescriptor(v,k);if(typeof k!=="string"||!d.enumerable||!Object.hasOwn(d,"value"))throw TypeError("Non-data property");return [k,d.value];});}
  for(const [key,v] of entries(market)){
    if(!allowed.has(key)&&!(synthetic&&/^Synthetic[A-Za-z0-9_]{1,64}$/.test(key)))throw TypeError("Unapproved market field");
    if(v!==null&&typeof v!=="boolean"&&typeof v!=="string"&&!(typeof v==="number"&&Number.isFinite(v)&&(!Number.isInteger(v)||Number.isSafeInteger(v))&&!Object.is(v,-0)))throw TypeError("Unsupported market value");
    if(typeof v==="string"&&v.length>256)throw TypeError("Market string too long");
    if(!synthetic&&v!==null){
      const stringField=key==="Key"||key==="ItemType"||times.has(key);
      if(stringField?typeof v!=="string":typeof v!=="number")throw TypeError("Invalid market field type");
    }
    if(times.has(key)&&v!==null&&typeof v!=="string")throw TypeError("Invalid market timestamp");
    if(times.has(key)&&(!Object.hasOwn(sourceTimes,key)||sourceTimes[key]!==v))throw TypeError("Source timestamp missing or different");
  }
  if(!Object.hasOwn(market,"Key")||market.Key!==securityId)throw TypeError("Invalid market identity");
  for(const [key,v] of entries(sourceTimes)){
    if(!times.has(key)||(v!==null&&(typeof v!=="string"||v.length>128)))throw TypeError("Invalid source timestamp");
    if((!synthetic&&!Object.hasOwn(market,key))||(Object.hasOwn(market,key)&&market[key]!==v))throw TypeError("Conflicting source time");
  }
}

function validateRecord(record,collectedAt,fields,batchId=null,sourceKind="synthetic"){
  requireSourceKind(sourceKind);requireUtc(collectedAt);
  const required=["securityId","measuredAt","market","sourceTimes"];
  if(batchId!==null)required.push("measurementId");
  exact(record,required,["securityName"]);
  const id=requireSourceSecurityId(record.securityId,sourceKind);
  requireUtc(record.measuredAt);
  if(record.measuredAt>collectedAt)throw TypeError("Measurement after collection");
  if(batchId!==null&&record.measurementId!==measurementIdentity(batchId,id,sourceKind))throw TypeError("Invalid measurement identity");
  if(Object.hasOwn(record,"securityName")&&record.securityName!==null){
    const name=record.securityName;
    if(sourceKind==="synthetic"){
      if(name!=="Synthetic "+Number(id.slice(4)))throw TypeError("Invalid synthetic name");
    }else if(typeof name!=="string"||name.length>256||/[\u0000-\u001f\u007f-\u009f]/.test(name))throw TypeError("Invalid market name");
  }
  validateMarket(record.market,record.sourceTimes,id,fields,sourceKind);
  return id;
}

function validateBatch(batch,fields=marketFields,sourceKind="synthetic"){
  requireSourceKind(sourceKind);
  exact(batch,["type","version","sourceKind","batchId","collectedAt","expectedCount","receivedCount","missingIds","complete","records"]);
  if(batch.type!=="batch"||batch.version!==1||batch.sourceKind!==sourceKind)throw TypeError("Source or protocol mismatch");
  requireBatchId(batch.batchId);requireUtc(batch.collectedAt);
  const records=denseArray(batch.records),missing=denseArray(batch.missingIds);
  if(!Number.isSafeInteger(batch.expectedCount)||batch.expectedCount<1||batch.expectedCount>10000||batch.receivedCount!==records.length||batch.expectedCount!==records.length+missing.length||batch.complete!==(missing.length===0))throw TypeError("Invalid batch coverage");
  const seen=new Set();
  for(const id of missing){requireSourceSecurityId(id,sourceKind);if(seen.has(id))throw TypeError("Duplicate ID");seen.add(id);}
  for(const r of records){const id=validateRecord(r,batch.collectedAt,fields,batch.batchId,sourceKind);if(seen.has(id))throw TypeError("Duplicate ID");seen.add(id);}
  return batch;
}
export {requireBatchId,requireSecurityId,requireSourceKind,requireSourceSecurityId,measurementIdentity,requireUtc,exact,denseArray,validateRecord,validateBatch};
