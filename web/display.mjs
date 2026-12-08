function displayValue(object,key){
  if(!Object.hasOwn(object,key))return "חסר";
  const value=object[key];
  if(value===null)return "null";
  if(typeof value==="string"||typeof value==="object")return JSON.stringify(value);
  return String(value);
}

function marketColumns(rows){return [...new Set(rows.flatMap(row=>Object.keys(row.market)))].sort();}
function requireSourceView(data,sourceKind,page=null){
  if(!data||data.sourceKind!==sourceKind||!Array.isArray(data.rows)||data.rows.some(r=>r?.sourceKind!==sourceKind))throw Error("Source response mismatch");
  if(page){
    if(data.limit!==page.limit||data.offset!==page.offset||data.rows.length>page.limit||
      typeof data.total!=="string"||!/^(0|[1-9][0-9]*)$/.test(data.total)||
      !["synthetic","leumi"].includes(data.ingressSourceKind)||
      !Number.isSafeInteger(data.connected)||data.connected<0||
      ![data.receivedRate,data.storedRate].every(v=>typeof v==="number"&&Number.isFinite(v)&&v>=0)||
      !(data.measurementIntervalMs===null||typeof data.measurementIntervalMs==="number"&&Number.isFinite(data.measurementIntervalMs)&&data.measurementIntervalMs>=0)||
      data.rows.some(r=>!r.market||typeof r.market!=="object"||Array.isArray(r.market)))throw Error("Invalid dashboard response");
    if(data.ingressSourceKind!==sourceKind&&(data.connected!==0||data.ingress!==null||data.lastError!==null))throw Error("Unrelated ingress status");
  }
  return data;
}
export {displayValue,marketColumns,requireSourceView};
