// Sender-independent local receiver. No origin or sender identity is trusted.
function allowConfiguredUpgrade(request){
  if(request.host!=="127.0.0.1:8765"||request.path!=="/ingest"||typeof request.protocols!=="string")return false;
  const protocols=request.protocols.split(",").map(p=>p.trim());
  return protocols.length===1&&protocols[0]==="marketflow-v1";
}
export {allowConfiguredUpgrade};
