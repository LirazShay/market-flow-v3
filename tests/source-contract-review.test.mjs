import {marketFields,validateBatch,validateRecord,measurementIdentity,requireSourceSecurityId,denseArray} from "../browser/contract.mjs";
function reviewSourceContract({marketFields,validateBatch,validateRecord,measurementIdentity,requireSourceSecurityId,denseArray}){
  const passed=[];const check=(ok,label)=>{if(!ok)throw Error(label);passed.push(label);};
  const t="2026-01-01T10:00:01.000Z",id="123456",bid="fixture-qa";
  const times=["LastKnownRateDate","trade_time","LastDealTimeOnly"];
  const make=()=>({type:"batch",version:1,sourceKind:"leumi",batchId:bid,collectedAt:t,expectedCount:1,receivedCount:1,missingIds:[],complete:true,records:[{securityId:id,securityName:"נייר בדיקה",measurementId:measurementIdentity(bid,id,"leumi"),measuredAt:t,market:{...Object.fromEntries(marketFields.map(k=>[k,null])),Key:id,ItemType:"Equity",type:1,LastKnownRate:100.25,DailyDealsQuantity:0,LastKnownRateDate:"2026-01-01 10:00",trade_time:null,LastDealTimeOnly:""},sourceTimes:{LastKnownRateDate:"2026-01-01 10:00",trade_time:null,LastDealTimeOnly:""}}]});
  const validate=x=>validateBatch(x,marketFields,"leumi");
  const rejects=fn=>{try{fn();return false;}catch{return true;}};
  const bad=(label,edit)=>{const b=make();edit(b);check(rejects(()=>validate(b)),label);};
  const b=make(),before=JSON.stringify(b);
  check(marketFields.length===60&&new Set(marketFields).size===60&&Object.keys(b.records[0].market).length===60&&validate(b)===b&&JSON.stringify(b)===before,"full 60-field fixture preserved without mutation");
  const m=b.records[0].market;delete m.BuyVolume1;validate(b);
  check(m.DailyDealsQuantity===0&&m.BuyLimit1===null&&m.LastDealTimeOnly===""&&!Object.hasOwn(m,"BuyVolume1"),"missing/null/zero/empty distinct");
  check(times.every(k=>m[k]===b.records[0].sourceTimes[k]),"source timestamps retained verbatim");
  check(measurementIdentity(bid,id,"leumi")===measurementIdentity(bid,id,"leumi")&&measurementIdentity("new",id,"leumi")!==measurementIdentity(bid,id,"leumi"),"replay identity stable and new batch distinct");
  check(measurementIdentity(bid,"SYN-0001")!==measurementIdentity(bid,id,"leumi"),"source namespaces disjoint");
  for(const x of ["0","0123","123\n","1e3","-1","1.0","9".repeat(33),123456,null])check(rejects(()=>requireSourceSecurityId(x,"leumi")),"reject noncanonical ID "+JSON.stringify(x));
  check(requireSourceSecurityId("9".repeat(32),"leumi")==="9".repeat(32),"ID not coerced to number");
  for(const [label,edit] of [
    ["invalid collection date",x=>x.collectedAt="2026-02-30T10:00:01.000Z"],
    ["invalid record date",x=>x.records[0].measuredAt="2026-02-30T10:00:01.000Z"],
    ["future observation",x=>x.records[0].measuredAt="2026-01-01T10:00:02.000Z"],
    ["unknown protocol version",x=>x.version=2],
    ["unknown source",x=>x.sourceKind="other"],
    ["wrong count",x=>x.receivedCount=0],
    ["invalid complete flag",x=>x.complete="true"],
    ["zero expected count",x=>x.expectedCount=0],
    ["too many expected",x=>x.expectedCount=10001],
    ["duplicated received ID",x=>{x.records.push(x.records[0]);x.expectedCount=x.receivedCount=2;}],
    ["duplicated missing ID",x=>{x.missingIds=["123457","123457"];x.expectedCount=3;x.complete=false;}],
    ["received/missing collision",x=>{x.missingIds=[id];x.expectedCount=2;x.complete=false;}],
    ["wrong market identity",x=>x.records[0].market.Key="123457"],
    ["nonfinite",x=>x.records[0].market.LastKnownRate=Infinity],
    ["NaN",x=>x.records[0].market.LastKnownRate=NaN],
    ["unsafe integer",x=>x.records[0].market.LastKnownRate=9007199254740992],
    ["negative zero",x=>x.records[0].market.LastKnownRate=-0],
    ["undefined",x=>x.records[0].market.LastKnownRate=undefined],
    ["boolean numeric",x=>x.records[0].market.LastKnownRate=true],
    ["long text",x=>x.records[0].market.ItemType="x".repeat(257)],
    ["long name",x=>x.records[0].securityName="x".repeat(257)],
    ["name control character",x=>x.records[0].securityName="x\n"],
    ["name object",x=>x.records[0].securityName={name:"x"}],
    ["time field without provenance",x=>delete x.records[0].sourceTimes.trade_time],
    ["invalid time type",x=>{x.records[0].market.trade_time=1;x.records[0].sourceTimes.trade_time=1;}],
    ["timestamp too long",x=>{x.records[0].market.trade_time="x".repeat(129);x.records[0].sourceTimes.trade_time="x".repeat(129);}],
    ["unexpected record property",x=>x.records[0].Other=1],
    ["unexpected market property",x=>x.records[0].market.Other=1],
    ["symbol property",x=>x.records[0].market[Symbol("x")]=1],
    ["nonenumerable property",x=>Object.defineProperty(x.records[0].market,"LastKnownRate",{enumerable:false})],
    ["accessor property",x=>Object.defineProperty(x.records[0].market,"LastKnownRate",{get:()=>100})],
    ["sparse array",x=>delete x.records[0]],
    ["array with extra own field",x=>x.records.extra=1],
    ["array with custom prototype",x=>Object.setPrototypeOf(x.records,Object.create(Array.prototype,{[Symbol.iterator]:{value:function*(){}}}))],
    ["array subclass",x=>x.records=new (class extends Array{})(...x.records)],
    ["nonplain market object",x=>Object.setPrototypeOf(x.records[0].market,{x:1})]
  ])bad(label,edit);
  const direct=make().records[0];check(rejects(()=>validateRecord(direct,"not-a-time",marketFields,bid,"leumi")),"standalone record rejects invalid collection timestamp");
  check(rejects(()=>denseArray(Object.setPrototypeOf(["SYN-0001"],Object.create(Array.prototype)))),"legacy array rejects inherited behavior");
  check(rejects(()=>denseArray(Array(10001))),"array length limit");
  const optional=make();delete optional.records[0].securityName;check(validate(optional)===optional,"absent name permitted");
  optional.records[0].securityName=null;check(validate(optional)===optional,"null name permitted");
  const missing=make();missing.records=[];missing.receivedCount=0;missing.missingIds=[id];missing.complete=false;check(validate(missing)===missing,"empty acquisition represented honestly at contract only");
  const unknown=make();unknown.records[0].market.Other=1;check(rejects(()=>validateBatch(unknown,[...marketFields,"Other"],"leumi")),"caller cannot broaden additional-source allowlist");
  check(rejects(()=>validateBatch(make())),"current default still rejects additional source");
  return passed;
}
const checks=reviewSourceContract({marketFields,validateBatch,validateRecord,measurementIdentity,requireSourceSecurityId,denseArray});
for(const label of checks)console.log("PASS",label);
console.log(checks.length+" checks passed");
