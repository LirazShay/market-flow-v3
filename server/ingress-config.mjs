import {requireSourceKind} from "../browser/contract.mjs";
import {allowUpgrade} from "./protocol.mjs";

// The user opted out of a fixed browser-origin allowlist for market ingestion.
// HTTPS origin syntax is checked, but origin is not authenticated.
function createIngressConfig({sourceKind="synthetic"}={}){
  requireSourceKind(sourceKind);
  return Object.freeze({sourceKind});
}
function allowConfiguredUpgrade(request,config){
  if(config.sourceKind==="synthetic")return allowUpgrade(request);
  if(config.sourceKind!=="leumi"||request.host!=="127.0.0.1:8765"||request.path!=="/ingest"||typeof request.origin!=="string"||!/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{1,5})?$/i.test(request.origin)||typeof request.protocols!=="string")return false;
  const protocols=request.protocols.split(",").map(p=>p.trim());
  return protocols.length===1&&protocols[0]==="marketflow-v1";
}
export {createIngressConfig,allowConfiguredUpgrade};
