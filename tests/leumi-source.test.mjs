import {createLeumiSource,parseUniverse,parseDetails} from "../browser/leumi-source.mjs";
import {buildBatch} from "../browser/collector.mjs";
import {validateBatch,marketFields} from "../browser/contract.mjs";
async function reviewLeumiSource(){
 const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
 const t="2026-01-01T12:00:00.000Z",origin="https://market.example.invalid";
 const universe=(ids,count=ids.length)=>({data:{MapHeat:{recordCount:count,records:ids.map(id=>({PaperId:id,PaperName:"Fixture "+id}))}}});
 const detail=ids=>({data:{SecuritiesData:{Table:{AsOfDate:"fixture",Security:ids.map(id=>({Key:String(id),LastKnownRate:0,BuyLimit1:null,trade_time:"",ItemType:"Equity"}))}}}});
 const rejects=async fn=>{try{await fn();return false;}catch{return true;}};
 let ms=0,calls=[],fail=false,partial=false;
 const ids=Array.from({length:190},(_,i)=>100001+i);
 const reader=createLeumiSource({origin,now:()=>t,clock:()=>ms,delay:async n=>{ms+=n;},fetchImpl:async(url,opts)=>{
   calls.push({url,opts,ms});
   if(fail)return {ok:false,status:403};
   const count=Number(url.match(/pageCount=(\d+)/)?.[1]);
   if(url.includes("MapHeat2"))return {ok:true,status:200,json:async()=>universe(ids.slice(0,count),ids.length)};
   const requested=decodeURIComponent(url.match(/securityIds=([^&]+)/)[1]).split(",").map(Number);
   return {ok:true,status:200,json:async()=>detail(partial?requested.slice(0,-1):requested)};
 }});
 const first=await reader();
 check(first.expectedIds.length===190&&first.records.length===190&&calls.length===4,"dynamic full universe plus two bounded detail requests");
 check(calls.every(c=>c.opts.method==="GET"&&c.opts.credentials==="omit"&&c.opts.redirect==="error"&&c.url.startsWith(origin+"/")),"credential-free read-only requests confined to configured origin");
 check(calls.every((c,i)=>i===0||c.ms-calls[i-1].ms>=1000),"minimum spacing maintained");
 const r=first.records[0];check(r.market.LastKnownRate===0&&r.market.BuyLimit1===null&&r.sourceTimes.trade_time===""&&!Object.hasOwn(r.market,"DailyTurnover"),"zero null empty and absent preserved");
 const batch={type:"batch",...buildBatch(first,"fixture",t,"leumi")};check(validateBatch(batch,marketFields,"leumi")===batch,"actual shared batch contract accepts source output");
 partial=true;const second=await reader();check(calls.length===6&&second.records.length===188,"universe reused; missing records not invented");
 const partialBatch=buildBatch(second,"partial",t,"leumi");check(!partialBatch.complete&&partialBatch.missingIds.length===2,"partial coverage explicit");
 fail=true;check(await rejects(()=>reader()),"refusal stops collection");
 const count=calls.length;check(await rejects(()=>reader())&&calls.length===count,"no retry or further requests after refusal");
 check(await rejects(()=>Promise.resolve(parseUniverse(universe([1,1])))),"duplicate universe fails");
 check(await rejects(()=>Promise.resolve(parseDetails(detail([2]),new Set(["1"]),t,new Map()))),"foreign detail fails");
 const unexpected=detail([1]);unexpected.data.SecuritiesData.Table.Security[0].unapproved="fixture";
 check(await rejects(()=>Promise.resolve(parseDetails(unexpected,new Set(["1"]),t,new Map()))),"unexpected market field fails closed");
 check(await rejects(()=>Promise.resolve(createLeumiSource({origin:"http://market.example.invalid"}))),"HTTPS required");
 check(await rejects(()=>Promise.resolve(createLeumiSource({origin,requestSpacingMs:1}))),"request spacing floor");
 return checks;
}
const checks=await reviewLeumiSource();for(const label of checks)console.log("PASS",label);
