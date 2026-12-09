import {mountDashboard} from "../web/dashboard.mjs";
async function review(){
 const check=(ok,label)=>{if(!ok)throw Error(label);console.log("PASS",label);};
 const ids="error read-status source-status connection total coverage receive-rate store-rate interval measured received stored ingress-rate ingress-last ingress-count missing head body detail raw table-status page prev next latest reload limit history-title".split(" ");
 const element=()=>({textContent:"",value:"",hidden:false,disabled:false,children:[],append(...x){this.children.push(...x)},replaceChildren(...x){this.children=x}});
 const els=Object.fromEntries(ids.map(id=>[id,element()]));els.limit.value="25";
 const doc={getElementById:id=>{if(!els[id])throw Error("Unexpected element "+id);return els[id]},createElement:element};
 const requests=[];let tick;
 mountDashboard({document:doc,schedule:fn=>tick=fn,timeoutSignal:()=>undefined,fetch:url=>new Promise((resolve,reject)=>requests.push({url,resolve,reject}))});
 const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve()};
 const payload={sourceKind:"leumi",ingressSourceKind:"leumi",connected:1,ingress:{rowsPerSecond:1,last:null},lastError:null,total:"26",receivedRate:1,storedRate:1,measurementIntervalMs:1000,last:null,readAt:"fixture",offset:0,limit:25,rows:[{sourceKind:"leumi",securityId:"100001",market:{Key:"100001",LastKnownRate:0}}]};
 const reply=(i,p)=>requests[i].resolve({ok:true,json:async()=>p});
 reply(0,payload);await flush();check(els.total.textContent==="26"&&els.body.children.length===1,"initial rows rendered");
 els.body.children[0].children[5].children[0].onclick();check(!els.detail.hidden&&els.raw.textContent.includes("100001"),"record details");
 els.next.onclick();check(requests[1].url.includes("offset=25"),"next page");
 reply(1,{...payload,offset:25});await flush();check(els.prev.disabled===false&&els.next.disabled===true,"last page controls");
 tick();check(requests[2].url.includes("limit=1"),"history frozen during metrics refresh");
 requests[2].reject(Error("offline"));await flush();check(!els.error.hidden&&els.body.children.length===1,"read error preserves history");
 els.latest.onclick();reply(3,payload);await flush();check(els.error.hidden&&els.connection.textContent==="מחובר","recovery");
}
await review();
