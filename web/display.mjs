function displayValue(object,key){
  if(!Object.hasOwn(object,key))return "חסר";
  const value=object[key];
  if(value===null)return "null";
  if(typeof value==="string"||typeof value==="object")return JSON.stringify(value);
  return String(value);
}

function marketColumns(rows){return [...new Set(rows.flatMap(row=>Object.keys(row.market)))].sort();}
function requireSourceView(data,sourceKind){
  if(!data||data.sourceKind!==sourceKind||!Array.isArray(data.rows)||data.rows.some(r=>r?.sourceKind!==sourceKind))throw Error("Source response mismatch");
  return data;
}
export {displayValue,marketColumns,requireSourceView};
