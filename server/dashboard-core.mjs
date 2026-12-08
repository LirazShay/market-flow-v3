import {requireSourceKind} from "../browser/contract.mjs";

function parsePage(q){
  if([...q.keys()].some(k=>k!=="limit"&&k!=="offset"&&k!=="sourceKind")||q.getAll("limit").length>1||q.getAll("offset").length>1||q.getAll("sourceKind").length>1)throw Error("Invalid page parameters");
  function integer(key,fallback,min,max){
    const raw=q.get(key);
    if(raw===null)return fallback;
    if(!/^(0|[1-9][0-9]*)$/.test(raw))throw Error("Invalid "+key);
    const n=Number(raw);
    if(!Number.isSafeInteger(n)||n<min||n>max)throw Error("Invalid "+key);
    return n;
  }
  const kind=q.get("sourceKind");
  return {limit:integer("limit",25,1,100),offset:integer("offset",0,0,Number.MAX_SAFE_INTEGER-100),...(kind===null?{}:{sourceKind:requireSourceKind(kind)})};
}

function mapDashboard(summary,latest,interval,rows,page){
  const [total,receivedRate,storedRate,measuredAt,receivedAt,storedAt]=summary;
  return {total,receivedRate,storedRate,measuredAt,receivedAt,storedAt,
    last:latest?{batchId:latest[0],receivedCount:latest[1],expectedCount:latest[2],complete:latest[3],missingIds:JSON.parse(latest[4]),collectedAt:latest[5]}:null,
    measurementIntervalMs:interval??null,...page,
    rows:rows.map(r=>({measurementId:r[0],batchId:r[1],securityId:r[2],securityName:r[3],securityNamePresent:r[4],measuredAt:r[5],collectedAt:r[6],receivedAt:r[7],storedAt:r[8],sourceKind:r[9],market:JSON.parse(r[10]),sourceTimes:JSON.parse(r[11]),complete:r[12],expectedCount:r[13],receivedCount:r[14],missingIds:JSON.parse(r[15]),batchHash:r[16]}))};
}
export {parsePage,mapDashboard};
