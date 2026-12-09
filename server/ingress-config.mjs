import {requireSourceKind} from "../browser/contract.mjs";
import {allowUpgrade} from "./protocol.mjs";

// Separate, explicit, local-only ingestion configuration. The key authorizes
// only market-data ingestion on the local machine; it is NOT a bank credential.
function createIngressConfig({sourceKind="synthetic",marketOrigin,localToken}={}){
  requireSourceKind(sourceKind);
  if(sourceKind==="synthetic"){
    if(marketOrigin!==undefined||localToken!==undefined)throw Error("Market settings require explicit leumi source");
    return Object.freeze({sourceKind});
  }
  if(typeof marketOrigin!=="string"||!/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{1,5})?$/.test(marketOrigin))throw Error("Explicit approved HTTPS market origin required");
  if(typeof localToken!=="string"||! /^[a-f0-9]{64}$/.test(localToken))throw Error("A separate random 64-hex local ingestion key is required");
  return Object.freeze({sourceKind,marketOrigin,localToken});
}
function allowConfiguredUpgrade(request,config){
  if(config.sourceKind==="synthetic")return allowUpgrade(request);
  if(config.sourceKind!=="leumi"||request.host!=="127.0.0.1:8765"||request.path!=="/ingest"||request.origin!==config.marketOrigin||typeof request.protocols!=="string")return false;
  const protocols=request.protocols.split(",").map(p=>p.trim());
  return protocols.length===2&&protocols[0]==="marketflow-v1"&&protocols[1]==="mf-"+config.localToken;
}
export {createIngressConfig,allowConfiguredUpgrade};
