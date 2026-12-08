import {createStore,matchesStoredRows} from "../server/store-core.mjs";
async function reviewStore({createStore,matchesStoredRows}){
  const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
  async function rejects(fn,code){try{await fn();return false;}catch(e){return !code||e?.code===code;}}
  const t="2026-01-01T10:00:01.000Z",r="2026-01-01T10:00:02.000Z",s="2026-01-01T10:00:03.000Z";
  const clone=x=>JSON.parse(JSON.stringify(x));
  function batch(id){return {batchId:id,sourceKind:"synthetic",collectedAt:t,expectedCount:2,receivedCount:2,complete:true,missingIds:[],records:["1","2"].map(securityId=>({measurementId:JSON.stringify([id,securityId]),securityId,measuredAt:t,market:{zero:0,nil:null,empty:""},sourceTimes:{trade_time:"10:00"}}))};}
  function harness(){
    let rows=[],tx=null,fail="",calls=[],release;
    const db={
      async begin(){calls.push("begin");if(fail==="begin")throw Error("begin");tx=clone(rows);},
      async lookup(id,sourceKind){return clone((tx??rows).filter(x=>x.batch_id===id&&x.source_kind===sourceKind));},
      async insert(input){calls.push("insert");tx.push(...clone(input).map(x=>({...x,stored_at:s})));if(fail==="wrong")tx.at(-1).market.zero=99;if(fail==="short")tx.pop();if(fail==="insert"||fail==="rollback")throw Error("insert");},
      async commit(){calls.push("commit");if(fail==="commit")throw Error("commit");rows=tx;tx=null;},
      async rollback(){calls.push("rollback");tx=null;if(fail==="rollback")throw Error("rollback");},
      async count(){if(fail==="wait")await new Promise(resolve=>release=resolve);return String(rows.length);},
      async dashboard(page){calls.push("dashboard");return page;},
      async close(){calls.push("close");}
    };
    return {db,calls,rows:()=>rows,fail:v=>fail=v,release:()=>release()};
  }
  const a=harness(),store=createStore({db:a.db,hash:x=>x,validate:()=>{},now:()=>r,maxPending:2});
  const b=batch("a");await store.persist(b);
  check(a.calls.at(-1)==="commit"&&a.rows().length===2,"readback verified before commit");
  check((await store.persist(b,{receivedAt:s})).replay&&a.rows()[0].received_at===r,"replay does not alter original receipt");
  a.rows()[0].market.zero=99;
  check(await rejects(()=>store.persist(b),"BATCH_CONFLICT"),"same hash/count but altered stored value rejected");
  a.rows()[0].market.zero=0;
  a.rows()[0].source_times.trade_time="other";
  check(await rejects(()=>store.persist(b),"BATCH_CONFLICT"),"altered source timestamp rejected");
  a.rows()[0].source_times.trade_time="10:00";
  const expected=a.rows().map(({stored_at,...x})=>x);
  check(matchesStoredRows(expected,[...a.rows()].reverse()),"row order irrelevant to storage comparison");
  check(!matchesStoredRows(expected,[a.rows()[0],a.rows()[0]]),"duplicate stored row rejected");
  a.fail("wrong");check(await rejects(()=>store.persist(batch("b")))&&a.rows().length===2,"wrong inserted value rolls back");
  a.fail("short");check(await rejects(()=>store.persist(batch("b")))&&a.rows().length===2,"partial insert rolls back");
  a.fail("commit");check(await rejects(()=>store.persist(batch("b")))&&a.rows().length===2,"commit failure not acknowledged");
  a.fail("");check((await store.persist(batch("b"))).committed&&a.rows().length===4,"recover after successful rollback");
  a.fail("wait");const blocked=store.count();await Promise.resolve();
  const queued=store.dashboard({limit:1,offset:0});
  check(await rejects(()=>store.count(),"STORAGE_BUSY"),"bounded serialized queue");
  const closing=store.close();check(await rejects(()=>store.count()),"close rejects new work");
  a.release();check(await blocked==="4"&&(await queued).limit===1,"existing operations drain");
  await closing;check(a.calls.at(-1)==="close","close after drain");
  const bad=harness(),badStore=createStore({db:bad.db,hash:x=>x,validate:()=>{},now:()=>r});
  bad.fail("begin");check(await rejects(()=>badStore.persist(b)),"begin error reported");
  bad.fail("");check(await rejects(()=>badStore.persist(b))&&bad.calls.filter(x=>x==="begin").length===1,"uncertain connection fails closed");
  await badStore.close();
  const rb=harness(),rbStore=createStore({db:rb.db,hash:x=>x,validate:()=>{},now:()=>r});
  rb.fail("rollback");check(await rejects(()=>rbStore.persist(b)),"rollback error not acknowledged");
  rb.fail("");check(await rejects(()=>rbStore.count()),"rollback failure disables reads too");await rbStore.close();
  return checks;
}
const checks=await reviewStore({createStore,matchesStoredRows});
for(const label of checks)console.log("PASS",label);
