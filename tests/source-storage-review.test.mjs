import {createStore,matchesStoredRows} from "../server/store-core.mjs";
import {buildBatch} from "../browser/collector.mjs";
import {validateBatch,marketFields} from "../browser/contract.mjs";

async function reviewSourceStorage({createStore,matchesStoredRows,buildBatch,validateBatch,marketFields}){
  const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
  const t="2026-01-01T10:00:01.000Z",r="2026-01-01T10:00:02.000Z",s="2026-01-01T10:00:03.000Z",later="2026-01-01T10:00:04.000Z";
  const clone=x=>JSON.parse(JSON.stringify(x));
  const batch=(kind,bid="shared")=>{
    const ids=["123456","123457"];
    return {type:"batch",...buildBatch({expectedIds:ids,records:ids.map(securityId=>({securityId,measuredAt:t,market:{Key:securityId,LastKnownRate:100,DailyDealsQuantity:0,BuyLimit1:null},sourceTimes:{}}))},bid,t,kind)};
  };
  const rejects=async(fn,code)=>{try{await fn();return false;}catch(e){return !code||e.code===code;}};
  let rows=[],tx=null,fail="",lookups=[];
  const db={
    async begin(){tx=clone(rows);},
    async lookup(id,kind){lookups.push([id,kind]);return clone(tx.filter(x=>x.batch_id===id&&(fail==="unscoped"||x.source_kind===kind)));},
    async insert(input){tx.push(...clone(input).map(x=>({...x,stored_at:s})));if(fail==="wrong-time")tx.at(-1).stored_at=later;if(fail==="wrong-source")tx.at(-1).source_kind="retired";},
    async commit(){if(fail==="commit")throw Error("commit failed");rows=tx;tx=null;},
    async rollback(){tx=null;},async count(kind){return String(rows.filter(x=>x.source_kind===kind).length);},async close(){}
  };
  const store=createStore({db,hash:x=>x,validate:b=>validateBatch(b,marketFields,b.sourceKind),now:()=>r});
  const a=batch("leumi","independent"),b=batch("leumi");
  rows.push({source_kind:"retired",batch_id:"shared",measurement_id:"legacy"});
  await store.persist(a);await store.persist(b);
  check(rows.length===5&&lookups.every(([id,k])=>["shared","independent"].includes(id)&&k==="leumi"),"all lookup and readback calls fixed to current format");
  const original=clone(rows);
  rows[4].received_at=later;
  check(await rejects(()=>store.persist(b),"BATCH_CONFLICT"),"inconsistent receipt within replay detected");
  rows[4].received_at=r;rows[4].stored_at=later;
  check(await rejects(()=>store.persist(b),"BATCH_CONFLICT"),"inconsistent stored time within replay detected");
  rows[4].stored_at=s;
  rows[4].market.LastKnownRate=101;
  check((await store.persist(a)).replay&&await rejects(()=>store.persist(b),"BATCH_CONFLICT"),"corruption isolated to affected source");
  rows=clone(original);fail="wrong-time";
  check(await rejects(()=>store.persist(batch("leumi","bad-time")))&&JSON.stringify(rows)===JSON.stringify(original),"inconsistent insert rolled back");
  fail="wrong-source";
  check(await rejects(()=>store.persist(batch("leumi","bad-source")))&&JSON.stringify(rows)===JSON.stringify(original),"misclassified insert rolled back");
  fail="unscoped";
  check(await rejects(()=>store.persist(b),"BATCH_CONFLICT")&&JSON.stringify(rows)===JSON.stringify(original),"unscoped adapter readback fails closed");
  fail="commit";
  check(await rejects(()=>store.persist(batch("leumi","bad-commit")))&&JSON.stringify(rows)===JSON.stringify(original),"commit failure preserves both histories");
  fail="";
  const next=batch("leumi","next");const results=await Promise.all([store.persist(next),store.persist(next)]);
  check(results[0].committed&&results[1].replay&&await store.count()==="6","recovery and concurrent replay remain scoped");
  const partial=batch("leumi","partial");partial.records.pop();partial.receivedCount=1;partial.complete=false;partial.missingIds=["123457"];
  await store.persist(partial);check(rows.at(-1).missing_ids[0]==="123457"&&rows.at(-1).complete===false,"partial coverage stored without invention");
  check(rows.at(-1).market.DailyDealsQuantity===0&&rows.at(-1).market.BuyLimit1===null&&!Object.hasOwn(rows.at(-1).market,"SellLimit1"),"raw null zero and missing preserved");
  await store.close();check(await rejects(()=>store.count("leumi")),"closed storage refuses further reads");
  return checks;
}
const checks=await reviewSourceStorage({createStore,matchesStoredRows,buildBatch,validateBatch,marketFields});
for(const label of checks)console.log("PASS",label);
