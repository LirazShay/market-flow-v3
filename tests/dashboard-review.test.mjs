import {createIngressMetrics} from "../server/ingress-metrics.mjs";
import {createRefreshController} from "../web/refresh-controller.mjs";
import {displayValue} from "../web/display.mjs";
async function reviewDashboard({createIngressMetrics,createRefreshController,displayValue}){
  const checks=[];function check(ok,label){if(!ok)throw Error(label);checks.push(label);}
  let clock=100000;
  const metrics=createIngressMetrics({now:()=>clock});
  const b={batchId:"a",receivedCount:561,expectedCount:561,complete:true};
  check(metrics.snapshot().last===null&&metrics.snapshot().rowsPerSecond===0,"no fabricated receipt");
  metrics.observe(b,"receipt1");metrics.observe(b,"receipt2");
  check(metrics.snapshot().rowsPerSecond===112.2,"retransmissions counted as ingress attempts");
  check(metrics.snapshot().last.receivedAt==="receipt2","last actual receipt");
  const snap=metrics.snapshot();snap.last.batchId="changed";
  check(metrics.snapshot().last.batchId==="a","snapshot detached");
  clock+=9000;check(metrics.snapshot().rowsPerSecond===112.2,"window includes current and nine prior seconds");
  clock+=1000;check(metrics.snapshot().rowsPerSecond===0&&metrics.snapshot().last.batchId==="a","rate expires but receipt history retained");
  metrics.observe({...b,receivedCount:2,expectedCount:3,complete:false},"partial");check(metrics.snapshot().last.complete===false&&metrics.snapshot().rowsPerSecond===0.2,"partial observed");
  clock-=1000;check(metrics.snapshot().rowsPerSecond===0,"clock regression resets window");
  const requests=[],views=[],errors=[],busy=[];
  const c=createRefreshController({request:page=>new Promise((resolve,reject)=>requests.push({page,resolve,reject})),onData:(data,meta)=>views.push({data,meta}),onError:(e,m)=>errors.push({e,m}),onBusy:b=>busy.push(b)});
  async function flush(){for(let i=0;i<8;i++)await Promise.resolve();}
  void c.refresh();void c.refresh();check(requests.length===1,"single request in flight");
  c.navigate(25);requests[0].resolve("old");await flush();
  check(views.length===0&&requests.length===2&&requests[1].page.offset===25,"superseded reply ignored");
  requests[1].reject(Error("offline"));await flush();
  check(errors.length===1&&c.state().needsTable&&!c.state().reading,"failed historical page remains pending");
  void c.refresh();check(requests[2].page.offset===25,"retry actual historical page");
  requests[2].resolve("history");await flush();check(views[0].meta.table&&!c.state().needsTable,"historical table recovered");
  void c.refresh();check(requests[3].page.limit===1&&requests[3].page.offset===0,"frozen history requests metrics only");
  requests[3].resolve("metrics");await flush();check(views.at(-1).meta.table===false,"metrics cannot replace history");
  c.navigate(0,50);requests[4].resolve("latest");await flush();check(views.at(-1).meta.table&&requests[4].page.limit===50,"latest page and size");
  check(displayValue({a:null},"a")==="null"&&displayValue({a:"null"},"a")==='"null"'&&displayValue({a:0},"a")==="0"&&displayValue({a:"0"},"a")==='"0"'&&displayValue({a:""},"a")==='""'&&displayValue({},"a")==="חסר","string numeric null empty absent distinct");
  return checks;
}
const checks=await reviewDashboard({createIngressMetrics,createRefreshController,displayValue});
for(const label of checks)console.log("PASS",label);
