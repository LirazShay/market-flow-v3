import {marketFields,validateBatch,measurementIdentity,requireSecurityId,requireSourceSecurityId} from "../browser/contract.mjs";
async function sourceContractSmoke({marketFields,validateBatch,measurementIdentity,requireSecurityId,requireSourceSecurityId}){
  const passed=[];const check=(ok,label)=>{if(!ok)throw Error(label);passed.push(label);};
  const t="2026-01-01T10:00:01.000Z", id="123456", batchId="fixture-1";
  function fixture(){return {type:"batch",version:1,sourceKind:"leumi",batchId,collectedAt:t,expectedCount:1,receivedCount:1,missingIds:[],complete:true,records:[{securityId:id,securityName:"נייר דוגמה",measurementId:measurementIdentity(batchId,id,"leumi"),measuredAt:t,market:{Key:id,LastKnownRate:100,DailyDealsQuantity:0,BuyLimit1:null,LastDealTimeOnly:"",ItemType:"Equity"},sourceTimes:{LastDealTimeOnly:""}}]};}
  function rejects(fn){try{fn();return false;}catch{return true;}}
  const b=fixture(),before=JSON.stringify(b);
  check(validateBatch(b,marketFields,"leumi")===b&&JSON.stringify(b)===before,"explicit fixture contract preserves values");
  check(rejects(()=>validateBatch(b)),"default ingress remains synthetic only");
  check(rejects(()=>validateBatch(b,marketFields,"unknown")),"unknown source refused");
  check(measurementIdentity(batchId,"SYN-0001")===JSON.stringify([batchId,"SYN-0001"]),"legacy identity unchanged");
  check(b.records[0].measurementId===JSON.stringify(["leumi",batchId,id]),"additional source identity namespaced");
  check(rejects(()=>requireSourceSecurityId("SYN-0001","leumi"))&&rejects(()=>requireSecurityId(id)),"ID policies separated");
  check(["SYN-0001","SYN-0002"].map(requireSecurityId).length===2,"legacy callback compatibility");
  for(const [label,edit] of [
    ["wrong record identity",x=>x.records[0].measurementId=JSON.stringify([batchId,id])],
    ["unknown field",x=>x.records[0].market.Unapproved=1],
    ["synthetic extension refused",x=>x.records[0].market.SyntheticExtra=1],
    ["numeric string refused",x=>x.records[0].market.LastKnownRate="100"],
    ["nested data refused",x=>x.records[0].market.LastKnownRate={value:100}],
    ["timestamp mismatch",x=>x.records[0].sourceTimes.LastDealTimeOnly="10:00"],
    ["unpaired timestamp refused",x=>x.records[0].sourceTimes.trade_time="10:00"],
    ["numeric key refused",x=>x.records[0].market.Key=123456]
  ]){const x=fixture();edit(x);check(rejects(()=>validateBatch(x,marketFields,"leumi")),label);}
  const partial=fixture();partial.expectedCount=2;partial.complete=false;partial.missingIds=["123457"];
  check(validateBatch(partial,marketFields,"leumi").missingIds.length===1,"partial coverage preserved");
  check(rejects(()=>validateBatch({...b,sourceKind:"synthetic"},marketFields,"leumi")),"declared source cannot override caller");
  return passed;
}
const checks=await sourceContractSmoke({marketFields,validateBatch,measurementIdentity,requireSecurityId,requireSourceSecurityId});
for(const c of checks)console.log("PASS",c);
console.log(checks.length+" checks passed");
