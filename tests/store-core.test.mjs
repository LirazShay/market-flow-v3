import {createStore,canonical} from '../server/store-core.mjs';

async function testStore(createStore,canonical){
  const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
  async function rejects(fn,code){try{await fn();return false;}catch(e){return code?e.code===code:true;}}
  let committed=[],pending=null,fail="",events=[];
  const db={
    async begin(){events.push("begin");pending=committed.slice();},
    async lookup(id){const rs=(pending??committed).filter(r=>r.batch_id===id);const hashes=rs.map(r=>r.batch_hash).sort();return {count:rs.length,minHash:hashes[0]??null,maxHash:hashes.at(-1)??null};},
    async insert(rows){events.push("insert");pending.push(...rows);if(fail==="insert")throw Error("insert");if(fail==="short")pending.pop();},
    async commit(){events.push("commit");if(fail==="commit")throw Error("commit");committed=pending;pending=null;},
    async rollback(){events.push("rollback");pending=null;if(fail==="rollback")throw Error("rollback");},
    async count(){return String(committed.length);},
    async close(){events.push("close");}
  };
  const time="2026-01-01T10:00:01.000Z",received="2026-01-01T10:00:02.000Z";
  const store=createStore({db,hash:s=>s,validate:()=>{},now:()=>received});
  function batch(id,n=2){return {batchId:id,sourceKind:"synthetic",collectedAt:time,expectedCount:n,receivedCount:n,complete:true,missingIds:[],records:Array.from({length:n},(_,i)=>({measurementId:JSON.stringify([id,String(i)]),securityId:String(i),measuredAt:time,market:{zero:0,empty:"",nil:null},sourceTimes:{trade_time:"10:00"}}))};}
  const a=batch("a");a.records[0].securityName=null;
  check((await store.persist(a)).committed&&events.at(-1)==="commit"&&committed.length===2,"commit before success");
  check(committed[0].security_name_present&&!committed[1].security_name_present,"null name differs from missing name");
  check(committed[0].market.zero===0&&committed[0].market.empty===""&&committed[0].market.nil===null&&!Object.hasOwn(committed[0].market,"missing"),"raw values preserved");
  check(committed[0].measured_at===time&&committed[0].received_at===received&&committed[0].source_times.trade_time==="10:00","time provenance");
  check((await store.persist(a)).replay&&committed.length===2,"identical replay adds no records");
  const reordered={...a,records:a.records.map(r=>({...r,market:{nil:null,empty:"",zero:0}}))};
  check((await store.persist(reordered)).replay,"object key order does not change fingerprint");
  const changed=batch("a");changed.records[0].market.zero=1;
  check(await rejects(()=>store.persist(changed),"BATCH_CONFLICT")&&committed.length===2,"conflicting replay rejected");
  await store.persist(batch("b"));
  check(committed.length===4,"distinct batch with equal values retained");
  fail="insert";check(await rejects(()=>store.persist(batch("c")))&&committed.length===4&&events.at(-1)==="rollback","insert failure rolls back");
  fail="short";check(await rejects(()=>store.persist(batch("c")))&&committed.length===4,"incomplete insert rolls back");
  fail="commit";check(await rejects(()=>store.persist(batch("c")))&&committed.length===4,"commit failure never confirms");
  fail="";const results=await Promise.all([store.persist(batch("c")),store.persist(batch("c"))]);
  check(results[1].replay&&committed.length===6,"concurrent replay serialized");
  const p=batch("p",1);p.expectedCount=2;p.complete=false;p.missingIds=["missing"];
  await store.persist(p);check(committed.at(-1).complete===false&&committed.at(-1).missing_ids[0]==="missing","partial batch metadata retained");
  check(await rejects(()=>store.persist(batch("empty",0)),"EMPTY_BATCH"),"empty batch explicitly rejected");
  const pendingBatch=batch("d");const work=store.persist(pendingBatch);pendingBatch.records[0].market.zero=99;await work;
  check(committed.find(r=>r.batch_id==="d").market.zero===0,"queued batch immutable");
  check(await store.count()==="9","count from storage");
  await store.close();check(events.at(-1)==="close"&&await rejects(()=>store.persist(batch("e"))),"close drains and rejects new work");
  check(canonical({b:2,a:1})===canonical({a:1,b:2})&&canonical([1,2])!==canonical([2,1]),"canonical object order and array order");
  return checks;
}

const checks=await testStore(createStore,canonical);
for(const label of checks)console.log('PASS',label);
console.log(checks.length+' checks passed');
