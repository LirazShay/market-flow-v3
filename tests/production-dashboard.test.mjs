import {mountDashboard} from "../web/dashboard.mjs";
async function reviewProductionView(){
 const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
 const ids="error read-status source-status connection total coverage receive-rate store-rate interval measured received stored ingress-rate ingress-last ingress-count missing head body detail raw table-status page prev next latest reload limit history-title".split(" ");
 const els=Object.fromEntries(ids.map(id=>[id,{textContent:"",value:"",hidden:false,disabled:false,children:[],append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;}}]));
 els.limit.value="25";
 const doc={getElementById:id=>{if(!els[id])throw Error("Unexpected element "+id);return els[id];},createElement:()=>({children:[],append(...items){this.children.push(...items);}})};
 let requests=[],tick;
 mountDashboard({document:doc,testMode:false,schedule:fn=>{tick=fn;},timeoutSignal:()=>undefined,startClient:()=>{throw Error("Unexpected simulator");},fetch:url=>new Promise(resolve=>requests.push({url,resolve}))});
 const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
 const payload={sourceKind:"leumi",ingressSourceKind:"leumi",connected:0,ingress:{rowsPerSecond:0,last:null},lastError:null,total:"0",receivedRate:0,storedRate:0,measurementIntervalMs:null,last:null,readAt:"fixture",offset:0,limit:25,rows:[]};
 const reply=(i,data)=>requests[i].resolve({ok:true,json:async()=>data});
 check(requests[0].url.includes("sourceKind=leumi"),"production starts directly on market source");
 reply(0,payload);await flush();check(els.connection.textContent==="מנותק"&&els.total.textContent==="0"&&els.error.hidden,"disconnected production view works without simulator controls");
 tick();reply(1,{...payload,connected:1});await flush();check(els.connection.textContent==="מחובר","production renders external connection");
 tick();reply(2,{...payload,sourceKind:"synthetic"});await flush();check(!els.error.hidden,"wrong source rejected");
 return checks;
}
for(const label of await reviewProductionView())console.log("PASS",label);
