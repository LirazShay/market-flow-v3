import {buildBatch,createCollector} from "../browser/collector.mjs";
import {validateBatch,marketFields} from "../browser/contract.mjs";
async function regression({buildBatch,createCollector,validateBatch,marketFields}){
  const passed=[];const check=(ok,label)=>{if(!ok)throw Error(label);passed.push(label);};
  const t="2026-01-01T10:00:01.000Z";
  const raw=()=>({expectedIds:["SYN-0001"],records:[{securityId:"SYN-0001",securityName:"Synthetic 1",measuredAt:t,market:{Key:"SYN-0001",BuyLimit1:null,DailyDealsQuantity:0,LastDealTimeOnly:"",SyntheticExtra:17},sourceTimes:{LastDealTimeOnly:""}}]});
  const wire=r=>({type:"batch",...buildBatch(r,"test-1",t)});
  const batch=wire(raw());check(validateBatch(batch,marketFields)===batch,"collector output accepted by ingress");
  function rejected(fn){try{fn();return false;}catch{return true;}}
  for(const [label,edit] of [
    ["unapproved field",r=>r.records[0].market.Cookie="test"],
    ["nested extension",r=>r.records[0].market.SyntheticExtra={x:1}],
    ["missing Key",r=>delete r.records[0].market.Key],
    ["missing timestamp provenance",r=>delete r.records[0].sourceTimes.LastDealTimeOnly],
    ["timestamp conflict",r=>r.records[0].sourceTimes.LastDealTimeOnly="10:00"],
    ["nonfinite",r=>r.records[0].market.SyntheticExtra=NaN],
    ["unsafe integer",r=>r.records[0].market.SyntheticExtra=9007199254740992],
    ["negative zero",r=>r.records[0].market.SyntheticExtra=-0],
    ["undefined",r=>r.records[0].market.SyntheticExtra=undefined],
    ["accessor",r=>Object.defineProperty(r.records[0].market,"SyntheticExtra",{get:()=>1,enumerable:true})],
    ["sparse records",r=>delete r.records[0]],
    ["invalid synthetic ID",r=>r.expectedIds[0]="OTHER"],
    ["unexpected record field",r=>r.records[0].account="test"]
  ]){const r=raw();edit(r);check(rejected(()=>wire(r)),label);}
  check(rejected(()=>buildBatch(raw(),"bad id",t)),"invalid batch id");
  const p=raw();p.expectedIds.push("SYN-0002");check(validateBatch(wire(p),marketFields).missingIds[0]==="SYN-0002","partial accepted on both sides");
  const mutate=raw(), built=wire(mutate);mutate.records[0].market.SyntheticExtra=22;check(built.records[0].market.SyntheticExtra===17,"snapshot detached");
  let release,sent=0;const events=[];const c=createCollector({source:()=>new Promise(r=>release=r),send:()=>sent++,now:()=>t,newId:()=>"test",onEvent:e=>events.push(e)});
  const work=c.collectOnce();c.stop();release(raw());check(await work===null&&sent===0&&events.at(-1).type==="cancelled","stop cancels pending acquisition");
  const observer=createCollector({source:async()=>raw(),send:()=>sent++,now:()=>t,newId:()=>"test",onEvent:()=>{throw Error("observer");}});
  check((await observer.collectOnce()).receivedCount===1&&(await observer.collectOnce()).receivedCount===1,"observer failure does not poison collector");
  const broken=createCollector({source:async()=>{throw null;},send:()=>{},now:()=>t,newId:()=>"test",onEvent:e=>events.push(e)});
  try{await broken.collectOnce();}catch{}check(events.at(-1).type==="error"&&events.at(-1).message==="null","non-Error rejection reported");
  return passed;
}
const checks=await regression({buildBatch,createCollector,validateBatch,marketFields});
for(const c of checks)console.log("PASS",c);
