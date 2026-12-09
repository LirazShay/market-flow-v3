import {buildBatch,createCollector,createSourceClient} from "../browser/collector.mjs";
import {validateBatch,marketFields} from "../browser/contract.mjs";
async function sourceCollectorSmoke({buildBatch,createCollector,createSourceClient,validateBatch,marketFields}){
  const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
  const t="2026-01-01T10:00:01.000Z",id="123456";
  const fixture=()=>({expectedIds:[id,"123457"],records:[{securityId:id,securityName:"נייר בדיקה",measuredAt:t,market:{Key:id,LastKnownRate:100,DailyDealsQuantity:0,BuyLimit1:null,LastDealTimeOnly:""},sourceTimes:{LastDealTimeOnly:""}}]});
  const reject=async fn=>{try{await fn();return false;}catch{return true;}};
  const raw=fixture(), b=buildBatch(raw,"fixture",t,"leumi");
  check(validateBatch({type:"batch",...b},marketFields,"leumi").records.length===1,"additional-source batch contract");
  check(b.sourceKind==="leumi"&&!b.complete&&b.missingIds[0]==="123457","explicit partial coverage");
  check(b.records[0].measurementId===JSON.stringify(["leumi","fixture",id]),"source-qualified identity");
  raw.records[0].market.LastKnownRate=200;check(b.records[0].market.LastKnownRate===100,"detached batch");
  check(buildBatch(fixture(),"fixture",t).sourceKind==="leumi","default uses market format");
  check(await reject(()=>buildBatch(fixture(),"fixture",t,"other")),"unknown source rejected");
  const mismatched=fixture();mismatched.expectedIds.push("SYN-0001");
  check(await reject(()=>buildBatch(mismatched,"fixture",t,"leumi")),"mixed universe rejected");
  const sent=[],events=[];let seq=0;
  const c=createCollector({sourceKind:"leumi",source:async()=>fixture(),send:b=>sent.push(b),now:()=>t,newId:()=>String(++seq),onEvent:e=>events.push(e)});
  await c.collectOnce();await c.collectOnce();
  check(sent.length===2&&sent[0].sourceKind==="leumi","collector pinned source");
  check(sent[0].records[0].measurementId!==sent[1].records[0].measurementId,"equal fresh observations distinct");
  check(events.every(e=>e.type==="handed-off"),"handoff is not storage confirmation");
  let resolve;const delayed=createCollector({sourceKind:"leumi",source:()=>new Promise(r=>resolve=r),send:b=>sent.push(b),now:()=>t,newId:()=>"delay",onEvent:e=>events.push(e)});
  const pending=delayed.collectOnce();
  check(await delayed.collectOnce()===null&&events.at(-1).type==="skipped","no overlapping source reads");
  delayed.stop();resolve(fixture());check(await pending===null&&sent.length===2,"stop cancels pending read handoff");
  const errorCollector=createCollector({sourceKind:"leumi",source:async()=>{throw Error("opaque provider error");},send:()=>{},now:()=>t,newId:()=>"error",onEvent:e=>events.push(e)});
  check(await reject(()=>errorCollector.collectOnce())&&events.at(-1).message==="Market collection or handoff failed","provider errors not echoed");
  let transportEvent,starts=0,stops=0,senderStarts=0,senderStops=0,seenSource,collectorSource;
  const client=createSourceClient({sourceKind:"leumi",source:()=>fixture(),onEvent:e=>events.push(e),
    senderFactory:({sourceKind,onEvent})=>{seenSource=sourceKind;transportEvent=onEvent;return {start(){senderStarts++;},stop(){senderStops++;},enqueue(){},state:()=>({running:true})};},
    collectorFactory:({sourceKind})=>{collectorSource=sourceKind;return {start(){starts++;},stop(){stops++;}};}
  });
  check(seenSource==="leumi"&&collectorSource==="leumi"&&starts===1&&senderStarts===1,"shared lifecycle binds both factories to source");
  transportEvent({type:"rejected"});check(stops===1&&events.at(-1).sourceKind==="leumi","rejection stops matching collector");
  client.resume();check(starts===2&&senderStarts===2,"explicit resume");
  client.stop();check(stops===2&&senderStops===1,"stop closes shared lifecycle");
  let badStarts=0;
  createSourceClient({sourceKind:"leumi",source:()=>fixture(),senderFactory:({onEvent})=>({start(){onEvent({type:"rejected"});},stop(){},enqueue(){},state:()=>({})}),collectorFactory:()=>({start(){badStarts++;},stop(){}})});
  check(badStarts===0,"synchronous rejection prevents collector start");
  check(await reject(()=>createSourceClient({sourceKind:"leumi",source:()=>fixture()})),"no implicit external transport");
  return checks;
}
const checks=await sourceCollectorSmoke({buildBatch,createCollector,createSourceClient,validateBatch,marketFields});
for(const label of checks)console.log("PASS",label);
