function displayValue(object,key){
  if(!Object.hasOwn(object,key))return "חסר";
  const value=object[key];
  if(value===null)return "null";
  if(value==="")return '""';
  return typeof value==="object"?JSON.stringify(value):String(value);
}

function marketColumns(rows){return [...new Set(rows.flatMap(row=>Object.keys(row.market)))].sort();}
export {displayValue,marketColumns};
