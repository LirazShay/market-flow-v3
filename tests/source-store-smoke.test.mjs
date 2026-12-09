import {createStore} from "../server/store-core.mjs";
import {buildBatch} from "../browser/collector.mjs";
import {validateBatch,marketFields} from "../browser/contract.mjs";
import {parsePage} from "../server/dashboard-core.mjs";
async function sourceStoreSmoke({createStore,buildBatch,validateBatch,marketFields,parsePage,params}){
  const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
  const t="2026-01-01T10:00:01.000Z",r="2026-01-01T10:00:02.000Z",s="2026-01-01T10:00:03.000Z";
  const clone=x=>JSON.parse(JSON.stringify(x));
  function batch(kind,bid="same",value=100){
    const id="123456";
    return {type:"batch",...buildBatch({expectedIds:[id],records:[{securityId:id,measuredAt:t,market:{Key:id,LastKnownRate:value},sourceTimes:{}}]},bid,t,kind)};
  }
  const rejects=async(fn,code)=>{try{await fn();return false;}catch(e){return !code||e.code===code;}};
  let rows=[],tx=null;
  const db={async begin(){tx=clone(rows);},async lookup(id,kind){return clone(tx.filter(x=>x.batch_id===id&&x.source_kind===kind));},
    async insert(input){for(const x of input){if(tx.some(y=>y.measurement_id===x.measurement_id))throw Error("duplicate PK");tx.push({...clone(x),stored_at:s});}},
    async commit(){rows=tx;tx=null;},async rollback(){tx=null;},async count(kind){return String(rows.filter(x=>x.source_kind===kind).length);},
    async dashboard(p){return {...p,rows:clone(rows.filter(x=>x.source_kind===p.sourceKind).slice(p.offset,p.offset+p.limit))};},async close(){}};
  const store=createStore({db,hash:x=>x,validate:b=>validateBatch(b,marketFields,b.sourceKind),now:()=>r});
  const b=batch("leumi");
  // Emulate a pre-existing row with a different historical format, without using the removed generator.
  const old={source_kind:"retired",measurement_id:"old",batch_id:"same",received_at:r,stored_at:s};rows.push(old);
  check((await store.persist(b)).committed&&rows.length===2,"existing historical row does not collide with current batch");
  check(rows[0].measurement_id!==rows[1].measurement_id,"existing identity preserved");
  check((await store.persist(b,{receivedAt:s})).replay&&rows.length===2,"replay does not duplicate");
  check(rows.every(x=>x.received_at===r),"replay retains original receipt");
  check(await rejects(()=>store.persist(batch("leumi","same",101)),"BATCH_CONFLICT")&&rows.length===2,"conflicting replay isolated");
  await store.persist(batch("leumi","new"));
  check(await store.count()==="2","fixed format count excludes historical rows");
  check((await store.dashboard({limit:10,offset:0})).rows.every(x=>x.source_kind==="leumi"),"fixed dashboard excludes historical rows");
  const p={limit:1,offset:1,sourceKind:"leumi"},pending=store.dashboard(p);p.sourceKind="synthetic";
  const view=await pending;check(view.sourceKind==="leumi"&&view.rows.length===1&&view.rows[0].source_kind==="leumi","pagination source snapshot immutable");
  check(await rejects(()=>store.dashboard({limit:1,offset:0,sourceKind:"other"})),"unknown read format rejected");
  check(await rejects(()=>store.dashboard({limit:101,offset:0})),"invalid page rejected at store");
  check(parsePage(params("sourceKind=leumi&limit=5")).sourceKind==="leumi","explicit source accepted in query");
  for(const q of ["sourceKind=other","sourceKind=","sourceKind=leumi&sourceKind=synthetic"])check(await rejects(()=>parsePage(params(q))),"invalid source query "+q);
  await store.close();return checks;
}
const checks=await sourceStoreSmoke({createStore,buildBatch,validateBatch,marketFields,parsePage,params:s=>new URLSearchParams(s)});
for(const label of checks)console.log("PASS",label);
