import {displayValue,marketColumns,requireSourceView} from "./display.mjs";
import {createRefreshController} from "./refresh-controller.mjs";
function mountDashboard({document,fetch,schedule=setInterval,timeoutSignal=()=>AbortSignal.timeout(4000)}){
const $=id=>document.getElementById(id);
const put=(id,value)=>{$(id).textContent=value??"—";};
const selectedSource="leumi";
let offset=0,readFailed=false,serverFailure=null,tableKey=null,tableFailed=false,viewRevision=0;
function errors(){
  const all=[readFailed?"קריאה ממסד הנתונים נכשלה; הערכים המוצגים עשויים להיות ישנים.":null,serverFailure].filter(Boolean);
  $("error").hidden=!all.length;put("error",all.join("\n"));
}
function cell(tag,value){const node=document.createElement(tag);node.textContent=String(value??"—");return node;}
function renderMetrics(data,meta){
  const active=data.ingressSourceKind===selectedSource;
  put("source-status",active?(data.connected?"מקלט מקומי פעיל — משדר מחובר":"מקלט מקומי פעיל — ממתין למשדר"):"מקלט נתוני שוק אינו פעיל");
  put("connection",active?(data.connected?"מחובר":"מנותק"):"קליטה לא מופעלת");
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
  const key=JSON.stringify([selectedSource,data.offset,data.limit,data.rows]);
  if(key!==tableKey){
  const revision=++viewRevision;
  const cols=marketColumns(data.rows),head=document.createElement("tr");
  for(const key of ["נייר","שם","זמן מדידה","זמן קליטה","זמן שמירה","פרטים",...cols])head.append(cell("th",key));
  $("head").replaceChildren(head);
  const rows=data.rows.map(r=>{const tr=document.createElement("tr");for(const v of [r.securityId,r.securityNamePresent?(r.securityName??"null"):"חסר",r.measuredAt,r.receivedAt,r.storedAt])tr.append(cell("td",v));
    const td=document.createElement("td"),button=document.createElement("button");button.textContent="פרטים";button.onclick=()=>{if(revision!==viewRevision||r.sourceKind!==selectedSource)return;$("detail").hidden=false;$("detail").open=true;put("raw",JSON.stringify(r,null,2));};td.append(button);tr.append(td);
    for(const key of cols){const td=cell("td",displayValue(r.market,key));td.title=td.textContent;tr.append(td);}return tr;});
  $("body").replaceChildren(...rows);tableKey=key;
  }
  tableFailed=false;put("table-status","קריאת טבלה: "+data.readAt);
  put("page",data.rows.length?(offset+1)+"–"+(offset+data.rows.length)+" מתוך "+data.total+" בעת הקריאה":"אין רשומות בעמוד");
  nextDisabled=BigInt(offset+data.rows.length)>=BigInt(data.total)||data.rows.length===0;
}
const controller=createRefreshController({
  sourceKind:selectedSource,
  request:async({limit,offset,sourceKind})=>{
    const response=await fetch("/api/dashboard?limit="+limit+"&offset="+offset+"&sourceKind="+encodeURIComponent(sourceKind),{cache:"no-store",signal:timeoutSignal()});
    if(!response.ok)throw Error("HTTP "+response.status);
    return requireSourceView(await response.json(),sourceKind,{limit,offset});
  },
  onData:(data,meta)=>{if(meta.sourceKind!==selectedSource)return;renderMetrics(data,meta);if(meta.table)renderRows(data);readFailed=false;errors();},
  onError:(error,meta)=>{if(meta.sourceKind!==selectedSource)return;readFailed=true;put("read-status","קריאה נכשלה: "+String(error?.message??error));put("connection","לא ידוע");put("source-status","מצב מקור לא ידוע — הקריאה נכשלה");if(meta.table){tableFailed=true;put("table-status",tableKey===null?"טעינת העמוד נכשלה; אין נתונים מוצגים":"טעינת העמוד נכשלה; מוצג העמוד הקודם");}errors();},
  onBusy:busy=>{$("prev").disabled=busy||offset===0;$("next").disabled=busy||tableFailed||nextDisabled;}
});
let nextDisabled=true;
function navigate(target){controller.navigate(target,Number($("limit").value));}
$("latest").onclick=()=>navigate(0);
$("prev").onclick=()=>navigate(Math.max(0,offset-Number($("limit").value)));
$("next").onclick=()=>navigate(offset+Number($("limit").value));
$("reload").onclick=()=>navigate(controller.state().offset);
$("limit").onchange=()=>navigate(0);
void controller.refresh();schedule(controller.refresh,1000);
}
if(typeof document!=="undefined")mountDashboard({document,fetch});
export {mountDashboard};

