import { validateBatch,handleBatch,allowUpgrade,marketFields } from '../server/protocol.mjs';

async function runTests({validateBatch,handleBatch,allowUpgrade,marketFields}){
  const passed=[];function check(ok,label){if(!ok)throw Error(label);passed.push(label);}
  const t="2026-01-01T10:00:01.000Z";
  function batch(n=3){
    const records=Array.from({length:n},(_,i)=>{
      const securityId="SYN-"+String(i+1).padStart(4,"0");
      return {securityId,securityName:"Synthetic "+(i+1),measurementId:JSON.stringify(["batch-1",securityId]),measuredAt:t,market:{...Object.fromEntries(marketFields.map(k=>[k,null])),Key:securityId,DailyDealsQuantity:0,LastDealTimeOnly:"",SyntheticExtra:42},sourceTimes:{LastKnownRateDate:null,trade_time:null,LastDealTimeOnly:""}};
    });
    return {type:"batch",version:1,sourceKind:"synthetic",batchId:"batch-1",collectedAt:t,expectedCount:n,receivedCount:n,missingIds:[],complete:true,records};
  }
  function bad(edit,label){const b=batch();edit(b);let rejected=false;try{validateBatch(b,marketFields);}catch{rejected=true;}check(rejected,label);}
  const b=batch();delete b.records[0].market.BuyVolume1;
  const valid=validateBatch(b,marketFields);
  check(valid===b&&valid.records[0].market.DailyDealsQuantity===0&&valid.records[0].market.BuyLimit1===null&&valid.records[0].market.LastDealTimeOnly===""&&!Object.hasOwn(valid.records[0].market,"BuyVolume1")&&valid.records[0].market.SyntheticExtra===42,"raw scalar values and missing keys preserved");
  check(validateBatch(batch(561),marketFields).records.length===561,"561 synthetic records accepted");
  const p=batch();p.records.pop();p.receivedCount=2;p.missingIds=["SYN-0003"];p.complete=false;
  check(validateBatch(p,marketFields).complete===false,"partial coverage valid");
  bad(x=>x.sourceKind="live","live source rejected");
  bad(x=>x.receivedCount=1,"wrong received count");
  bad(x=>x.complete=false,"wrong complete flag");
  bad(x=>x.records[1]=x.records[0],"duplicate record");
  bad(x=>{x.records.pop();x.receivedCount=2;x.missingIds=["SYN-0001"];x.complete=false;},"missing and received collision");
  bad(x=>x.records[0].measurementId="wrong","measurement identity mismatch");
  bad(x=>x.records[0].market.Key="wrong","market identity mismatch");
  bad(x=>x.records[0].measuredAt="2026-01-01T10:00:02.000Z","future measurement rejected");
  bad(x=>x.records[0].market.Cookie="secret","unapproved fields rejected");
  bad(x=>x.records[0].securityName="not synthetic","non-synthetic name rejected");
  bad(x=>x.records[0].market.LastKnownRate=Infinity,"nonfinite number rejected");
  bad(x=>x.records[0].sourceTimes.LastDealTimeOnly="10:00","source-time conflict rejected");
  const wire=JSON.stringify(b), opts={marketFields};
  check((await handleBatch(wire,opts)).close===1013,"no storage means no fake ACK");
  check((await handleBatch("{bad",opts)).close===1007,"bad JSON closes");
  check((await handleBatch(wire,{...opts,maxBytes:2})).close===1009,"message size bound");
  let release;const wait=new Promise(resolve=>{release=resolve;});let done=false;
  const pending=handleBatch(wire,{...opts,persist:async()=>{await wait;return {committed:true,persistedCount:3};}}).then(r=>{done=true;return r;});
  await Promise.resolve();check(!done,"ACK waits for storage completion");release();
  check((await pending).reply.persistedCount===3,"valid committed receipt yields ACK");
  check((await handleBatch(wire,{...opts,persist:async()=>({committed:false,persistedCount:3})})).close===1011,"uncommitted receipt rejected");
  check((await handleBatch(wire,{...opts,persist:async()=>({committed:true,persistedCount:2})})).close===1011,"wrong durable count rejected");
  check((await handleBatch(wire,{...opts,persist:async()=>{throw Error("disk");}})).close===1011,"storage exception no ACK");
  check((await handleBatch(wire,{...opts,persist:async()=>{throw Object.assign(Error("conflict"),{code:"BATCH_CONFLICT"});}})).reply.type==="rejected","conflict stops replay");
  let writes=0;const invalid={...b,receivedCount:0};
  check((await handleBatch(JSON.stringify(invalid),{...opts,persist:async()=>{writes++;}})).reply.type==="rejected"&&writes===0,"invalid payload never reaches storage");
  const good={host:"127.0.0.1:8765",origin:"http://127.0.0.1:8765",path:"/ingest"};
  check(allowUpgrade(good),"local same-origin accepted");
  check(!allowUpgrade({...good,origin:"https://example.com"})&&!allowUpgrade({...good,origin:undefined})&&!allowUpgrade({...good,host:"example.com"})&&!allowUpgrade({...good,path:"/ingest?x=1"}),"foreign/missing origin, host and path rejected");
  return passed;
}

const checks=await runTests({validateBatch,handleBatch,allowUpgrade,marketFields});
for(const label of checks)console.log('PASS',label);
console.log(checks.length+' checks passed');
