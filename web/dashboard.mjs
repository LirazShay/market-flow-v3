import {startSyntheticClient} from "/browser/synthetic-client.mjs";
import {displayValue,marketColumns} from "/display.mjs";
import {createRefreshController} from "/refresh-controller.mjs";
const $=id=>document.getElementById(id);
const put=(id,value)=>{$(id).textContent=value??"—";};
let client=null,offset=0,readFailed=false,clientFailure=null,serverFailure=null,tableKey=null,tableFailed=false;
function errors(){
  const all=[readFailed?"קריאה ממסד הנתונים נכשלה; הערכים המוצגים עשויים להיות ישנים.":null,clientFailure,serverFailure].filter(Boolean);
  $("error").hidden=!all.length;put("error",all.join("\n"));
}
function controls(){
  $("start").disabled=!!client;$("count").disabled=!!client;
  $("stop").disabled=!client;
  $("resume").disabled=!client||client.state().running;
  if(client){const s=client.state();put("queue","תור מקומי: "+s.pendingBatches+" | אישורים: "+s.confirmedBatches+" | נדחו לפני שידור: "+s.droppedBatches);}
}
function onEvent(e){
  put("client-event",e.type+(e.reason?" — "+e.reason:"")+(e.message?" — "+e.message:""));
  if(["error","invalid-batch","overflow","rejected","disconnected","skipped","cancelled"].includes(e.type))clientFailure="אירוע משדר אחרון: "+e.type+" "+(e.reason??e.message??"");
  errors();controls();
}
$("start").onclick=()=>{const count=Number($("count").value);if(!Number.isInteger(count)||count<1||count>10000){clientFailure="יש להזין מספר שלם בין 1 ל־10000";errors();return;}try{client=startSyntheticClient({count,onEvent});controls();}catch{clientFailure="הפעלת משדר נכשלה";errors();}};
$("stop").onclick=()=>{client?.stop();controls();};
$("resume").onclick=()=>{client?.resume();controls();};
function cell(tag,value){const node=document.createElement(tag);node.textContent=String(value??"—");return node;}
function renderMetrics(data,meta){
  put("connection",data.connected?"מחובר":"מנותק");
  put("total",data.total);put("coverage",data.last?data.last.receivedCount+" / "+data.last.expectedCount:"—");
  put("receive-rate",data.receivedRate.toFixed(1));put("store-rate",data.storedRate.toFixed(1));
  put("interval",data.measurementIntervalMs===null?"—":data.measurementIntervalMs.toFixed(0));
  put("measured",data.measuredAt);put("received",data.receivedAt);put("stored",data.storedAt);
  put("ingress-rate",data.ingress?.rowsPerSecond?.toFixed(1));
  put("ingress-last",data.ingress?.last?.receivedAt);put("ingress-count",data.ingress?.last?data.ingress.last.receivedCount+" / "+data.ingress.last.expectedCount:"—");
  put("missing",data.last?(data.last.missingIds.join(", ")||"אין"):"—");
  put("read-status","קריאת מדדים מתוך DuckDB: "+data.readAt+(meta.offset?" (טבלת ההיסטוריה מוקפאת)":""));
  serverFailure=data.lastError?"שגיאת שרת אחרונה: "+data.lastError.type+" "+(data.lastError.code??"")+" "+(data.lastError.reason??"")+" "+data.lastError.at:null;
}
function renderRows(data){
  offset=data.offset;
  const key=JSON.stringify([data.offset,data.limit,data.rows]);
  if(key!==tableKey){
  const cols=marketColumns(data.rows),head=document.createElement("tr");
  for(const key of ["נייר","שם","זמן מדידה","זמן קליטה","זמן שמירה","פרטים",...cols])head.append(cell("th",key));
  $("head").replaceChildren(head);
  const rows=data.rows.map(r=>{const tr=document.createElement("tr");for(const v of [r.securityId,r.securityNamePresent?(r.securityName??"null"):"חסר",r.measuredAt,r.receivedAt,r.storedAt])tr.append(cell("td",v));
    const td=document.createElement("td"),button=document.createElement("button");button.textContent="פרטים";button.onclick=()=>{$("detail").hidden=false;$("detail").open=true;put("raw",JSON.stringify(r,null,2));};td.append(button);tr.append(td);
    for(const key of cols){const td=cell("td",displayValue(r.market,key));td.title=td.textContent;tr.append(td);}return tr;});
  $("body").replaceChildren(...rows);tableKey=key;
  }
  tableFailed=false;put("table-status","קריאת טבלה: "+data.readAt);
  put("page",data.rows.length?(offset+1)+"–"+(offset+data.rows.length)+" מתוך "+data.total+" בעת הקריאה":"אין רשומות בעמוד");
  nextDisabled=BigInt(offset+data.rows.length)>=BigInt(data.total)||data.rows.length===0;
}
const controller=createRefreshController({
  request:async({limit,offset})=>{
    const response=await fetch("/api/dashboard?limit="+limit+"&offset="+offset,{cache:"no-store",signal:AbortSignal.timeout(4000)});
    if(!response.ok)throw Error("HTTP "+response.status);
    return response.json();
  },
  onData:(data,meta)=>{renderMetrics(data,meta);if(meta.table)renderRows(data);readFailed=false;errors();controls();},
  onError:(error,meta)=>{readFailed=true;put("read-status","קריאה נכשלה: "+String(error?.message??error));put("connection","לא ידוע");if(meta.table){tableFailed=true;put("table-status","טעינת העמוד נכשלה; מוצג העמוד הקודם");}errors();},
  onBusy:busy=>{$("prev").disabled=busy||offset===0;$("next").disabled=busy||tableFailed||nextDisabled;}
});
let nextDisabled=true;
function navigate(target){controller.navigate(target,Number($("limit").value));}
$("latest").onclick=()=>navigate(0);
$("prev").onclick=()=>navigate(Math.max(0,offset-Number($("limit").value)));
$("next").onclick=()=>navigate(offset+Number($("limit").value));
$("reload").onclick=()=>navigate(controller.state().offset);
$("limit").onchange=()=>navigate(0);
void controller.refresh();setInterval(controller.refresh,1000);
