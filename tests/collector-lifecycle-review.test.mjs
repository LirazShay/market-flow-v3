import {createCollector,createSourceClient} from "../browser/collector.mjs";
async function reviewCollectorLifecycle({createCollector,createSourceClient}){
  const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
  const t="2026-01-01T10:00:01.000Z",id="123456";
  const fixture=()=>({expectedIds:[id],records:[{securityId:id,measuredAt:t,market:{Key:id,LastKnownRate:100},sourceTimes:{}}]});
  const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
  function harness(){
    const deadlines=[],intervals=[],events=[],sent=[],pending=[],controllers=[];let seq=0;
    const c=createCollector({sourceKind:"leumi",now:()=>t,newId:()=>String(++seq),send:b=>sent.push(b),onEvent:e=>events.push(e),
      source:({signal})=>new Promise((resolve,reject)=>pending.push({resolve,reject,signal})),
      schedule:(fn,ms)=>{const x={fn,ms,cancelled:false};intervals.push(x);return x;},cancel:x=>x.cancelled=true,
      scheduleDeadline:(fn,ms)=>{const x={fn,ms,cancelled:false};deadlines.push(x);return x;},cancelDeadline:x=>x.cancelled=true,
      makeAbort:()=>{const x={signal:{aborted:false},abort(){this.signal.aborted=true;}};controllers.push(x);return x;},acquisitionTimeoutMs:2500});
    return {c,deadlines,intervals,events,sent,pending,controllers};
  }
  const a=harness();a.c.start();a.c.start();
  check(a.pending.length===1&&a.intervals.length===1&&a.intervals[0].ms===1000,"one initial tick and one interval");
  check(a.deadlines[0].ms===2500&&a.pending[0].signal===a.controllers[0].signal,"deadline and cooperative abort signal");
  a.intervals[0].fn();check(a.pending.length===1&&a.events.at(-1).type==="skipped","slow acquisition skips tick");
  a.deadlines[0].fn();check(a.events.at(-1).code==="ACQUISITION_TIMEOUT"&&a.controllers[0].signal.aborted,"timeout visible and abort requested");
  a.intervals[0].fn();check(a.pending.length===1&&a.events.at(-1).reason.includes("timed out"),"noncooperative source cannot overlap");
  a.pending[0].resolve(fixture());await flush();check(a.sent.length===0,"late timed-out result never handed off");
  a.intervals[0].fn();check(a.pending.length===2,"new acquisition after old settles");
  a.deadlines[0].fn();check(!a.controllers[1].signal.aborted,"stale deadline cannot abort new cycle");
  a.pending[1].resolve(fixture());await flush();check(a.sent.length===1&&a.deadlines[1].cancelled,"valid next batch and deadline cancelled");
  a.deadlines[1].fn();check(a.events.at(-1).type==="handed-off","late cancelled deadline ignored");
  a.c.stop();a.intervals[0].fn();check(a.pending.length===2&&a.intervals[0].cancelled,"queued interval callback ignored after stop");
  a.c.start();check(a.pending.length===3&&a.intervals.length===2,"restart schedules new generation");
  a.intervals[0].fn();check(a.pending.length===3&&a.events.at(-1).type==="handed-off","old generation tick ignored");
  a.c.stop();check(a.controllers[2].signal.aborted&&a.deadlines[2].cancelled,"stop aborts acquisition and clears deadline");
  a.pending[2].reject(Error("cancelled provider"));await flush();check(a.events.at(-1).type==="cancelled"&&a.sent.length===1,"stop-related rejection not a false error");
  const b=harness();const work=b.c.collectOnce();b.deadlines[0].fn();b.pending[0].reject(Error("late failure"));
  check(await work===null&&b.events.filter(e=>e.type==="error").length===1,"timeout then rejection reported only once");
  let releaseSend;const events=[];const c=createCollector({sourceKind:"leumi",source:async()=>fixture(),send:()=>new Promise(r=>releaseSend=r),now:()=>t,newId:()=>"handoff",onEvent:e=>events.push(e),makeAbort:()=>null,scheduleDeadline:()=>1,cancelDeadline:()=>{}});
  const w=c.collectOnce();await flush();c.stop();check(await c.collectOnce()===null,"stop does not permit overlapping in-flight handoff");
  releaseSend();check((await w).receivedCount===1&&events.at(-1).type==="handed-off","already dispatched handoff completes honestly");
  let stopSender=0,stopCollector=0;
  try{createSourceClient({sourceKind:"leumi",source:()=>fixture(),senderFactory:()=>({start(){},stop(){stopSender++;},enqueue(){},state:()=>({})}),collectorFactory:()=>({start(){throw Error("start failed");},stop(){stopCollector++;}})});}catch{}
  check(stopSender===1&&stopCollector===1,"startup failure rolls back both components");
  let invalid=false;try{createCollector({source:()=>{},send:()=>{},acquisitionTimeoutMs:0});}catch{invalid=true;}
  check(invalid,"invalid deadline rejected");
  return checks;
}
const checks=await reviewCollectorLifecycle({createCollector,createSourceClient});
for(const label of checks)console.log("PASS",label);
