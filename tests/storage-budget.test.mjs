import {createStore,requireExpandedBudget,MAX_EXPANDED_BYTES} from "../server/store-core.mjs";
import {utf8Bytes} from "../browser/websocket-sender.mjs";
import {buildBatch} from "../browser/collector.mjs";
import {validateBatch,marketFields,handleBatch} from "../server/protocol.mjs";
async function reviewBudget(){
 const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
 const t="2026-01-01T10:00:01.000Z";
 const sample=[{market:{name:"עברית 😀"},missing_ids:["a","b"]},{market:{name:"\""},missing_ids:["a","b"]}];
 const exactBytes=utf8Bytes(JSON.stringify(sample));
 check(requireExpandedBudget(sample,["a","b"],exactBytes)===exactBytes,"exact byte count includes UTF-8, escapes and separators");
 try{requireExpandedBudget(sample,["a","b"],exactBytes-1);throw Error("accepted");}catch(e){check(e.code==="BATCH_TOO_LARGE","one byte over rejected");}
 const clone=x=>JSON.parse(JSON.stringify(x));let rows=[],tx=null,begins=0;
 const db={async begin(){begins++;tx=clone(rows);},async lookup(id,kind){return clone(tx.filter(x=>x.batch_id===id&&x.source_kind===kind));},async insert(input){tx.push(...clone(input).map(x=>({...x,stored_at:t})));},async commit(){rows=tx;tx=null;},async rollback(){tx=null;},async count(kind){return String(rows.filter(x=>x.source_kind===kind).length);},async close(){}};
 const store=createStore({db,hash:()=>"a".repeat(64),validate:b=>validateBatch(b,marketFields,b.sourceKind),now:()=>t});
 function make(n,received,bid){
  const ids=Array.from({length:n},(_,i)=>"SYN-"+String(i+1).padStart(4,"0"));
  return {type:"batch",...buildBatch({expectedIds:ids,records:ids.slice(0,received).map(securityId=>({securityId,measuredAt:t,market:{Key:securityId,LastKnownRate:100},sourceTimes:{}}))},bid,t)};
 }
 const typical=make(561,281,"typical");
 check((await store.persist(typical)).persistedCount===281,"representative partial batch accepted");
 const big=make(10000,5000,"large");
 check(utf8Bytes(JSON.stringify(big))<4*1024*1024,"large expansion example fits wire cap");
 const before=begins;
 const reply=await handleBatch(JSON.stringify(big),{marketFields,persist:store.persist,receivedAt:t});
 check(reply.reply?.code==="BATCH_TOO_LARGE"&&reply.reply?.type==="rejected","oversize gets explicit protocol rejection");
 check(begins===before&&await store.count()==="281","oversize rejected before DB transaction and preserves history");
 check((await store.persist(typical)).replay&&await store.count()==="281","normal replay still accepted");
 check(MAX_EXPANDED_BYTES===16*1024*1024,"documented default limit");
 await store.close();return checks;
}
const checks=await reviewBudget();for(const label of checks)console.log("PASS",label);
