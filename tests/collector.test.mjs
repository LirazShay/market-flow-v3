import { buildBatch, createCollector } from '../browser/collector.mjs';
import { fields, createSyntheticSource } from '../browser/synthetic-source.mjs';

async function runTests({buildBatch,createCollector,createSyntheticSource,fields}) {
  const results=[];
  function check(condition,label){if(!condition)throw Error(label);results.push(label);}
  async function rejects(fn,label){let failed=false;try{await fn();}catch{failed=true;}check(failed,label);}
  const t="2026-01-01T10:00:01.000Z", t2="2026-01-01T10:00:02.000Z";
  const source=createSyntheticSource({fields,count:3,now:()=>t});
  const raw=await source();
  raw.records[0].market.SyntheticNew=17;
  delete raw.records[0].market.BuyVolume1;
  const a=buildBatch(raw,"a",t), b=buildBatch(raw,"b",t2);
  check(a.complete&&a.records.length===3,"complete dynamic universe");
  check(a.records[0].market.DailyDealsQuantity===0&&a.records[0].market.BuyLimit1===null&&a.records[0].market.LastDealTimeOnly===""&&!Object.hasOwn(a.records[0].market,"BuyVolume1"),"zero/null/empty/missing preserved");
  check(JSON.stringify(a.records[0].market)===JSON.stringify(raw.records[0].market),"all market fields preserved");
  check(a.records[0].sourceTimes.trade_time===raw.records[0].sourceTimes.trade_time&&a.records[0].measuredAt===t,"source and measurement times separate");
  check(a.records[0].measurementId!==b.records[0].measurementId&&JSON.stringify(a.records[0].market)===JSON.stringify(b.records[0].market),"equal values in new batches remain distinct");
  check(buildBatch(raw,"a",t).records[0].measurementId===a.records[0].measurementId,"repeat batch identity stable");
  const partial=buildBatch({...raw,records:raw.records.slice(0,2)},"p",t);
  check(!partial.complete&&partial.missingIds[0]==="SYN-0003"&&partial.receivedCount===2,"partial batches explicitly marked");
  await rejects(()=>buildBatch({...raw,records:[raw.records[0],raw.records[0]]},"d",t),"duplicates rejected");
  await rejects(()=>buildBatch({...raw,expectedIds:["other"]},"d",t),"unexpected IDs rejected");
  await rejects(()=>buildBatch({...raw,records:[{...raw.records[0],measuredAt:t2}]},"d",t),"future measurement rejected");
  await rejects(()=>buildBatch({...raw,records:[{...raw.records[0],market:{Key:raw.records[0].securityId,SyntheticBad:NaN}}]},"d",t),"nonfinite values rejected");
  let release;const events=[];const sent=[];
  const collector=createCollector({source:()=>new Promise(resolve=>{release=resolve}),send:async batch=>sent.push(batch),now:()=>t,newId:()=>"one",onEvent:e=>events.push(e)});
  const pending=collector.collectOnce();
  check(await collector.collectOnce()===null&&events[0].type==="skipped","overlap prevented");
  release(raw);await pending;
  check(sent.length===1&&events.at(-1).type==="handed-off","one handoff, not persistence acknowledgement");
  let fail=true, n=0;const errors=[];
  const retry=createCollector({source,send:async()=>{if(fail)throw Error("sink failed");},now:()=>t,newId:()=>String(++n),onEvent:e=>errors.push(e)});
  await rejects(()=>retry.collectOnce(),"sink failure reported");
  check(errors[0].type==="error","no false success event");
  fail=false;check((await retry.collectOnce()).complete,"collector recovers for next new cycle");
  const wide=await createSyntheticSource({fields,count:561,now:()=>t})();
  check(buildBatch(wide,"wide",t).records.length===561&&Object.keys(wide.records[0].market).length===60,"561 synthetic records, all 60 documented keys");
  let callback, delay, cancelled, calls=0;
  const scheduled=createCollector({source:async()=>{calls++;return raw;},send:async()=>{},now:()=>t,newId:()=>String(calls),schedule:(fn,ms)=>{callback=fn;delay=ms;return 1;},cancel:id=>{cancelled=id;}});
  scheduled.start();scheduled.start();scheduled.stop();
  check(typeof callback==="function"&&delay===1000&&calls===1&&cancelled===1,"default cadence, idempotent start and stop");
  return results;
}

const results = await runTests({buildBatch,createCollector,createSyntheticSource,fields});
for (const name of results) console.log('PASS',name);
console.log(results.length+' checks passed');
