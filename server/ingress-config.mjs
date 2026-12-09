import {requireSourceKind} from "../browser/contract.mjs";
import {allowUpgrade} from "./protocol.mjs";

// Explicit local-only ingress; exact browser origin restriction, not authentication.
function createIngressConfig({sourceKind="synthetic",marketOrigin}={}){
  requireSourceKind(sourceKind);
  if(sourceKind==="synthetic"){
    if(marketOrigin!==undefined)throw Error("Market settings require explicit leumi source");
    return Object.freeze({sourceKind});
  }
  if(typeof marketOrigin!=="string"||!/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{1,5})?$/.test(marketOrigin))throw Error("Explicit approved HTTPS market origin required");
  return Object.freeze({sourceKind,marketOrigin});
}
function allowConfiguredUpgrade(request,config){
  if(config.sourceKind==="synthetic")return allowUpgrade(request);
  if(config.sourceKind!=="leumi"||request.host!=="127.0.0.1:8765"||request.path!=="/ingest"||request.origin!==config.marketOrigin||typeof request.protocols!=="string")return false;
  const protocols=request.protocols.split(",").map(p=>p.trim());
  return protocols.length===1&&protocols[0]==="marketflow-v1";
}
export {createIngressConfig,allowConfiguredUpgrade};
